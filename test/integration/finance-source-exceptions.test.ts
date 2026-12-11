import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { setTestIdentity } from '../../lib/api/test-identity.mjs';
import { closeDatabase } from '../../db/raw';
import { GET as exceptions } from '../../app/api/finance/periods/exceptions/route';
import { GET as preflight } from '../../app/api/finance/periods/preflight/route';

if (process.env.NODE_ENV!=='test'||!process.env.DATABASE_URL)
 throw new Error('Disposable real PostgreSQL and NODE_ENV=test are required');
const db=new Pool({connectionString:process.env.DATABASE_URL,max:3});
const ownerA=randomUUID(),ownerB=randomUUID(),otherJournal=randomUUID();
const ids={a1:randomUUID(),a2:randomUUID(),b1:randomUUID(),receipt:randomUUID(),
 payable:randomUUID(),payment:randomUUID()};
const day=new Date().toISOString().slice(0,10),now=new Date().toISOString();
const link=(owner:string,path:string)=>setTestIdentity(new Request('http://localhost'+path),owner);
const url=(start:string,end:string,extra='')=>'/api/finance/periods/exceptions?periodStart='+start+'&periodEnd='+end+extra;
const respond=async(r:Response)=>r.clone().json() as Promise<Record<string,unknown>>;
type AuditItem={
 sourceId:string;exception:string;journalId:string|null;orderId:string|null;
 measurementId:string|null;canAutoRegularize:boolean;amountScaled:string;
 eventKind:string|null;receivableId:string|null;
};
type AuditPayload={
 items:AuditItem[];summary:{totalExceptions:number;ready:boolean};pageInfo:{total:number};
};
type PreflightPayload={
 blockingInvoices:number;unpostedCashEvents:number;unpostedPayables:number;
 unpostedPayablePayments:number;canClose:boolean;
};
after(async()=>{await closeDatabase();await db.end();});

async function invoice(id:string,owner:string,amount:string){
 const order=randomUUID(),measurement=randomUUID();
 await db.query('INSERT INTO service_orders(id,owner_id,title,client,category,description,created_at) VALUES($1,$2,$3,$4,$5,$6,$7)',
  [order,owner,'CISNE CI historical origin','Synthetic owner','Serviços','Read-only accounting audit',now]);
 await db.query('INSERT INTO measurements(id,order_id,description,amount,status,created_at) VALUES($1,$2,$3,$4,$5,$6)',
  [measurement,order,'Documented source',amount,'approved',now]);
 await db.query('INSERT INTO invoices(id,measurement_id,order_id,amount,due_date,created_at) VALUES($1,$2,$3,$4,$5,$6)',
  [id,measurement,order,amount,day,now]);
 return {order,measurement};
}

