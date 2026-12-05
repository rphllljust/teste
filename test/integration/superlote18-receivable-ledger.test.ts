import test,{after} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {Pool} from 'pg';
import {closeDatabase} from '../../db/raw';
import {setTestIdentity} from '../../lib/api/test-identity.mjs';
import {GET as receiptList,POST as record} from '../../app/api/receivables/[id]/settlements/route';
import {GET as planList,POST as planCommand} from '../../app/api/finance/receivables/installments/route';
if(process.env.NODE_ENV!=='test'||!process.env.DATABASE_URL)
 throw Error('SUPERLOTE18_RECEIVABLE_TEST_REQUIRES_DISPOSABLE_POSTGRES');
if(!['localhost','127.0.0.1','::1'].includes(new URL(process.env.DATABASE_URL).hostname))
 throw Error('SUPERLOTE18_NO_SHARED_RECEIVABLE_DATABASE');
const pool=new Pool({connectionString:process.env.DATABASE_URL});
after(async()=>{await pool.end();await closeDatabase();});
const owner=randomUUID(),outsider=randomUUID(),order=randomUUID(),measurement=randomUUID(),invoice=randomUUID(),
 receivable=randomUUID(),caseId=randomUUID(),now=new Date().toISOString();
const request=(path:string,data:unknown,who=owner)=>setTestIdentity(new Request('http://localhost'+path,{
 method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(data)}),who);
const get=(path:string,who=owner)=>setTestIdentity(new Request('http://localhost'+path),who);
const ctx={params:Promise.resolve({id:receivable})};
test('receivable: owner-scoped ledger, partial receipts, scheduled installments, exact reversal',async()=>{
 await pool.query(`INSERT INTO service_orders(id,owner_id,title,client,category,description,created_at)
 VALUES($1,$2,'OS baixa E18','Cliente CI','Serviços','Fatura testada no PostgreSQL',$3)`,[order,owner,now]);
 await pool.query(`INSERT INTO measurements(id,order_id,description,amount,status,created_at)
 VALUES($1,$2,'Medição E18 de receita',100000,'approved',$3)`,[measurement,order,now]);
 await pool.query(`INSERT INTO invoices(id,measurement_id,order_id,amount,due_date,created_at)
 VALUES($1,$2,$3,100000,'2097-04-02',$4)`,[invoice,measurement,order,now]);
 await pool.query(`INSERT INTO receivables(id,invoice_id,amount,due_date,created_at)
 VALUES($1,$2,100000,'2097-04-02',$3)`,[receivable,invoice,now]);
 await pool.query(`INSERT INTO finance_collection_cases(id,actor_id,receivable_id,status,row_version,source_note,
 request_hash,correlation_id,created_at,updated_at)
 VALUES($1,$2,$3,'open',1,'Prazo contratual monitorado','ci-e18','ci-e18',$4,$4)`,
 [caseId,owner,receivable,now]);
 assert.equal((await receiptList(get('http://localhost/api/receivables/'+receivable+'/settlements',outsider),ctx)).status,404);
 const key=randomUUID(),payload={command:'record_receipt',key,amount:'3,0000',effectiveDate:'2097-04-03',
  reference:'RECEBIMENTO-CI-E18'};
 const done=await record(request('/api/receivables/'+receivable+'/settlements',payload),ctx);
 assert.equal(done.status,201,JSON.stringify(await done.clone().json()));
 assert.equal((await record(request('/api/receivables/'+receivable+'/settlements',payload),ctx)).status,200);
 assert.equal((await record(request('/api/receivables/'+receivable+'/settlements',{...payload,key:randomUUID(),amount:'11,0000'}),ctx)).status,409);
 let ledger=await receiptList(get('/api/receivables/'+receivable+'/settlements'),ctx);
 assert.equal(ledger.status,200,JSON.stringify(await ledger.clone().json()));
 const data=await ledger.json() as {receivable:{outstandingScaled:string;orderId:string;invoiceId:string};
  items:Array<{id:string;amountScaled:string;kind:string;reversed:boolean}>};
 assert.equal(data.receivable.outstandingScaled,'70000');
 assert.equal(data.receivable.orderId,order);assert.equal(data.receivable.invoiceId,invoice);
 assert.equal(data.items.length,1);assert.equal(data.items[0].kind,'receipt');
 const planId=randomUUID(),plan={action:'create',id:planId,key:randomUUID(),
  receivableId:receivable,collectionCaseId:caseId,reference:'ACORDO-E18-CI',
  lines:[{id:randomUUID(),dueOn:'2097-04-15',amountScaled:'30000'},
   {id:randomUUID(),dueOn:'2097-05-15',amountScaled:'40000'}]};
 const planned=await planCommand(request('/api/finance/receivables/installments',plan));
 assert.equal(planned.status,201,JSON.stringify(await planned.clone().json()));
 const list=await planList(get('/api/finance/receivables/installments?receivableId='+receivable));
 assert.equal(list.status,200);
 const plans=await list.json() as {items:Array<{id:string;totalPlannedScaled:string;lines:unknown[]}>};
 assert.equal(plans.items[0].id,planId);assert.equal(plans.items[0].totalPlannedScaled,'70000');
 assert.equal(plans.items[0].lines.length,2);
 const invisible=await planList(get('/api/finance/receivables/installments?receivableId='+receivable,outsider));
 assert.equal(((await invisible.json()) as {items:unknown[]}).items.length,0);
 const cancelled=await planCommand(request('/api/finance/receivables/installments',{
  action:'cancel',key:randomUUID(),id:planId,expectedVersion:1}));
 assert.equal(cancelled.status,200,JSON.stringify(await cancelled.clone().json()));
 const reversal={command:'reverse_receipt',key:randomUUID(),reversesId:key,
  effectiveDate:'2097-04-04',reference:'ESTORNO-CI-E18'};
 const back=await record(request('/api/receivables/'+receivable+'/settlements',reversal),ctx);
 assert.equal(back.status,201,JSON.stringify(await back.clone().json()));
 ledger=await receiptList(get('/api/receivables/'+receivable+'/settlements'),ctx);
 const final=await ledger.json() as {receivable:{outstandingScaled:string};items:Array<{kind:string}>};
 assert.equal(final.receivable.outstandingScaled,'100000');
 assert.equal(final.items.length,2);
 assert.equal((await pool.query('SELECT COUNT(*)::int n FROM receivable_settlements WHERE receivable_id=$1',[receivable])).rows[0].n,2);
});
