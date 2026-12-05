import test,{after} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {Pool} from 'pg';
import {closeDatabase} from '../../db/raw';
import {setTestIdentity} from '../../lib/api/test-identity.mjs';
import {GET,POST} from '../../app/api/procurement/requisitions/route';
import {POST as procurement} from '../../app/api/procurement/route';
import {POST as osCommand} from '../../app/api/commands/route';
import {POST as inventory} from '../../app/api/inventory/route';
import {POST as approvePurchaseOrder} from '../../app/api/procurement/[id]/commands/route';
import {POST as receivePurchaseOrder} from '../../app/api/procurement/[id]/receipts/route';
import {confirmedRequisitionReceipt,validateRequisitionPage} from '../../app/components/enterprise/PurchaseRequisitionsPanel';
if(process.env.NODE_ENV!=='test'||!process.env.DATABASE_URL)
 throw Error('REQUISITION_REQUIRES_DISPOSABLE_POSTGRES');
if(!['localhost','127.0.0.1','::1'].includes(new URL(process.env.DATABASE_URL).hostname))
 throw Error('REQUISITION_SHARED_DATABASE_FORBIDDEN');
const pool=new Pool({connectionString:process.env.DATABASE_URL});
after(async()=>{await closeDatabase();await pool.end();});
const actor=randomUUID(),foreign=randomUUID(),supplier=randomUUID(),
 itemA=randomUUID(),itemB=randomUUID(),os=randomUUID(),requisition=randomUUID(),po=randomUUID();
const req=(path:string,body:unknown,who=actor)=>setTestIdentity(new Request('http://localhost'+path,{
 method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)}),who);
