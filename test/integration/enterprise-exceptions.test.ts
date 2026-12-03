import test,{before,after} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {Pool} from 'pg';
import {setTestIdentity} from '../../lib/api/test-identity.mjs';
import {closeDatabase} from '../../db/raw';
import {GET} from '../../app/api/enterprise/exceptions/route';
const conn=process.env.DATABASE_URL;
if(process.env.NODE_ENV!=='test'||!conn)throw Error('NO-GO: disposable PostgreSQL required');
const uri=new URL(conn);
if(!['localhost','127.0.0.1'].includes(uri.hostname)||!['/cisne_ci','/cisne_test'].includes(uri.pathname))
 throw Error('NO-GO: cross-domain fixtures must not touch shared data');
const pool=new Pool({connectionString:conn,max:3});
const owner=randomUUID(),outsider=randomUUID(),anonymous=randomUUID();
const ids={completed:randomUUID(),completedCancelled:randomUUID(),completedPending:randomUUID(),
 completedExecution:randomUUID(),cancelledMeasure:randomUUID(),draftMeasure:randomUUID(),
 unmeasuredExecution:randomUUID(),billed:randomUUID(),foreignOrder:randomUUID(),
 pendingMeasure:randomUUID(),invoiceMeasure:randomUUID(),invoice:randomUUID(),ar:randomUUID(),
 payable:randomUUID(),foreignPayable:randomUUID(),payment:randomUUID(),cash:randomUUID(),stmt:randomUUID(),line:randomUUID()};
const now=new Date().toISOString();
const read=(who:string,category='all',asOf='2028-01-01')=>GET(setTestIdentity(new Request(
 'http://localhost/api/enterprise/exceptions?'+new URLSearchParams({category,asOf,page:'1'})),who));
type Result={items:Array<{id:string;code:string;category:string;orderId:string|null}>;
 summary:{allOpen:number;total:number;byCategory:Array<{category:string;total:number}>};pageInfo:{hasMore:boolean};error?:string};
