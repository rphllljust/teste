import test,{after} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {Pool} from 'pg';
import {closeDatabase} from '../../db/raw';
import {setTestIdentity} from '../../lib/api/test-identity.mjs';
import {GET,POST} from '../../app/api/finance/periods/evidence/route';

if(process.env.NODE_ENV!=='test'||!process.env.DATABASE_URL)
 throw Error('The period evidence test requires synthetic PostgreSQL in NODE_ENV=test.');
const url=new URL(process.env.DATABASE_URL);
if(!['localhost','127.0.0.1'].includes(url.hostname)||
 !['/cisne_test','/cisne_ci'].includes(url.pathname)||
 !['cisne_test','cisne_ci'].includes(url.username))
 throw Error('NO_GO_NON_DISPOSABLE_PERIOD_EVIDENCE_DATABASE');
const pool=new Pool({connectionString:process.env.DATABASE_URL,max:2});
after(async()=>{await closeDatabase();await pool.end();});
const owner=randomUUID(),outsider=randomUUID();
const start='2028-01-01',end='2028-01-31';
function makeRequest(who:string,body?:object,periodStart=start,periodEnd=end){
 const suffix=body?'':'?'+new URLSearchParams({periodStart,periodEnd});
 return setTestIdentity(new Request('http://localhost/api/finance/periods/evidence'+suffix,{
  method:body?'POST':'GET',headers:{'content-type':'application/json'},
  body:body?JSON.stringify(body):undefined,
 }),who);
}
type Content={hash:string;advisoryOnly:boolean;snapshot:{
 periodStart:string;periodEnd:string;control:{status:string;blockers:Array<{code:string;count:number}>;
 externalBankVerified:boolean;productionGo:boolean};closedInLedger:boolean};
 history:Array<{id:string;eventStatus:string;reason:string}>;error?:string};

test('period evidence: current owner, empty test period and explicit NO GO',async()=>{
 assert.equal((await GET(makeRequest(owner,undefined,'2028-01-32',end))).status,400);
 const res=await GET(makeRequest(owner));
 assert.equal(res.status,200,JSON.stringify(await res.clone().json()));
 const body=await res.json() as Content;
 assert.equal(body.snapshot.periodStart,start);
 assert.equal(body.snapshot.periodEnd,end);
 assert.equal(body.snapshot.control.status,'INTERNAL_CHECKS_CLEAR');
 assert.equal(body.snapshot.control.externalBankVerified,false);
 assert.equal(body.snapshot.control.productionGo,false);
 assert.equal(body.snapshot.closedInLedger,false);
 assert.match(body.hash,/^[0-9a-f]{64}$/);
 const foreign=(await (await GET(makeRequest(outsider))).json() as Content);
 assert.notEqual(foreign.hash,body.hash,'fingerprint is scoped by owner');
});

test('period evidence: fresh-snapshot CAS, replay, immutable event and isolation',async()=>{
 const first=(await (await GET(makeRequest(owner))).json() as Content);
 const cmd={commandKey:randomUUID(),periodStart:start,periodEnd:end,
  expectedSnapshotHash:first.hash,reason:'Análise fictícia: nenhum comprovante bancário real foi autorizado'};
 const saved=await POST(makeRequest(owner,cmd));
 assert.equal(saved.status,201,JSON.stringify(await saved.clone().json()));
 const d=await saved.json() as {result:{id:string;eventStatus:string;replayed:boolean;productionGo:boolean}};
 assert.equal(d.result.eventStatus,'INTERNAL_CHECKS_CLEAR');
 assert.equal(d.result.productionGo,false);
 const replay=await POST(makeRequest(owner,cmd));
 assert.equal(replay.status,200);
 assert.equal((await replay.json() as typeof d).result.replayed,true);
 const conflict=await POST(makeRequest(owner,{...cmd,reason:'Outra justificativa com mesma chave'}));
 assert.equal(conflict.status,409);
 const stale=await POST(makeRequest(owner,{...cmd,commandKey:randomUUID(),
  expectedSnapshotHash:'0'.repeat(64)}));
 assert.equal(stale.status,409);
 assert.equal((await stale.json() as {code:string}).code,'EVIDENCE_STALE');
 const mine=(await (await GET(makeRequest(owner))).json() as Content);
 assert.equal(mine.history.length,1);
 assert.equal(mine.history[0].id,d.result.id);
 assert.equal(mine.history[0].eventStatus,'INTERNAL_CHECKS_CLEAR');
 const theirs=(await (await GET(makeRequest(outsider))).json() as Content);
 assert.equal(theirs.history.length,0);
 const close=await pool.query('SELECT count(*)::int n FROM finance_period_closes WHERE actor_id=$1',[owner]);
 assert.equal(close.rows[0].n,0,'snapshots never create accounting period closes');
 await assert.rejects(()=>pool.query('DELETE FROM erp_period_close_evidence WHERE id=$1',[d.result.id]),
  /CISNE_ERP_READINESS_APPEND_ONLY/);
});
