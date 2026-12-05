import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { setTestIdentity } from '../../lib/api/test-identity.mjs';
import { closeDatabase } from '../../db/raw';
import { GET as getInventory, POST as inventoryCommand } from '../../app/api/inventory/route';
import {POST as previewStock} from '../../app/api/inventory/commitment-preflight/route';

if (process.env.NODE_ENV !== 'test') throw new Error('Integration harness must run with NODE_ENV=test');
if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is required for inventory integration tests');
const disposable=new URL(process.env.DATABASE_URL);
if(!['localhost','127.0.0.1'].includes(disposable.hostname)||
   !['/cisne_test','/cisne_ci'].includes(disposable.pathname)||
   !['cisne_test','cisne_ci'].includes(disposable.username))
 throw new Error('NO-GO: inventory ledger integration must use isolated loopback PostgreSQL.');

const pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 4 });
const req = (path: string, method: string, body: unknown, identity: string) => setTestIdentity(new Request(`http://localhost${path}`, {
 method,
 headers: { 'content-type': 'application/json' },
 body: JSON.stringify(body),
}), identity);
const json = async (response: Response) => response.clone().json() as Promise<Record<string, unknown>>;

async function clean(owner: string) {
 await pool.query('DELETE FROM inventory_consumption_events WHERE owner_id=$1', [owner]);
 await pool.query('DELETE FROM inventory_reservations WHERE owner_id=$1', [owner]);
 await pool.query('DELETE FROM inventory_movements WHERE owner_id=$1', [owner]);
 await pool.query('DELETE FROM inventory_items WHERE owner_id=$1', [owner]);
}

before(async () => {
 const result = await pool.query('SELECT current_schema() AS schema');
 assert.equal(result.rows[0].schema, 'public');
});