const json=async(res:Response)=>res.json() as Promise<Result>;
before(async()=>{
 for(const [id,actor,status] of [[ids.completed,owner,'completed'],
   [ids.completedCancelled,owner,'completed'],[ids.completedPending,owner,'completed'],
   [ids.completedExecution,owner,'completed'],[ids.billed,owner,'authorized'],
   [ids.foreignOrder,outsider,'completed']]){
  await pool.query("INSERT INTO service_orders(id,owner_id,title,client,category,description,created_at,status) VALUES($1,$2,'CI exception order','CI client','Serviços','CI', $3,$4)",
   [id,actor,now,status]);
 }
 await pool.query("INSERT INTO measurements(id,order_id,description,amount,status,created_at) VALUES($1,$2,'Cancelled CI measurement',10000,'cancelled',$3)",
  [ids.cancelledMeasure,ids.completedCancelled,now]);
 await pool.query("INSERT INTO measurements(id,order_id,description,amount,status,created_at) VALUES($1,$2,'Approval pending CI',10000,'draft',$3)",
  [ids.draftMeasure,ids.completedPending,now]);
 await pool.query("INSERT INTO order_events(id,order_id,command,version,created_at,actor_id,request_hash,target_id,correlation_id) VALUES($1,$2,'report',1,$3,$4,'ci',$1,'ci')",
  [ids.unmeasuredExecution,ids.completedExecution,now,owner]);
 await pool.query("INSERT INTO execution_entries(id,order_id,kind,resource_kind,description,quantity,unit,resource_reference,effective_date,reference,actor_id,created_at) VALUES($1,$2,'report','labor','Unmeasured CI execution',10000,'hora','CI-PROF','2027-12-10','CI-EXEC-UNMEASURED',$3,$4)",
  [ids.unmeasuredExecution,ids.completedExecution,owner,now]);
 await pool.query("INSERT INTO measurements(id,order_id,description,amount,status,created_at) VALUES($1,$2,'Pending CI measurement',20000,'approved',$3)",
  [ids.pendingMeasure,ids.billed,now]);
 await pool.query("INSERT INTO measurements(id,order_id,description,amount,status,created_at) VALUES($1,$2,'Billed CI measurement',55000,'billed',$3)",
  [ids.invoiceMeasure,ids.billed,now]);
 await pool.query("INSERT INTO invoices(id,measurement_id,order_id,amount,due_date,created_at) VALUES($1,$2,$3,55000,'2027-12-15',$4)",
  [ids.invoice,ids.invoiceMeasure,ids.billed,now]);
 await pool.query("INSERT INTO receivables(id,invoice_id,amount,due_date,created_at) VALUES($1,$2,55000,'2027-12-15',$3)",
  [ids.ar,ids.invoice,now]);
 for(const [id,actor] of [[ids.payable,owner],[ids.foreignPayable,outsider]]){
  await pool.query("INSERT INTO payables(id,supplier,source_reference,description,amount,due_date,created_at,actor_id,request_hash,correlation_id) VALUES($1,'CI supplier','CI-PO','CI overdue AP',90000,'2027-11-30',$2,$3,'ci','exceptions')",
   [id,now,actor]);
 }
 await pool.query("INSERT INTO payable_payments(id,payable_id,kind,amount,effective_date,reference,created_at,actor_id,request_hash,correlation_id) VALUES($1,$2,'payment',10000,'2027-12-12','CI unposted payment',$3,$4,'ci','exceptions')",
  [ids.payment,ids.payable,now,owner]);
 await pool.query("INSERT INTO receivable_settlements(id,receivable_id,kind,amount,effective_date,reference,created_at,actor_id,request_hash,correlation_id) VALUES($1,$2,'receipt',8000,'2027-12-12','CI unposted receipt',$3,$4,'ci','exceptions')",
  [ids.cash,ids.ar,now,owner]);
 await pool.query("INSERT INTO bank_statements(id,account_reference,source_reference,period_start,period_end,opening_balance,closing_balance,expected_count,status,created_at,actor_id,request_hash,correlation_id) VALUES($1,$2,$3,'2027-12-01','2027-12-31',0,10000,1,'imported',$4,$5,'ci','exceptions')",
  [ids.stmt,'CI-exc-'+randomUUID().slice(0,8),randomUUID(),now,owner]);
 await pool.query("INSERT INTO bank_statement_lines(id,statement_id,external_key,booked_date,description,amount) VALUES($1,$2,$3,'2027-12-28','CI pending line',10000)",
  [ids.line,ids.stmt,randomUUID()]);
});
after(async()=>{await closeDatabase();await pool.end();});
test('all-domain queue contains only confirmed owner documents with source module',async()=>{
 const response=await read(owner);
 assert.equal(response.status,200);
 const data=await json(response);
 for(const code of ['COMPLETED_WITHOUT_MEASUREMENT','MEASUREMENT_PENDING_APPROVAL',
  'EXECUTION_NOT_MEASURED','APPROVED_UNBILLED',
  'INVOICE_JOURNAL_UNVERIFIED','RECEIVABLE_OVERDUE','PAYABLE_OVERDUE','BANK_LINE_UNMATCHED',
  'PAYABLE_GL_UNVERIFIED','PAYMENT_GL_UNVERIFIED','RECEIPT_GL_UNVERIFIED'])
  assert.ok(data.items.some(v=>v.code===code),'missing '+code);
 assert.ok(data.items.some(v=>v.id===ids.completedCancelled&&v.code==='COMPLETED_WITHOUT_MEASUREMENT'),
  'cancelled measurement cannot satisfy completion');
 assert.ok(data.items.some(v=>v.id===ids.draftMeasure&&v.code==='MEASUREMENT_PENDING_APPROVAL'),
  'draft measurement must remain actionable');
 assert.ok(!data.items.some(v=>v.id===ids.completedPending&&v.code==='COMPLETED_WITHOUT_MEASUREMENT'),
  'draft measurement is a distinct pending-approval exception');
 assert.ok(data.items.some(v=>v.id===ids.unmeasuredExecution&&v.code==='EXECUTION_NOT_MEASURED'),
  'unmeasured work must remain visible even without billing');
 assert.equal(data.items.some(v=>v.id===ids.foreignOrder),false);
 assert.equal(data.items.some(v=>v.id===ids.foreignPayable),false);
 assert.ok(data.items.some(v=>v.id===ids.payable&&v.code==='PAYABLE_GL_UNVERIFIED'));
 assert.ok(data.items.some(v=>v.id===ids.payment&&v.code==='PAYMENT_GL_UNVERIFIED'));
 assert.ok(data.items.some(v=>v.id===ids.cash&&v.code==='RECEIPT_GL_UNVERIFIED'));
 assert.equal(data.summary.allOpen,data.summary.byCategory.reduce((s,v)=>s+v.total,0));
 assert.equal(data.pageInfo.hasMore,false);
 const foreign=await json(await read(outsider));
 assert.ok(foreign.items.some(v=>v.id===ids.foreignOrder));
 assert.ok(!foreign.items.some(v=>v.id===ids.completed||v.id===ids.payable||v.id===ids.cash||v.id===ids.payment));
 assert.ok(foreign.items.some(v=>v.id===ids.foreignPayable&&v.code==='PAYABLE_GL_UNVERIFIED'));
 const empty=await json(await read(anonymous));
 assert.equal(empty.summary.allOpen,0);
 assert.equal(empty.items.length,0);
});
test('filtering and validation are consistent without creating financial facts',async()=>{
 const treasuryCash=await json(await read(owner,'treasury'));
 assert.ok(treasuryCash.items.some(x=>x.id===ids.cash&&x.code==='RECEIPT_WITHOUT_BANK_MATCH'),
  'cash settlement without bank match must not be mistaken for bank-reconciled money');
 assert.ok(treasuryCash.items.some(x=>x.id===ids.payment&&x.code==='PAYMENT_WITHOUT_BANK_MATCH'),
  'supplier payment is not confirmed until bank statement match');
 const inventory=await json(await read(owner,'inventory'));
 assert.equal(inventory.summary.total,0,'baseline contains no materials with stock deficit');
 const capacity=await json(await read(owner,'capacity'));
 assert.equal(capacity.summary.total,0,'baseline has no maintenance bookings');
 const payable=await json(await read(owner,'payables'));
 assert.equal(payable.summary.total,1);
 assert.equal(payable.items[0].id,ids.payable);
 const treasury=await json(await read(owner,'treasury'));
 assert.equal(treasury.summary.total,3);
 assert.ok(treasury.items.some(x=>x.id===ids.line&&x.code==='BANK_LINE_UNMATCHED'),
  'bank statement exception remains available without relying on sort order');
 assert.equal((await read(owner,'invalid-domain')).status,400);
 const before=await pool.query("SELECT COUNT(*)::int AS n FROM finance_audit_events WHERE actor_id=$1",[owner]);
 const glQueue=await json(await read(owner,'accounting'));
 for(const sourceId of [ids.payable,ids.payment,ids.cash])
  assert.ok(glQueue.items.some(item=>item.id===sourceId),'unposted source absent from accounting worklist');
 await read(owner);
 const afterRead=await pool.query("SELECT COUNT(*)::int AS n FROM finance_audit_events WHERE actor_id=$1",[owner]);
 assert.equal(before.rows[0].n,afterRead.rows[0].n,'read-only cross-domain queue emitted business events');
});

