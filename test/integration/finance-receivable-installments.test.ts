import test,{after} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {Pool} from 'pg';
import {closeDatabase} from '../../db/raw';
import {setTestIdentity} from '../../lib/api/test-identity.mjs';
import {GET,POST} from '../../app/api/finance/receivables/installments/route';
import {POST as registerCollection} from '../../app/api/finance/collections/route';
import {POST as settle} from '../../app/api/finance/receivables/settlements/route';
if(process.env.NODE_ENV!=='test'||!process.env.DATABASE_URL)
 throw Error('A/R_INSTALLMENTS_REQUIRES_ISOLATED_POSTGRES');
if(!['localhost','127.0.0.1','::1'].includes(new URL(process.env.DATABASE_URL).hostname))
 throw Error('A/R_INSTALLMENTS_SHARED_DB_FORBIDDEN');
const pool=new Pool({connectionString:process.env.DATABASE_URL});
after(async()=>{await closeDatabase();await pool.end();});
const actor=randomUUID(),foreign=randomUUID(),os=randomUUID(),measurement=randomUUID(),
 invoice=randomUUID(),receivable=randomUUID(),collection=randomUUID(),plan=randomUUID();
const req=(path:string,body:unknown,who=actor)=>setTestIdentity(new Request('http://localhost'+path,{
 method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)}),who);
const send=(p:unknown,who=actor)=>POST(req('/api/finance/receivables/installments',p,who));
test('A/R installment plan tracks actual balance with immutable forecast, optional collection-case link and idempotent revisions',async()=>{
 assert.equal((await pool.query("SELECT id FROM _cisne_schema_migrations WHERE id='0049_receivable_installment_plans'")).rowCount,1);
 const now=new Date().toISOString();
 await pool.query(`INSERT INTO service_orders(id,owner_id,title,client,category,description,status,created_at)
 VALUES($1,$2,'Serviço financeiro CI','Cliente financeiro','Serviços','Recebimento fracionado','completed',$3)`,[os,actor,now]);
 await pool.query(`INSERT INTO measurements(id,order_id,description,amount,status,created_at)
 VALUES($1,$2,'Medição CI',100000,'approved',$3)`,[measurement,os,now]);
 await pool.query(`INSERT INTO invoices(id,measurement_id,order_id,amount,due_date,created_at)
 VALUES($1,$2,$3,100000,'2027-01-01',$4)`,[invoice,measurement,os,now]);
 await pool.query(`INSERT INTO receivables(id,invoice_id,amount,due_date,created_at)
 VALUES($1,$2,100000,'2027-01-01',$3)`,[receivable,invoice,now]);
 const createdCase=await registerCollection(req('/api/finance/collections',{
  id:collection,receivableId:receivable,note:'Acompanhar parcela futura CI'}));
 assert.equal(createdCase.status,201,JSON.stringify(await createdCase.clone().json()));
 const data={action:'create',id:plan,key:randomUUID(),receivableId:receivable,collectionCaseId:collection,
 reference:'Parcelas CI - Receita de serviço',lines:[
 {id:randomUUID(),dueOn:'2027-02-01',amountScaled:'40000'},
 {id:randomUUID(),dueOn:'2027-03-01',amountScaled:'60000'}]};
 const [a,b]=await Promise.all([send(data),send(data)]);
 assert.deepEqual([a.status,b.status],[201,201]);
 const persisted=await pool.query('SELECT status,total_scaled,row_version,collection_case_id FROM finance_receivable_plans WHERE id=$1',[plan]);
 assert.deepEqual(persisted.rows.map(x=>({...x,total_scaled:Number(x.total_scaled)})),
  [{status:'active',total_scaled:100000,row_version:1,collection_case_id:collection}]);
 assert.equal((await pool.query('SELECT COUNT(*)::int n FROM finance_receivable_plan_lines WHERE plan_id=$1',[plan])).rows[0].n,2);
 assert.equal((await send({...data,key:randomUUID(),id:randomUUID()})).status,409,'cannot promise same A/R twice');
 const denied=await send({...data,key:randomUUID(),id:randomUUID()},foreign);
 assert.equal(denied.status,404,'cross-tenant create does not disclose title');
 assert.equal((await send({action:'cancel',id:plan,key:randomUUID(),expectedVersion:1},foreign)).status,404);
 const payment=await settle(req('/api/finance/receivables/settlements',{
  commandKey:randomUUID(),receivableId:receivable,amount:'20000',
  effectiveDate:'2027-01-20',reference:'Recebimento parcial CI'}));
 assert.equal(payment.status,201,JSON.stringify(await payment.clone().json()));
 const list=await GET(setTestIdentity(new Request('http://localhost/api/finance/receivables/installments?status=active'),actor));
 assert.equal(list.status,200,JSON.stringify(await list.clone().json()));
 const json=(await list.json()) as {items:Array<{outstandingScaled:string;planExceedsCurrentOutstanding:boolean;lines:Array<{amountScaled:string}>}>};
 assert.equal(json.items[0].outstandingScaled,'80000');
 assert.equal(json.items[0].planExceedsCurrentOutstanding,true,'never claim stale installments are settled');
 assert.deepEqual(json.items[0].lines.map(x=>x.amountScaled),['40000','60000']);
 const cancel={action:'cancel',id:plan,key:randomUUID(),expectedVersion:1};
 assert.equal((await send(cancel)).status,200);
 assert.equal((await send(cancel)).status,200);
 const fresh=await send({...data,id:randomUUID(),key:randomUUID(),lines:[{id:randomUUID(),dueOn:'2027-04-01',amountScaled:'80000'}]});
 assert.equal(fresh.status,201,JSON.stringify(await fresh.clone().json()));
 const forOther=await GET(setTestIdentity(new Request('http://localhost/api/finance/receivables/installments'),foreign));
 assert.equal(forOther.status,200);
 assert.equal(((await forOther.json()) as {items:unknown[]}).items.length,0);
 const receipts=await pool.query('SELECT action FROM finance_receivable_plan_events WHERE plan_id=$1 ORDER BY created_at,id',[plan]);
 assert.equal(receipts.rowCount,2);
 assert.equal((await pool.query('SELECT status,row_version FROM finance_receivable_plans WHERE id=$1',[plan])).rows[0].row_version,2);
 assert.equal((await pool.query('SELECT COUNT(*)::int n FROM finance_audit_events WHERE actor_id=$1',[foreign])).rows[0].n,0);
 await assert.rejects(pool.query('DELETE FROM finance_receivable_plan_lines WHERE plan_id=$1',[plan]),/CISNE_SERVICE_NEED_APPEND_ONLY/);
 await assert.rejects(pool.query('DELETE FROM finance_receivable_plan_events WHERE plan_id=$1',[plan]),/CISNE_SERVICE_NEED_APPEND_ONLY/);
});