test('Inventory consumption atomically debits a reserved OS quantity and is owner-scoped/idempotent', async () => {
 const owner = randomUUID(), otherOwner = randomUUID(), itemId = randomUUID(), orderId = randomUUID(), reservationId = randomUUID();
 try {
  await pool.query(`INSERT INTO service_orders (id,owner_id,title,client,category,description,created_at,status,version)
    VALUES ($1,$2,'OS consumption','Synthetic client','Field','Inventory consumption test',now(),'executing',1)`, [orderId, owner]);
  assert.equal((await inventoryCommand(req('/api/inventory', 'POST', { type: 'create', id: itemId, sku: `CON-${itemId.slice(0, 8)}`, name: 'Consumable material', unit: 'un', minimum: '0' }, owner))).status, 201);
  assert.equal((await inventoryCommand(req('/api/inventory', 'POST', { type: 'move', id: randomUUID(), itemId, direction: 'in', quantity: '5', reference: 'Receipt for consumption', orderId: null }, owner))).status, 201);
  const preview=(who:string,requested:string,order?:string)=>previewStock(req('/api/inventory/commitment-preflight','POST',{itemId,requested,...(order?{orderId:order}:{})},who));
  assert.equal((await preview(otherOwner,'1')).status,404,'tenant cannot read another owners physical inventory');
  assert.equal((await preview(owner,'1',randomUUID())).status,404,'foreign order cannot be used to query availability');
  const physical=await preview(owner,'4',orderId);
  assert.equal(physical.status,200);
  assert.equal((await physical.json() as {canReserve:boolean;availableMilli:string}).availableMilli,'5000');
  const reservation = { type: 'reserve', id: reservationId, itemId, sourceDocumentType: 'service-order', sourceDocumentId: orderId, quantity: '4', reference: 'Reserve for OS' };
  assert.equal((await inventoryCommand(req('/api/inventory', 'POST', {...reservation,id:randomUUID(),sourceDocumentId:randomUUID()}, owner))).status,409,
   'fake source OS cannot create reservation');
  assert.equal((await inventoryCommand(req('/api/inventory', 'POST', {...reservation,id:randomUUID(),sourceDocumentType:'purchase-order'}, owner))).status,201,
   'legacy generic references remain possible, but not interchangeable with service order consumption');
  // The test must not leave a second active reservation, which would reduce
  // availability. The non-service reservation is independently tested below.
  await pool.query('DELETE FROM inventory_reservations WHERE owner_id=$1 AND source_document_type=$2',[owner,'purchase-order']);
  assert.equal((await inventoryCommand(req('/api/inventory', 'POST', reservation, owner))).status, 201);
  const committed=await preview(owner,'2');
  assert.equal(committed.status,200);
  const proof=await committed.json() as {canReserve:boolean;shortageMilli:string;committedMilli:string;forecastIncomingMilli:string};
  assert.equal(proof.canReserve,false,'committed stock is not promised twice');
  assert.equal(proof.committedMilli,'4000');
  assert.equal(proof.shortageMilli,'1000');
  assert.equal(proof.forecastIncomingMilli,'0','physical stock movement does not manufacture purchase orders');
  const otherTypeReservationId=randomUUID();
  assert.equal((await inventoryCommand(req('/api/inventory','POST',{
   type:'reserve',id:otherTypeReservationId,itemId,sourceDocumentType:'work-order',
   sourceDocumentId:orderId,quantity:'1',reference:'Wrong document type'
  },owner))).status,201);
  assert.equal((await inventoryCommand(req('/api/inventory','POST',{
   type:'consume',id:randomUUID(),itemId,orderId,reservationId:otherTypeReservationId,
   quantity:'1',reference:'Forged consumption as OS'
  },owner))).status,409,'work-order reservation cannot masquerade as canonical OS');
  const consume = { type: 'consume', id: randomUUID(), itemId, orderId, reservationId, quantity: '2', reference: 'Consume on OS' };
  const first = await inventoryCommand(req('/api/inventory', 'POST', consume, owner));
  assert.equal(first.status, 201);
  assert.equal((await inventoryCommand(req('/api/inventory', 'POST', consume, owner))).status, 200);
  assert.equal((await inventoryCommand(req('/api/inventory', 'POST', { ...consume, id: randomUUID() }, otherOwner))).status, 404);
  const second = await inventoryCommand(req('/api/inventory', 'POST', { ...consume, id: randomUUID() }, owner));
  assert.equal(second.status, 201);
  assert.equal((await inventoryCommand(req('/api/inventory', 'POST', { ...consume, id: randomUUID(), quantity: '1' }, owner))).status, 409);
  const directOut=await inventoryCommand(req('/api/inventory','POST',{
   type:'move',id:randomUUID(),itemId,direction:'out',quantity:'2',
   reference:'Would consume committed reserved stock',orderId:null
  },owner));
  assert.equal(directOut.status,409,'outgoing transfer cannot consume another document reservation');
  const state = await pool.query(`SELECT r.status,r.quantity,r.consumed_quantity,
      (SELECT COALESCE(SUM(delta),0) FROM inventory_movements WHERE item_id=r.item_id AND owner_id=r.owner_id) AS balance,
      (SELECT COUNT(*) FROM inventory_consumption_events WHERE reservation_id=r.id) AS events
    FROM inventory_reservations r WHERE r.id=$1`, [reservationId]);
  assert.equal(state.rows[0].status, 'consumed');
  // Inventory quantities are persisted as thousandths to preserve decimal
  // precision; 4 units = 4000 and the remaining balance is 1 unit = 1000.
  assert.equal(Number(state.rows[0].quantity), 4000);
  assert.equal(Number(state.rows[0].consumed_quantity), 4000);
  assert.equal(Number(state.rows[0].balance), 1000);
  assert.equal(Number(state.rows[0].events), 2);
 } finally { await clean(owner); await clean(otherOwner); }
});
after(async () => { await closeDatabase(); await pool.end(); });