test('severity and text search filter persisted exceptions without leaking owners',async()=>{
 const url=(query:string)=>'http://localhost/api/enterprise/exceptions?'+new URLSearchParams({page:'1',asOf:'2028-01-01',...Object.fromEntries(new URLSearchParams(query))});
 const get=(who:string,query:string)=>GET(setTestIdentity(new Request(url(query)),who));
 const critical=await get(owner,'severity=critical');
 assert.equal(critical.status,200,JSON.stringify(await critical.clone().json()));
 const first=await critical.json() as {items:Array<{severity:string;exceptionKey:string;category:string;code:string;id:string}>;summary:{allOpen:number}};
 assert.ok(first.items.every(row=>row.severity==='critical'));
 assert.ok(first.items.every(row=>row.exceptionKey===[row.category,row.code,row.id].join(':')));
 const warnings=await get(owner,'severity=warning');
 assert.equal(warnings.status,200);
 const onlyWarnings=await warnings.json() as {items:Array<{severity:string}>};
 assert.ok(onlyWarnings.items.every(row=>row.severity==='warning'));
 const search=await get(owner,'q=RECEIPT_GL_UNVERIFIED');
 assert.equal(search.status,200);
 const matches=await search.json() as {items:Array<{code:string}>};
 assert.ok(matches.items.length>0);
 assert.ok(matches.items.every(row=>row.code==='RECEIPT_GL_UNVERIFIED'));
 const alien=await get(outsider,'q=RECEIPT_GL_UNVERIFIED');
 const foreign=await alien.json() as {items:Array<{id:string}>};
 assert.ok(!foreign.items.some(row=>row.id===ids.cash));
 for(const params of ['severity=very-critical','q='+('x'.repeat(121))]){
  assert.equal((await get(owner,params)).status,400);
 }
});