const send=(p:unknown,who=actor)=>POST(req('/api/procurement/requisitions',p,who));
test('requisition approval commits exact supplier PO valuation, receipts and inventory without duplicating facts',async()=>{
 assert.equal((await pool.query("SELECT id FROM _cisne_schema_migrations WHERE id='0046_purchase_requisitions'")).rowCount,1);
 const s=await procurement(req('/api/procurement',{type:'supplier',id:supplier,
 legalName:'Fornecedor Req CI',document:'DOC-CI-'+supplier.slice(0,8),email:''}));
 assert.equal(s.status,201,JSON.stringify(await s.clone().json()));
 for(const item of [itemA,itemB]){
  const r=await inventory(req('/api/inventory',{type:'create',id:item,
   sku:'REQ-'+item.slice(0,8),name:'Material Req CI',unit:'un',minimum:'0'}));
  assert.equal(r.status,201);
 }
 const now=new Date().toISOString();
 await pool.query(`INSERT INTO service_orders(id,owner_id,title,client,category,description,status,created_at)
 VALUES($1,$2,'OS Suprimento','Cliente CI','Serviços','Demanda rastreada','authorized',$3)`,[os,actor,now]);
 const data={action:'create',key:randomUUID(),id:requisition,orderId:os,supplierId:supplier,
  reference:'RQ-CI-PO',justification:'Materiais para executar a OS',
  expectedOn:'2027-04-01',freightScaled:20000,additionalCostsScaled:10000,
  lines:[{id:randomUUID(),itemId:itemA,quantityMilli:3000,unitPriceScaled:125000,
    discountScaled:0,taxScaled:0},{id:randomUUID(),itemId:itemB,quantityMilli:2000,
    unitPriceScaled:40000,discountScaled:0,taxScaled:0}]};
 const [first,again]=await Promise.all([send(data),send(data)]);
 assert.deepEqual([first.status,again.status],[201,201]);
 assert.equal(confirmedRequisitionReceipt(await first.clone().json(),data),true,
  'the actual persisted requisition creation must satisfy the frontend receipt contract');
 assert.equal(confirmedRequisitionReceipt(await again.clone().json(),data),true,
  'idempotent concurrent creation must identify the same requisition and version');
 assert.equal((await pool.query('SELECT COUNT(*)::int n FROM purchase_requisitions WHERE id=$1',[requisition])).rows[0].n,1);
 assert.equal((await pool.query('SELECT COUNT(*)::int n FROM purchase_requisition_lines WHERE requisition_id=$1',[requisition])).rows[0].n,2);
 assert.equal((await send({...data,key:randomUUID(),id:randomUUID()},foreign)).status,404);
 assert.equal((await send({action:'approve',key:randomUUID(),id:requisition,expectedVersion:1},foreign)).status,404);
 // The OS state is a transactional precondition, not a one-time snapshot
 // stored at requisition creation. An already-closed OS must block approval.
 await pool.query("UPDATE service_orders SET status='completed' WHERE id=$1",[os]);
 const blockedApproval=await send({action:'approve',key:randomUUID(),id:requisition,expectedVersion:1});
 assert.equal(blockedApproval.status,409,'closed OS must block requisition approval');
 assert.equal((await pool.query('SELECT status,row_version FROM purchase_requisitions WHERE id=$1',[requisition])).rows[0].status,'draft');
 await pool.query("UPDATE service_orders SET status='authorized' WHERE id=$1",[os]);
 const approvalCommand={action:'approve',key:randomUUID(),id:requisition,expectedVersion:1};
 const approved=await send(approvalCommand);
 assert.equal(approved.status,200,JSON.stringify(await approved.clone().json()));
 assert.equal(confirmedRequisitionReceipt(await approved.clone().json(),approvalCommand),true,
  'approval must match the requisition identity, authorized transition and new rowVersion');
 const started=await osCommand(req('/api/commands',{command:'start',id:os,key:randomUUID(),version:1}));
 assert.equal(started.status,201,'start linked OS before checking its closeout guard');
 const blockedClose=await osCommand(req('/api/commands',{command:'complete',id:os,key:randomUUID(),version:2}));
 assert.equal(blockedClose.status,409,'approved requisition blocks OS closure until converted or cancelled');
 assert.equal((await pool.query('SELECT status FROM service_orders WHERE id=$1',[os])).rows[0].status,'executing');
 const convert={action:'convert',key:randomUUID(),id:requisition,expectedVersion:2,purchaseOrderId:po};
 // OS closure between approval and PO conversion must also fail atomically.
 await pool.query("UPDATE service_orders SET status='completed' WHERE id=$1",[os]);
 const blockedConversion=await send(convert);
 assert.equal(blockedConversion.status,409,'closed OS must block PO conversion');
 assert.equal((await pool.query('SELECT status FROM purchase_requisitions WHERE id=$1',[requisition])).rows[0].status,'approved');
 assert.equal((await pool.query('SELECT COUNT(*)::int n FROM supplier_purchase_orders WHERE id=$1',[po])).rows[0].n,0);
 await pool.query("UPDATE service_orders SET status='executing' WHERE id=$1",[os]);
 const [converted,replayed]=await Promise.all([send(convert),send(convert)]);
 assert.deepEqual([converted.status,replayed.status],[200,200]);
 const conversion=(await converted.json()) as {purchaseOrderId:string;purchaseTotalScaled:string};
 assert.equal(confirmedRequisitionReceipt(conversion,convert),true,
  'the real PO conversion must satisfy the UI contract and preserve purchaseOrderId');
 assert.equal(confirmedRequisitionReceipt(await replayed.json(),convert),true,
  'a concurrent conversion replay cannot point the UI at another purchase order');
 assert.equal(conversion.purchaseOrderId,po);assert.equal(conversion.purchaseTotalScaled,'485000');
 const row=(await pool.query('SELECT status,row_version,purchase_order_id FROM purchase_requisitions WHERE id=$1',[requisition])).rows[0];
 assert.deepEqual(row,{status:'converted',row_version:3,purchase_order_id:po});
 const purchase=(await pool.query('SELECT total,status,supplier_id,owner_id FROM supplier_purchase_orders WHERE id=$1',[po])).rows[0];
 assert.equal(purchase.total,485000);assert.equal(purchase.status,'draft');
 assert.equal(purchase.owner_id,actor);assert.equal(purchase.supplier_id,supplier);
 assert.equal((await pool.query('SELECT COUNT(*)::int n FROM supplier_purchase_order_lines WHERE order_id=$1',[po])).rows[0].n,2);
 const closed=await osCommand(req('/api/commands',{command:'complete',id:os,key:randomUUID(),version:2}));
 assert.equal(closed.status,201,'converted purchasing obligation permits OS closure');
 assert.equal((await pool.query('SELECT status FROM service_orders WHERE id=$1',[os])).rows[0].status,'completed');
 const stale=await send({...convert,key:randomUUID(),purchaseOrderId:randomUUID()});
 assert.equal(stale.status,409);
 const approval=await approvePurchaseOrder(req('/api/procurement/'+po+'/commands',{
  key:randomUUID(),version:1,command:'approve'}),{params:Promise.resolve({id:po})});
 assert.equal(approval.status,200,JSON.stringify(await approval.clone().json()));
 const lines=(await pool.query('SELECT id,item_id FROM supplier_purchase_order_lines WHERE order_id=$1 ORDER BY position',[po])).rows;
 const partial={key:randomUUID(),version:2,reference:'RECEBIMENTO-PARCIAL-CI',
  lines:[{lineId:lines[0].id,accepted:'1',rejected:'0'}]};
 const posted=await receivePurchaseOrder(req('/api/procurement/'+po+'/receipts',partial),{params:Promise.resolve({id:po})});
 assert.equal(posted.status,201,JSON.stringify(await posted.clone().json()));
 const receiptReplay=await receivePurchaseOrder(req('/api/procurement/'+po+'/receipts',partial),{params:Promise.resolve({id:po})});
 assert.equal(receiptReplay.status,200);
 const firstBalance=(await pool.query('SELECT COALESCE(SUM(delta),0)::int n FROM inventory_movements WHERE item_id=$1',[itemA])).rows[0].n;
 assert.equal(firstBalance,1000,'one partial receipt only');
 const finish=await receivePurchaseOrder(req('/api/procurement/'+po+'/receipts',{
  key:randomUUID(),version:3,reference:'RECEBIMENTO-FINAL-CI',
  lines:[{lineId:lines[0].id,accepted:'2',rejected:'0'},
   {lineId:lines[1].id,accepted:'2',rejected:'0'}]}),{params:Promise.resolve({id:po})});
 assert.equal(finish.status,201,JSON.stringify(await finish.clone().json()));
 const balances=(await pool.query('SELECT item_id,SUM(delta)::int n FROM inventory_movements WHERE procurement_order_id=$1 GROUP BY item_id',[po])).rows;
 assert.equal(balances.find(x=>x.item_id===itemA)?.n,3000);
 assert.equal(balances.find(x=>x.item_id===itemB)?.n,2000);
 assert.equal((await pool.query('SELECT status FROM supplier_purchase_orders WHERE id=$1',[po])).rows[0].status,'received');
 const lineage=await pool.query(`SELECT pol.item_id,pol.quantity::int AS ordered,
  COALESCE(SUM(rl.accepted_quantity),0)::int AS accepted,
  COALESCE(SUM(m.delta),0)::int AS physical
  FROM supplier_purchase_order_lines pol
  LEFT JOIN procurement_receipt_lines rl ON rl.order_line_id=pol.id
  LEFT JOIN inventory_movements m ON m.procurement_receipt_line_id=rl.id
   AND m.procurement_order_id=$1 AND m.owner_id=$2
  WHERE pol.order_id=$1 AND pol.owner_id=$2
  GROUP BY pol.item_id,pol.quantity ORDER BY pol.item_id`,[po,actor]);
 assert.deepEqual(lineage.rows.map(row=>({itemId:row.item_id,ordered:row.ordered,
  accepted:row.accepted,physical:row.physical})).sort((x,y)=>x.itemId.localeCompare(y.itemId)),
  [{itemId:itemA,ordered:3000,accepted:3000,physical:3000},
   {itemId:itemB,ordered:2000,accepted:2000,physical:2000}]
   .sort((x,y)=>x.itemId.localeCompare(y.itemId)),
  'every requisition line must become the same PO quantity, accepted physical receipt and owner-scoped stock movement');
 const ownedResponse=await GET(setTestIdentity(new Request('http://localhost/api/procurement/requisitions?page=1') ,actor));
 const ours=(await ownedResponse.json()) as
  {items:Array<{purchaseOrderId:string;status:string;approvedBasisScaled:string;purchaseOrderStatus:string}>};
 assert.equal(ownedResponse.status,200);
 assert.equal(validateRequisitionPage(ours,1),true,
  'a real owner-scoped PostgreSQL requisition list must satisfy the exact frontend pagination contract');
 assert.equal(ours.items[0].status,'converted');
 assert.equal(ours.items[0].purchaseOrderId,po);
 assert.equal(ours.items[0].approvedBasisScaled,'485000');
 assert.equal(ours.items[0].purchaseOrderStatus,'received');
 const others=(await (await GET(setTestIdentity(new Request('http://localhost/api/procurement/requisitions'),foreign))).json()) as {items:unknown[]};
 assert.equal(others.items.length,0);
 assert.equal((await pool.query('SELECT COUNT(*)::int n FROM purchase_requisition_events WHERE requisition_id=$1',[requisition])).rows[0].n,3);
 await assert.rejects(pool.query('DELETE FROM purchase_requisition_events WHERE requisition_id=$1',[requisition]),/CISNE_SERVICE_NEED_APPEND_ONLY/);
});