test('Inventory Ledger reservation is owner-scoped, idempotent, and protects availability under concurrency', async () => {
 const owner = randomUUID(), otherOwner = randomUUID(), itemId = randomUUID(), sourceId = randomUUID(), reservationId = randomUUID();
 try {
  assert.equal((await inventoryCommand(req('/api/inventory', 'POST', { type: 'create', id: itemId, sku: `RSV-${itemId.slice(0, 8)}`, name: 'Reservable material', unit: 'un', minimum: '0' }, owner))).status, 201);
  assert.equal((await inventoryCommand(req('/api/inventory', 'POST', { type: 'move', id: randomUUID(), itemId, direction: 'in', quantity: '10', reference: 'Reservation stock', orderId: null }, owner))).status, 201);
  const payload = { type: 'reserve', id: reservationId, itemId, sourceDocumentType: 'purchase-order', sourceDocumentId: sourceId, quantity: '7', reference: 'Reserve for source document' };
  assert.equal((await inventoryCommand(req('/api/inventory', 'POST', payload, owner))).status, 201);
  assert.equal((await inventoryCommand(req('/api/inventory', 'POST', payload, owner))).status, 200);
  assert.equal((await inventoryCommand(req('/api/inventory', 'POST', { ...payload, id: randomUUID() }, otherOwner))).status, 404);
  const concurrent = await Promise.all([
   inventoryCommand(req('/api/inventory', 'POST', { type: 'reserve', id: randomUUID(), itemId, sourceDocumentType: 'work-order', sourceDocumentId: randomUUID(), quantity: '3', reference: 'Concurrent reservation A' }, owner)),
   inventoryCommand(req('/api/inventory', 'POST', { type: 'reserve', id: randomUUID(), itemId, sourceDocumentType: 'work-order', sourceDocumentId: randomUUID(), quantity: '3', reference: 'Concurrent reservation B' }, owner)),
  ]);
  assert.deepEqual(concurrent.map(response => response.status).sort(), [201, 409]);
  const detailRequest = setTestIdentity(new Request(`http://localhost/api/inventory?item=${itemId}`, { method: 'GET' }), owner);
  const detail = await getInventory(detailRequest);
  assert.equal(detail.status, 200);
  const body = await json(detail) as { item: { balance: number; reserved: number; available: number }; reservations: unknown[] };
  assert.equal(Number(body.item.balance), 10000);
  assert.equal(Number(body.item.reserved), 10000);
  assert.equal(Number(body.item.available), 0);
  assert.equal(body.reservations.length, 2);
 } finally { await clean(owner); await clean(otherOwner); }
});