test('read-only legacy exceptions preserve exact source/document/amount and close-gate integrity across two owners',async()=>{
 const baseline=Number((await db.query('SELECT COUNT(*)::int AS total FROM journal_entries WHERE actor_id=$1',[ownerA])).rows[0].total);
 const first=await invoice(ids.a1,ownerA,'10000');
 await invoice(ids.a2,ownerA,'9007199254740993');
 await invoice(ids.b1,ownerB,'7000');
 await db.query('INSERT INTO receivables(id,invoice_id,amount,due_date,created_at) VALUES($1,$2,$3,$4,$5)',
  [randomUUID(),ids.a1,'10000',day,now]);
 const receivable=(await db.query('SELECT id FROM receivables WHERE invoice_id=$1',[ids.a1])).rows[0].id;
 await db.query('INSERT INTO receivable_settlements(id,receivable_id,kind,amount,effective_date,reference,created_at,actor_id,request_hash,correlation_id) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)',
  [ids.receipt,receivable,'receipt','5000',day,'CI receipt',now,ownerA,'ci',randomUUID()]);
 await db.query('INSERT INTO payables(id,supplier,source_reference,description,amount,due_date,created_at,actor_id,request_hash,correlation_id) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)',
  [ids.payable,'Synthetic supplier','CI-AP-'+ids.payable,'External support not attested','9000',day,now,ownerA,'ci',randomUUID()]);
 await db.query('INSERT INTO payable_payments(id,payable_id,kind,amount,effective_date,reference,created_at,actor_id,request_hash,correlation_id) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)',
  [ids.payment,ids.payable,'payment','3000',day,'CI paid',now,ownerA,'ci',randomUUID()]);
 // A deliberately owner-mismatched journal can have a valid FK but is NOT a
 // ledger link for A. SQL NULL must never make close/readiness miss it.
 await db.query("INSERT INTO journal_entries(id,effective_date,source_reference,description,status,expected_count,created_at,actor_id,request_hash,correlation_id) VALUES($1,$2,$3,$4,'posted',2,$5,$6,$7,$8)",
  [otherJournal,day,'CI-OTHER','Synthetic foreign entry',now,ownerB,'ci',randomUUID()]);
 await db.query('INSERT INTO accounting_invoice_links(id,actor_id,invoice_id,journal_id,amount,request_hash,correlation_id,created_at) VALUES($1,$2,$3,$4,$5,$6,$7,$8)',
  [randomUUID(),ownerA,ids.a1,otherJournal,'10000','ci',randomUUID(),now]);

 const a=await exceptions(link(ownerA,url(day,day)));
 assert.equal(a.status,200,JSON.stringify(await respond(a)));
 const pa=await respond(a) as unknown as AuditPayload;
 assert.equal(pa.summary.totalExceptions,5);
 assert.equal(pa.summary.ready,false);
 assert.equal(pa.items.length,5);
 const invoiceMismatch=pa.items.find((x:AuditItem)=>x.sourceId===ids.a1);
 assert.ok(invoiceMismatch);
 assert.equal(invoiceMismatch.exception,'invalid_source_journal');
 assert.equal(invoiceMismatch.journalId,otherJournal);
 assert.equal(invoiceMismatch.orderId,first.order);
 assert.equal(invoiceMismatch.measurementId,first.measurement);
 assert.equal(invoiceMismatch.canAutoRegularize,false);
 const large=pa.items.find((x:AuditItem)=>x.sourceId===ids.a2);
 assert.ok(large);
 assert.equal(large.amountScaled,'9007199254740993');
 assert.equal(large.exception,'missing_source_journal');
 const actualPayment=pa.items.find((x:AuditItem)=>x.sourceId===ids.payment);
 assert.ok(actualPayment);
 assert.equal(actualPayment.eventKind,'payment');
 const actualReceipt=pa.items.find((x:AuditItem)=>x.sourceId===ids.receipt);
 assert.ok(actualReceipt);
 assert.equal(actualReceipt.receivableId,receivable);
 const pf=await preflight(link(ownerA,'/api/finance/periods/preflight?periodStart='+day+'&periodEnd='+day));
 assert.equal(pf.status,200);
 const pre=await respond(pf) as unknown as PreflightPayload;
 assert.equal(pre.blockingInvoices,2);
 assert.equal(pre.unpostedCashEvents,1);
 assert.equal(pre.unpostedPayables,1);
 assert.equal(pre.unpostedPayablePayments,1);
 assert.equal(pre.canClose,false);
 const filtered=await exceptions(link(ownerA,url(day,day,'&sourceType=invoice')));
 const fi=await respond(filtered) as unknown as AuditPayload;
 assert.equal(fi.pageInfo.total,2);
 assert.equal(fi.items.length,2);
 const b=await exceptions(link(ownerB,url(day,day)));
 assert.equal(b.status,200);
 const pb=await respond(b) as unknown as AuditPayload;
 assert.equal(pb.summary.totalExceptions,1);
 assert.equal(pb.items[0].sourceId,ids.b1);
 assert.equal(pb.items.some((x:AuditItem)=>x.sourceId===ids.a1||x.sourceId===ids.payable),false);
 const priorCount=await db.query('SELECT COUNT(*)::int AS total FROM journal_entries WHERE actor_id=$1',[ownerA]);
 assert.equal(priorCount.rows[0].total,baseline);
 assert.equal((await exceptions(link(ownerA,url(day,day,'&page=2')))).status,200);
 const empty=await respond(await exceptions(link(ownerA,url(day,day,'&page=2')))) as unknown as AuditPayload;
 assert.equal(empty.items.length,0);
 for(const extra of ['&unknown=yes','&page=0','&sourceType=unapproved','&page=1&page=2']){
  const denied=await exceptions(link(ownerA,url(day,day,extra)));
  assert.equal(denied.status,400,extra);
 }
});
