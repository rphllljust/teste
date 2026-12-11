import test,{after} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {Pool} from 'pg';
import {closeDatabase} from '../../db/raw';
import {setTestIdentity} from '../../lib/api/test-identity.mjs';
import {GET as getCenter,POST as commandCenter} from '../../app/api/accounting/cost-centers/route';
import {POST as journal} from '../../app/api/accounting/journals/route';
import {POST as reverse} from '../../app/api/accounting/journals/[id]/reverse/route';
if(process.env.NODE_ENV!=='test'||!process.env.DATABASE_URL)throw Error('COST_CENTER_TEST_DISPOSABLE_POSTGRES_ONLY');
if(!['localhost','127.0.0.1','::1'].includes(new URL(process.env.DATABASE_URL).hostname))
 throw Error('COST_CENTER_SHARED_DATABASE_FORBIDDEN');
const pool=new Pool({connectionString:process.env.DATABASE_URL});
after(async()=>{await closeDatabase();await pool.end();});
const owner=randomUUID(),foreign=randomUUID(),cId=randomUUID(),a=randomUUID(),b=randomUUID();
const req=(uri:string,data:unknown,actor=owner)=>setTestIdentity(new Request('http://localhost'+uri,{
 method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(data)}),actor);
const call=(cmd:unknown,actor=owner)=>commandCenter(req('/api/accounting/cost-centers',cmd,actor));
const journalInput=(id:string,center:string)=>({
 id,effectiveDate:'2096-04-05',sourceReference:'CI-POST-CENTER',description:'Despesa operacional sintética',
 lines:[{id:randomUUID(),accountId:a,debit:'125000',credit:'0',costCenterId:center},
  {id:randomUUID(),accountId:b,debit:'0',credit:'125000'}],
});
test('approved cost center dimensions follow real balanced journal, reversal and tenant safeguards',async()=>{
 assert.equal((await pool.query("SELECT id FROM _cisne_schema_migrations WHERE id='0051_accounting_cost_centers'")).rowCount,1);
 const now=new Date().toISOString();
 await pool.query(`INSERT INTO chart_accounts(id,code,name,type,created_at,actor_id,request_hash)
  VALUES($1,$1,'Despesa Teste','expense',$3,$4,'ci'),
        ($2,$2,'Contra Teste','liability',$3,$4,'ci')`,[a,b,now,owner]);
 const created={action:'create',key:randomUUID(),id:cId,code:'OPS-01',name:'Centro Operacional'};
 const [r1,r2]=await Promise.all([call(created),call(created)]);
 assert.deepEqual([r1.status,r2.status],[201,201]);
 assert.equal((await call(created,foreign)).status,409);
 const other=await call({action:'revise',key:randomUUID(),id:cId,expectedVersion:1,name:'Invasão de Centro'},foreign);
 assert.equal(other.status,404);
 const journalId=randomUUID(),payload=journalInput(journalId,cId);
 const posted=await journal(req('/api/accounting/journals',payload));
 assert.equal(posted.status,201,JSON.stringify(await posted.clone().json()));
 assert.equal((await journal(req('/api/accounting/journals',payload))).status,200,'journal replay');
 const owned=await pool.query(`SELECT l.cost_center_id,l.debit,l.credit FROM journal_lines l WHERE l.entry_id=$1 ORDER BY l.debit DESC`,[journalId]);
 assert.equal(owned.rowCount,2);assert.equal(owned.rows[0].cost_center_id,cId);
 assert.equal(owned.rows[0].debit,125000);
 // An unposted journal can hold staged dimension lines, but must never
 // inflate the booked cost-center debit/credit totals or journal count.
 const draftId=randomUUID();
 await pool.query(`INSERT INTO journal_entries(id,effective_date,source_reference,description,status,
    expected_count,created_at,actor_id,request_hash,correlation_id)
    VALUES($1,'2096-04-05','CI-UNPOSTED-CENTER','Draft must not affect ledger','draft',1,$2,$3,'ci-draft',$4)`,
  [draftId,now,owner,randomUUID()]);
 await pool.query(`INSERT INTO journal_lines(id,entry_id,account_id,debit,credit,cost_center_id)
    VALUES($1,$2,$3,75000,0,$4)`,[randomUUID(),draftId,a,cId]);
 const page=await getCenter(setTestIdentity(new Request('http://localhost/api/accounting/cost-centers'),owner));
 assert.equal(page.status,200,JSON.stringify(await page.clone().json()));
 const output=(await page.json()) as {items:Array<{id:string;debitScaled:string;creditScaled:string;journalCount:number}>};
 assert.equal(output.items.find(x=>x.id===cId)?.debitScaled,'125000');
 assert.equal(output.items.find(x=>x.id===cId)?.journalCount,1);
 const outsider=(await (await getCenter(setTestIdentity(new Request('http://localhost/api/accounting/cost-centers'),foreign))).json()) as {items:unknown[]};
 assert.equal(outsider.items.length,0);
 const deactivated=await call({action:'deactivate',key:randomUUID(),id:cId,expectedVersion:1});
 assert.equal(deactivated.status,200);
 const blocked=await journal(req('/api/accounting/journals',journalInput(randomUUID(),cId)));
 assert.equal(blocked.status,409,'inactive cost center cannot authorize new postings');
 const restored=await call({action:'activate',key:randomUUID(),id:cId,expectedVersion:2});
 assert.equal(restored.status,200);
 const reversed=await reverse(req('/api/accounting/journals/'+journalId+'/reverse',{
 commandKey:randomUUID(),effectiveDate:'2096-04-06',sourceReference:'CI-COST-REVERSAL',
 description:'Reversão de lançamento sintético por centro de custo'}),{params:Promise.resolve({id:journalId})});
 assert.equal(reversed.status,201,JSON.stringify(await reversed.clone().json()));
 const reversedBody=(await reversed.json()) as {resource:{id:string}};
 const mirrored=await pool.query('SELECT debit,credit,cost_center_id FROM journal_lines WHERE entry_id=$1 ORDER BY credit DESC',[reversedBody.resource.id]);
 assert.equal(mirrored.rowCount,2);assert.equal(mirrored.rows[0].credit,125000);
 assert.equal(mirrored.rows[0].cost_center_id,cId);
 const afterReversal=await getCenter(setTestIdentity(new Request('http://localhost/api/accounting/cost-centers'),owner));
 assert.equal(afterReversal.status,200);
 const reversedTotals=(await afterReversal.json()) as {items:Array<{id:string;debitScaled:string;creditScaled:string;journalCount:number}>};
 const centerTotals=reversedTotals.items.find(x=>x.id===cId);
 assert.equal(centerTotals?.debitScaled,'125000','draft does not inflate booked debit');
 assert.equal(centerTotals?.creditScaled,'125000','reversal preserves cost-center dimension');
 assert.equal(centerTotals?.journalCount,2,'only original + reversal are posted');
 const before=(await pool.query('SELECT COUNT(*)::int n FROM accounting_cost_center_events WHERE cost_center_id=$1',[cId])).rows[0].n;
 assert.equal(before,3);
 await assert.rejects(pool.query('DELETE FROM accounting_cost_center_events WHERE cost_center_id=$1',[cId]),
 /CISNE_SERVICE_NEED_APPEND_ONLY/);
});
