import test,{after} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {Pool} from 'pg';
import {setTestIdentity} from '../../lib/api/test-identity.mjs';
import {closeDatabase} from '../../db/raw';
import {POST,GET} from '../../app/api/bank/reconciliation-batches/route';
import {GET as listStatements} from '../../app/api/bank/statements/route';
import {GET as listTreasury} from '../../app/api/treasury/route';
import {POST as singleBankCommand} from '../../app/api/bank/commands/route';
import {confirmedBankBatchReceipt} from '../../app/BankReconciliationBatchPanel';
if(process.env.NODE_ENV!=='test'||!process.env.DATABASE_URL)throw Error('Disposable PG required');
const u=new URL(process.env.DATABASE_URL);
if(!['127.0.0.1','localhost'].includes(u.hostname)||!['/cisne_ci','/cisne_test'].includes(u.pathname))
 throw Error('Refusing reconciliation mutation against shared PostgreSQL');
const pool=new Pool({connectionString:process.env.DATABASE_URL,max:2});
const owner=randomUUID(),foreign=randomUUID(),statement=randomUUID(),oldStatement=randomUUID(),oldLine=randomUUID();
const line=[randomUUID(),randomUUID()],payable=[randomUUID(),randomUUID()],payment=[randomUUID(),randomUUID()];
const batch=randomUUID();
const req=(actor:string,body:object)=>setTestIdentity(new Request('http://localhost/api/bank/reconciliation-batches',
 {method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)}),actor);