test('501 persistent stock movements paginate without fabricating a full-history reconciliation',async()=>{
 const owner=randomUUID(),foreign=randomUUID(),itemId=randomUUID();
 const ids=Array.from({length:501},()=>randomUUID());
 const read=(who:string,page:string)=>getInventory(setTestIdentity(
  new Request('http://localhost/api/inventory?item='+itemId+'&page='+page),who));
 try{
  const created=await inventoryCommand(req('/api/inventory','POST',{
   type:'create',id:itemId,sku:'HIST-'+itemId.slice(0,8),
   name:'Large inventory audit fixture',unit:'un',minimum:'0',
  },owner));
  assert.equal(created.status,201);
  // Disposable PostgreSQL only: 501 immutable physical facts, no staging writes.
  await pool.query(
   'INSERT INTO inventory_movements(id,item_id,owner_id,delta,reference,created_at,request_hash,correlation_id) '+
   "SELECT seed.id,$2,$3,1000,'CI-AUDIT-HISTORY','2026-11-20T10:00:00Z',('ci-history-'||seed.id),'CI-HISTORY' "+
   'FROM unnest($1::text[]) AS seed(id)',[ids,itemId,owner]);
  const p1=await read(owner,'1');
  assert.equal(p1.status,200,JSON.stringify(await p1.clone().json()));
  const a=await p1.json() as {
   item:{balance:number};movements:Array<{id:string}>;pageInfo:{
    page:number;movementsTotal:number;movementsHasMore:boolean;snapshotComplete:boolean;
   };ledger:{entries:Array<{balanceAfter:number}>;closingBalance:number;reconciliation:{status:string}};
  };
  assert.equal(Number(a.item.balance),501000);
  assert.equal(a.movements.length,500);
  assert.equal(a.pageInfo.movementsTotal,501);
  assert.equal(a.pageInfo.movementsHasMore,true);
  assert.equal(a.pageInfo.snapshotComplete,false);
  assert.equal(a.ledger.reconciliation.status,'partial','a truncated page may not certify the global ledger');
  assert.equal(a.ledger.closingBalance,500000);
  const p2=await read(owner,'2');
  assert.equal(p2.status,200);
  const b=await p2.json() as typeof a;
  assert.equal(b.movements.length,1);
  assert.equal(b.pageInfo.movementsTotal,501);
  assert.equal(b.pageInfo.movementsHasMore,false);
  assert.equal(b.pageInfo.snapshotComplete,false,'a final page is not an independent complete ledger');
  assert.equal(b.ledger.entries[0].balanceAfter,501000,'page 2 starts with the persisted running opening balance');
  assert.equal(b.ledger.closingBalance,501000);
  assert.equal(b.ledger.reconciliation.status,'partial','the last page alone cannot certify all 501 historical facts');
  assert.equal(new Set([...a.movements,...b.movements].map(x=>x.id)).size,501);
  const outOfRange=await read(owner,'3');
  assert.equal(outOfRange.status,200);
  assert.equal((await outOfRange.json() as typeof a).ledger.reconciliation.status,'partial',
   'a page beyond the history cannot certify an empty sample');
  for(const invalid of ['0','10001','1&page=2']){
   const denied=await read(owner,invalid);
   assert.equal(denied.status,400,'reject invalid/duplicate inventory pages');
  }
  assert.equal((await read(foreign,'1')).status,404,'cross-owner item discovery denied');
  const persisted=await pool.query('SELECT COUNT(*)::int AS n,SUM(delta)::bigint AS total FROM inventory_movements WHERE item_id=$1',[itemId]);
  assert.equal(persisted.rows[0].n,501);
  assert.equal(String(persisted.rows[0].total),'501000');
 }finally{
  await clean(owner);await clean(foreign);
 }
});

test('warehouse lowOnly filter is server-paginated and isolated to the authenticated owner',async()=>{
 const owner=randomUUID(),outsider=randomUUID(),low=randomUUID(),healthy=randomUUID();
 try{
  for(const [itemId,tag] of [[low,'LOW'],[healthy,'OK']]){
   const created=await inventoryCommand(req('/api/inventory','POST',{
    type:'create',id:itemId,sku:tag+'-'+itemId.slice(0,8),name:tag+' inventory fixture',unit:'un',minimum:'1'
   },owner));
   assert.equal(created.status,201);
  }
  assert.equal((await inventoryCommand(req('/api/inventory','POST',{
   type:'move',id:randomUUID(),itemId:healthy,direction:'in',quantity:'5',
   reference:'Physical inventory fixture',orderId:null
  },owner))).status,201);
  const read=(actor:string,q:string)=>getInventory(setTestIdentity(
   new Request('http://localhost/api/inventory?'+q),actor));
  const page=await read(owner,'lowOnly=true&page=1');
  assert.equal(page.status,200,JSON.stringify(await page.clone().json()));
  const body=await page.json() as {items:Array<{id:string}>};
  assert.equal(body.items.some(x=>x.id===low),true);
  assert.equal(body.items.some(x=>x.id===healthy),false);
  assert.equal(((await (await read(outsider,'lowOnly=true&page=1')).json()) as {items:unknown[]}).items.length,0);
  assert.equal((await read(owner,'lowOnly=bogus')).status,400);
 }finally{await clean(owner);await clean(outsider);}
});
