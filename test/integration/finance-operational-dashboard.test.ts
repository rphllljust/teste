import test,{after} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {Pool} from 'pg';
import {closeDatabase} from '../../db/raw';
import {setTestIdentity} from '../../lib/api/test-identity.mjs';
import {GET as readFinance} from '../../app/api/finance/workspace/route';

// Never write synthetic receivables, journals or closing records in a live database.
if(process.env.NODE_ENV!=='test'||!process.env.DATABASE_URL)
 throw Error('NO_GO: isolated PostgreSQL is required for financial dashboard integration');
const target=new URL(process.env.DATABASE_URL);
if(!['localhost','127.0.0.1'].includes(target.hostname)||
 !['/cisne_test','/cisne_ci'].includes(target.pathname))
 throw Error('NO_GO: refusing all non-disposable databases');
const pool=new Pool({connectionString:process.env.DATABASE_URL,max:3});
after(async()=>{await closeDatabase();await pool.end();});
const owner=randomUUID(),outsider=randomUUID(),order=randomUUID(),foreignOrder=randomUUID();
const measurement=randomUUID(),foreignMeasurement=randomUUID();
const invoice=randomUUID(),foreignInvoice=randomUUID(),ar=randomUUID(),foreignAr=randomUUID();
const journal=randomUUID(),reverseJournal=randomUUID(),asset=randomUUID(),revenue=randomUUID();
const read=(actor:string)=>setTestIdentity(new Request(
 'http://localhost/api/finance/workspace?asOf=2026-12-10'),actor);
type Metric={metricId:string;value:string;count:number;status:string;authority:string};
async function metrics(actor:string){
 const response=await readFinance(read(actor));
 assert.equal(response.status,200,JSON.stringify(await response.clone().json()));
 const body=await response.json() as {metrics:Metric[]};
 return new Map(body.metrics.map(metric=>[metric.metricId,metric]));
}
function verifies(snapshot:Map<string,Metric>,id:string,count:number,value:string){
 const m=snapshot.get(id);
 assert.ok(m,'missing '+id);
 assert.equal(m.count,count,id+' document count');
 assert.equal(m.value,value,id+' scaled amount');
 assert.equal(m.status,'available');
}
test('financial cycle reads real invoice, cash, GL and close events without tenant leakage',async()=>{
 const now='2026-12-10T12:00:00Z';
 for(const [who,os,measure,inv,receivable,amount] of [
  [owner,order,measurement,invoice,ar,100000],
  [outsider,foreignOrder,foreignMeasurement,foreignInvoice,foreignAr,90000],
 ] as const){
  await pool.query(
   "INSERT INTO service_orders(id,owner_id,title,client,category,description,status,created_at) VALUES($1,$2,'CI dashboard','Fictitious customer','Service','CI only','completed',$3)",
   [os,who,now]);
  await pool.query(
   "INSERT INTO measurements(id,order_id,description,amount,status,created_at) VALUES($1,$2,'CI dashboard',$3,'billed',$4)",
   [measure,os,amount,now]);
  await pool.query(
   "INSERT INTO invoices(id,measurement_id,order_id,amount,due_date,created_at) VALUES($1,$2,$3,$4,'2026-12-20',$5)",
   [inv,measure,os,amount,now]);
  await pool.query(
   "INSERT INTO receivables(id,invoice_id,amount,due_date,created_at) VALUES($1,$2,$3,'2026-12-20',$4)",
   [receivable,inv,amount,now]);
 }
 let a=await metrics(owner),b=await metrics(outsider);
 verifies(a,'billing.invoiced',1,'100000');
 verifies(a,'receivables.outstanding',1,'100000');
 verifies(a,'receivables.settled',0,'0');
 verifies(a,'accounting.invoices.posted',0,'0');
 verifies(a,'finance.period.closed',0,'0');
 verifies(b,'billing.invoiced',1,'90000');
 verifies(b,'accounting.invoices.posted',0,'0');
 const receipt=randomUUID();
 await pool.query(
  "INSERT INTO receivable_settlements(id,receivable_id,kind,amount,effective_date,reference,created_at,actor_id,request_hash,correlation_id) VALUES($1,$2,'receipt',25000,'2026-12-10','CI receipt',$3,$4,'ci','ci')",
  [receipt,ar,now,owner]);
 a=await metrics(owner);
 verifies(a,'billing.invoiced',1,'100000');
 verifies(a,'receivables.settled',1,'25000');
 verifies(a,'receivables.outstanding',1,'75000');
 verifies(a,'accounting.invoices.posted',0,'0');
 await pool.query(
  "INSERT INTO chart_accounts(id,code,name,type,created_at,actor_id,request_hash) VALUES($1,$1,'CI AR','asset',$3,$4,'ci'),($2,$2,'CI sales','revenue',$3,$4,'ci')",
  [asset,revenue,now,owner]);
 await pool.query(
  "INSERT INTO journal_entries(id,effective_date,source_reference,description,status,expected_count,created_at,actor_id,request_hash,correlation_id) VALUES($1,'2026-12-10','CI invoice','Verified CI','posted',2,$2,$3,'ci','ci')",
  [journal,now,owner]);
 await pool.query(
  "INSERT INTO journal_lines(id,entry_id,account_id,debit,credit) VALUES($1,$2,$3,100000,0),($4,$2,$5,0,100000)",
  [randomUUID(),journal,asset,randomUUID(),revenue]);
 await pool.query(
  "INSERT INTO accounting_invoice_links(id,actor_id,invoice_id,journal_id,amount,request_hash,correlation_id,created_at) VALUES($1,$2,$3,$4,100000,'ci','ci',$5)",
  [randomUUID(),owner,invoice,journal,now]);
 a=await metrics(owner);
 verifies(a,'accounting.invoices.posted',1,'100000');
 verifies(a,'billing.invoiced',1,'100000');
 b=await metrics(outsider);verifies(b,'accounting.invoices.posted',0,'0');
 await pool.query(
  "INSERT INTO journal_entries(id,effective_date,source_reference,description,status,expected_count,created_at,actor_id,request_hash,correlation_id,reversal_of) VALUES($1,'2026-12-10','CI reversal','CI','posted',2,$2,$3,'ci','ci',$4)",
  [reverseJournal,now,owner,journal]);
 a=await metrics(owner);
 verifies(a,'accounting.invoices.posted',0,'0');
 await pool.query(
  "INSERT INTO receivable_settlements(id,receivable_id,kind,amount,effective_date,reference,reverses_id,created_at,actor_id,request_hash,correlation_id) VALUES($1,$2,'reversal',25000,'2026-12-10','CI reversal',$3,$4,$5,'ci','ci')",
  [randomUUID(),ar,receipt,now,owner]);
 a=await metrics(owner);
 verifies(a,'receivables.settled',0,'0');
 verifies(a,'receivables.outstanding',1,'100000');
 await pool.query(
  "INSERT INTO finance_period_closes(id,period_start,period_end,status,actor_id,request_hash,correlation_id,closed_at) VALUES($1,'2026-12-01','2026-12-31','closed',$2,'ci','ci',$3)",
  [randomUUID(),owner,now]);
 a=await metrics(owner);b=await metrics(outsider);
 verifies(a,'finance.period.closed',1,'1');
 verifies(b,'finance.period.closed',0,'0');
});
