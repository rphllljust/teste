import test,{after} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {Pool} from 'pg';
import {closeDatabase} from '../../db/raw';
import {setTestIdentity} from '../../lib/api/test-identity.mjs';
import {GET,POST} from '../../app/api/finance/collections/[id]/followups/route';
import {POST as caseCommand} from '../../app/api/finance/collections/[id]/commands/route';
if(process.env.NODE_ENV!=='test'||!process.env.DATABASE_URL)throw Error('FINANCE_FOLLOWUP_TEST_REQUIRES_DISPOSABLE_PG');
if(!['localhost','127.0.0.1','::1'].includes(new URL(process.env.DATABASE_URL).hostname))
 throw Error('FINANCE_FOLLOWUP_NO_SHARED_DATABASE');
const pool=new Pool({connectionString:process.env.DATABASE_URL});
after(async()=>{await closeDatabase();await pool.end();});
const owner=randomUUID(),outsider=randomUUID(),order=randomUUID(),measurement=randomUUID(),invoice=randomUUID(),
 receivable=randomUUID(),caseId=randomUUID(),task=randomUUID();
function req(body:unknown,actor=owner){
 return setTestIdentity(new Request('http://localhost/api/finance/collections/'+caseId+'/followups',
  {method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)}),actor);
}
const invoke=(body:unknown,actor=owner)=>POST(req(body,actor),{params:Promise.resolve({id:caseId})});
const casePost=(body:unknown,actor=owner)=>caseCommand(setTestIdentity(new Request(
 'http://localhost/api/finance/collections/'+caseId+'/commands',
 {method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)}),actor),
 {params:Promise.resolve({id:caseId})});