const items=line.map((lineId,i)=>({lineId,targetType:'payment',targetId:payment[i]}));
after(async()=>{try{
 await pool.query("DELETE FROM business_commands WHERE id=$1",[batch]);
 await pool.query("DELETE FROM finance_audit_events WHERE entity_type='bank_reconciliation_batch' AND entity_id=$1",[batch]);
 await pool.query('DELETE FROM bank_reconciliation_events WHERE line_id=ANY($1::text[])',[line]);
 await pool.query('DELETE FROM bank_statement_lines WHERE statement_id=ANY($1::text[])',[[statement,oldStatement]]);
 await pool.query('DELETE FROM bank_statements WHERE id=ANY($1::text[])',[[statement,oldStatement]]);
 await pool.query('DELETE FROM payable_payments WHERE id=ANY($1::text[])',[payment]);
 await pool.query('DELETE FROM payables WHERE id=ANY($1::text[])',[payable]);
}finally{await closeDatabase();await pool.end();}});
test('batch preview is read-only; invalid line aborts all; valid commit is atomic and replayable',async()=>{
 const now=new Date().toISOString();
 for(let i=0;i<2;i++){
  await pool.query('INSERT INTO payables(id,supplier,source_reference,description,amount,due_date,created_at,actor_id,request_hash,correlation_id) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)',
   [payable[i],'Fornecedor CI',randomUUID(),'CI reconciliation',i===0?10000:20000,'2027-06-21',now,owner,'ci',randomUUID()]);
  await pool.query("INSERT INTO payable_payments(id,payable_id,kind,amount,effective_date,reference,created_at,actor_id,request_hash,correlation_id) VALUES($1,$2,'payment',$3,$4,$5,$6,$7,$8,$9)",
   [payment[i],payable[i],i===0?10000:20000,'2027-06-21','CI',now,owner,'ci',randomUUID()]);
 }
 await pool.query("INSERT INTO bank_statements(id,account_reference,source_reference,period_start,period_end,opening_balance,closing_balance,expected_count,status,created_at,actor_id,request_hash,correlation_id) VALUES($1,'CI-bank',$2,'2027-06-01','2027-06-30',0,-30000,2,'imported',$3,$4,'ci',$5)",
 [statement,randomUUID(),now,owner,randomUUID()]);
 for(let i=0;i<2;i++)await pool.query('INSERT INTO bank_statement_lines(id,statement_id,external_key,booked_date,description,amount) VALUES($1,$2,$3,$4,$5,$6)',
  [line[i],statement,randomUUID(),'2027-06-21','CI outgoing',i===0?-10000:-20000]);
 // Historical statements with pending lines must remain visible in the treasury account backlog.
 await pool.query("INSERT INTO bank_statements(id,account_reference,source_reference,period_start,period_end,opening_balance,closing_balance,expected_count,status,created_at,actor_id,request_hash,correlation_id) VALUES($1,'CI-bank',$2,'2027-05-01','2027-05-31',0,-5000,1,'imported',$3,$4,'ci',$5)",
   [oldStatement,randomUUID(),now,owner,randomUUID()]);
 await pool.query("INSERT INTO bank_statement_lines(id,statement_id,external_key,booked_date,description,amount) VALUES($1,$2,$3,'2027-05-21','Unmatched historical CI',-5000)",
   [oldLine,oldStatement,randomUUID()]);
 const payload={key:batch,statementId:statement,items};
 const selected=items.map((item,i)=>({...item,targetType:'payment' as const,amountScaled:String(-(i+1)*10000)}));
 const previewResponse=await POST(req(owner,{...payload,mode:'preview'}));
 assert.equal(previewResponse.status,200);
 const preview=await previewResponse.json();
 assert.equal(confirmedBankBatchReceipt(preview,'preview',statement,batch,2,selected),true,
  'UI must accept only the exact persisted pairs returned by a real PostgreSQL-backed preflight');
 assert.equal((await pool.query('SELECT id FROM bank_reconciliation_events WHERE line_id=ANY($1::text[])',[line])).rowCount,0,
  'preview must perform no bank match writes');
 for(const wrong of [
  {...payload,items:[items[0],items[0]]},
  {...payload,items:[items[0],{...items[1],targetId:payment[0]}]},
 ])assert.equal((await POST(req(owner,{...wrong,mode:'commit'}))).status,409,
  'duplicate source or target must abort the entire bank transaction');
 assert.equal((await POST(req(foreign,{...payload,mode:'commit'}))).status,404);
 assert.equal((await POST(req(owner,{...payload,items:[items[0],{...items[1],targetId:randomUUID()}],mode:'commit'}))).status,404);
 assert.equal((await pool.query('SELECT id FROM bank_reconciliation_events WHERE line_id=ANY($1::text[])',[line])).rowCount,0);
 // Two overlapping real handler requests must serialize against one owner-scoped PostgreSQL transaction.
 const commits=await Promise.all([POST(req(owner,{...payload,mode:'commit'})),POST(req(owner,{...payload,mode:'commit'}))]);
 assert.deepEqual(commits.map(r=>r.status).sort((x,y)=>x-y),[200,201],
  'one committed batch and one authoritative replay, not two independent batches');
 for(const confirmed of commits){
  const body=await confirmed.json();
  assert.equal(confirmedBankBatchReceipt(body,'commit',statement,batch,2,selected),true,
   'frontend accepts the exact bank batch proof persisted by the server, not generic HTTP 2xx');
 }
 const persisted=await pool.query("SELECT line_id,payment_id,actor_id,kind FROM bank_reconciliation_events WHERE line_id=ANY($1::text[]) AND kind='match'",[line]);
 assert.equal(persisted.rowCount,2);
 assert.deepEqual(persisted.rows.map(row=>[row.line_id,row.payment_id,row.actor_id,row.kind]).sort(),
  items.map(item=>[item.lineId,item.targetId,owner,'match']).sort(),
  'each bank line must be linked once to its submitted payable payment under its owner');
 const receipt=await pool.query("SELECT actor_id,entity_id,result FROM business_commands WHERE id=$1 AND entity_type='bankReconciliationBatch'",[batch]);
 assert.equal(receipt.rowCount,1);
 assert.equal(receipt.rows[0].actor_id,owner);
 assert.equal(receipt.rows[0].entity_id,statement);
 const saved=typeof receipt.rows[0].result==='string'?JSON.parse(receipt.rows[0].result):receipt.rows[0].result;
 assert.equal(confirmedBankBatchReceipt(saved,'commit',statement,batch,2,selected),true);
 assert.equal((await pool.query("SELECT COUNT(*)::int AS n FROM finance_audit_events WHERE entity_type='bank_reconciliation_batch' AND entity_id=$1",[batch])).rows[0].n,1);
 assert.equal((await POST(req(owner,{...payload,mode:'commit',items:[items[1],items[0]]}))).status,409,
  'same idempotency key with changed payload must never be accepted');
 assert.equal((await POST(req(owner,{...payload,key:randomUUID(),mode:'commit'}))).status,409,
  'a different key cannot duplicate already reconciled bank facts');
 assert.equal((await pool.query("SELECT COUNT(*)::int AS n FROM bank_reconciliation_events WHERE line_id=ANY($1::text[]) AND kind='match'",[line])).rows[0].n,2);
 const list=(path:string,actor:string)=>setTestIdentity(new Request('http://localhost'+path),actor);
 const beforeUnmatch=await (await listStatements(list('/api/bank/statements?accountReference=CI-bank',owner))).json() as {items:Array<{id:string;unmatchedCount:string|number}>};
 assert.equal(typeof beforeUnmatch.items.find(x=>x.id===statement)?.unmatchedCount,'number');
 assert.equal(Number(beforeUnmatch.items.find(x=>x.id===statement)?.unmatchedCount),0,'fully matched bank statement has no pending lines');
 const treasuryBefore=await (await listTreasury(list('/api/treasury',owner))).json() as {items:Array<{statementId:string;unmatchedCount:string|number}>};
 assert.equal(typeof treasuryBefore.items.find(x=>x.statementId===statement)?.unmatchedCount,'number',
  'pendências devem ser números JSON para métricas de controladoria');
 assert.equal(Number(treasuryBefore.items.find(x=>x.statementId===statement)?.unmatchedCount),1,
  'treasury backlog includes an unresolved older bank statement, even after the latest statement is fully matched');
 const event=(await pool.query("SELECT id FROM bank_reconciliation_events WHERE line_id=$1 AND kind='match'",[line[0]])).rows[0].id as string;
 const unmatchKey=randomUUID();
 const unmatch={key:unmatchKey,statementId:statement,lineId:line[0],command:'unmatch',version:1,matchId:event};
 const unmatched=await singleBankCommand(req(owner,unmatch));
 assert.equal(unmatched.status,201,JSON.stringify(await unmatched.clone().json()));
 assert.equal((await singleBankCommand(req(owner,{...unmatch,key:randomUUID()}))).status,404,
  'a previously reversed match cannot be reversed a second time');
 const afterUnmatch=await (await listStatements(list('/api/bank/statements?accountReference=CI-bank',owner))).json() as {items:Array<{id:string;unmatchedCount:string|number}>};
 assert.equal(Number(afterUnmatch.items.find(x=>x.id===statement)?.unmatchedCount),1);
 const treasuryAfter=await (await listTreasury(list('/api/treasury',owner))).json() as {items:Array<{statementId:string;unmatchedCount:string|number}>};
 assert.equal(Number(treasuryAfter.items.find(x=>x.statementId===statement)?.unmatchedCount),2,
  'after reversal treasury must count both older unmatched and the newly released current line');

 const history=await GET(setTestIdentity(new Request('http://localhost/api/bank/reconciliation-batches?statementId='+statement),owner));
 assert.equal(history.status,200);
 assert.equal(((await history.json()) as {items:unknown[]}).items.length,1);
});