test('real receivable collection follow-ups cannot be orphaned by case closure; changes are audited and isolated',async()=>{
 assert.equal((await pool.query("SELECT id FROM _cisne_schema_migrations WHERE id='0048_finance_collection_followups'")).rowCount,1);
 assert.equal((await pool.query("SELECT id FROM _cisne_schema_migrations WHERE id='0052_finance_collection_command_receipts'")).rowCount,1);
 const now=new Date().toISOString();
 await pool.query(`INSERT INTO service_orders(id,owner_id,title,client,category,description,created_at)
 VALUES($1,$2,'OS Cobrança CI','Cliente Teste','Serviços','Fatura sintética',$3)`,[order,owner,now]);
 await pool.query(`INSERT INTO measurements(id,order_id,description,amount,status,created_at)
 VALUES($1,$2,'Medição aprovada CI',200000,'approved',$3)`,[measurement,order,now]);
 await pool.query(`INSERT INTO invoices(id,measurement_id,order_id,amount,due_date,created_at)
 VALUES($1,$2,$3,200000,'2097-03-11',$4)`,[invoice,measurement,order,now]);
 await pool.query(`INSERT INTO receivables(id,invoice_id,amount,due_date,created_at)
 VALUES($1,$2,200000,'2097-03-11',$3)`,[receivable,invoice,now]);
 await pool.query(`INSERT INTO finance_collection_cases(id,actor_id,receivable_id,status,row_version,source_note,request_hash,correlation_id,created_at,updated_at)
 VALUES($1,$2,$3,'open',1,'Cliente CI possui recebível','hash','test',$4,$4)`,[caseId,owner,receivable,now]);
 const created={action:'create',key:randomUUID(),id:task,kind:'call',subject:'Confirmar pagamento previsto',dueOn:'2097-03-05'};
 const [first,again]=await Promise.all([invoke(created),invoke(created)]);
 assert.deepEqual([first.status,again.status],[201,201]);
 assert.equal((await pool.query('SELECT COUNT(*)::int n FROM finance_collection_followups WHERE id=$1',[task])).rows[0].n,1);
 assert.equal((await pool.query('SELECT COUNT(*)::int n FROM finance_collection_followup_events WHERE followup_id=$1',[task])).rows[0].n,1);
 assert.equal((await invoke(created,outsider)).status,409);
 assert.equal((await invoke({action:'cancel',key:randomUUID(),id:task,expectedVersion:1,note:'Tentativa externa'},outsider)).status,404);
 const deny=await casePost({action:'cancel',key:randomUUID(),expectedVersion:1,note:'Encerramento antes de resolver atividades'});
 assert.equal(deny.status,409,'case closure must be blocked by open tasks');
 assert.equal((await pool.query('SELECT status FROM finance_collection_cases WHERE id=$1',[caseId])).rows[0].status,'open');
 const completed={action:'complete',key:randomUUID(),id:task,expectedVersion:1,
  note:'Contato telefônico concluído, aguardando recebimento interno'};
 const close=await invoke(completed);
 assert.equal(close.status,200);
 assert.equal((await invoke(completed)).status,200,'same key never duplicates task effects');
 assert.equal((await invoke({action:'cancel',key:randomUUID(),id:task,expectedVersion:2,note:'Reverter histórico'},owner)).status,409);
 assert.equal((await pool.query('SELECT row_version,status,completed_note FROM finance_collection_followups WHERE id=$1',[task])).rows[0].status,'done');
 const own=await GET(setTestIdentity(new Request('http://localhost/api/finance/collections/'+caseId+'/followups'),owner),
 {params:Promise.resolve({id:caseId})});
 assert.equal(own.status,200);
 const list=(await own.json()) as {items:Array<{status:string;subject:string}>;pageInfo:{total:number}};
 assert.equal(list.pageInfo.total,1);assert.equal(list.items[0].status,'done');
 const foreign=await GET(setTestIdentity(new Request('http://localhost/api/finance/collections/'+caseId+'/followups'),outsider),
 {params:Promise.resolve({id:caseId})});
 assert.equal(foreign.status,404);
 const cancelCase={action:'cancel',key:randomUUID(),expectedVersion:1,note:'Encerramento administrativo do caso'};
 const finish=await casePost(cancelCase);
 assert.equal(finish.status,201,JSON.stringify(await finish.clone().json()));
 assert.equal((await pool.query('SELECT status FROM finance_collection_cases WHERE id=$1',[caseId])).rows[0].status,'cancelled');
 const stored=await pool.query('SELECT command_result FROM finance_collection_events WHERE id=$1',[cancelCase.key]);
 assert.equal(stored.rows[0].command_result.status,'cancelled');
 assert.equal(stored.rows[0].command_result.rowVersion,2);
 const reopened=await casePost({action:'reopen',key:randomUUID(),expectedVersion:2,note:'Saldo ainda pendente após cancelamento'});
 assert.equal(reopened.status,201);
 assert.equal((await pool.query('SELECT status,row_version FROM finance_collection_cases WHERE id=$1',[caseId])).rows[0].status,'open');
 const pastCancel=await casePost(cancelCase);
 assert.equal(pastCancel.status,200,'exact replay must remain idempotent after a newer command');
 const historical=(await pastCancel.json()) as {status:string;rowVersion:number;replayed:boolean};
 assert.equal(historical.status,'cancelled','replay keeps the original terminal state');
 assert.equal(historical.rowVersion,2,'replay keeps the original rowVersion');
 assert.equal(historical.replayed,true);
 assert.equal((await pool.query('SELECT status,row_version FROM finance_collection_cases WHERE id=$1',[caseId])).rows[0].row_version,3);
 const reclosed=await casePost({action:'cancel',key:randomUUID(),expectedVersion:3,note:'Novo encerramento administrativo'});
 assert.equal(reclosed.status,201);
 assert.equal((await invoke({...created,key:randomUUID(),id:randomUUID()})).status,409,'closed case rejects new task');
 const count=await pool.query('SELECT COUNT(*)::int n FROM finance_collection_followup_events WHERE followup_id=$1',[task]);
 assert.equal(count.rows[0].n,2);
 await assert.rejects(pool.query('DELETE FROM finance_collection_followup_events WHERE followup_id=$1',[task]),/CISNE_SERVICE_NEED_APPEND_ONLY/);
});
