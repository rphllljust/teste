import test,{after} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {Pool} from 'pg';
import {closeDatabase} from '../../db/raw';
import {setTestIdentity} from '../../lib/api/test-identity.mjs';
import {POST as postJournal} from '../../app/api/accounting/journals/route';
import {GET as readLedger} from '../../app/api/accounting/ledger/route';

if(process.env.NODE_ENV!=='test'||!process.env.DATABASE_URL)
 throw Error('Exact-money integration requires disposable PostgreSQL');
const uri=new URL(process.env.DATABASE_URL);
if(!['127.0.0.1','localhost'].includes(uri.hostname)||!['/cisne_test','/cisne_ci'].includes(uri.pathname))
 throw Error('NO-GO: refusing monetary writes outside disposable PostgreSQL');
const pool=new Pool({connectionString:process.env.DATABASE_URL,max:4});
const actor=randomUUID(),debitAccount=randomUUID(),creditAccount=randomUUID();
const inserted:string[]=[];
after(async()=>{
 try{
  await pool.query('DELETE FROM business_commands WHERE actor_id=$1 AND entity_type=$2',[actor,'accountingJournal']);
  await pool.query('DELETE FROM journal_lines WHERE entry_id = ANY($1::text[])',[inserted]);
  await pool.query('DELETE FROM journal_entries WHERE actor_id=$1',[actor]);
  await pool.query('DELETE FROM chart_accounts WHERE actor_id=$1',[actor]);
 }finally{await closeDatabase();await pool.end();}
});
function req(payload:unknown){
 return setTestIdentity(new Request('http://localhost/api/accounting/journals',{
  method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(payload),
 }),actor);
}
function wireScaled(reais:string):string{
 const [whole,fraction='']=reais.split('.');
 return (BigInt(whole)*10000n+BigInt(fraction.padEnd(4,'0'))).toString();
}

test('high-value postings persist exact four-decimal amounts and reconcile in ledger',async()=>{
 const createdAt=new Date().toISOString();
 await pool.query(`INSERT INTO chart_accounts
  (id,code,name,type,active,created_at,actor_id,request_hash)
  VALUES($1,$2,'Bank account','asset',1,$3,$4,$5),
        ($6,$7,'Revenue account','revenue',1,$3,$4,$5)`,
  [debitAccount,'C25-D-'+actor.slice(0,8),createdAt,actor,'test-only',
   creditAccount,'C25-C-'+actor.slice(0,8)]);
 const values=['214748.36','214748.37','300000.00','1000000.00','10000000.00','100000000.00','100000000.1234'];
 let total=0n;
 for(const [idx,reais] of values.entries()){
  const id=randomUUID(),scaled=wireScaled(reais);
  const payload={id,effectiveDate:'2030-04-15',sourceReference:'CORE25-'+idx,
   description:'Teste de precisão monetária em PostgreSQL descartável',
   lines:[
    {id:randomUUID(),accountId:debitAccount,debit:scaled,credit:'0'},
    {id:randomUUID(),accountId:creditAccount,debit:'0',credit:scaled},
   ]};
  const created=await postJournal(req(payload));
  assert.equal(created.status,201,reais+': '+JSON.stringify(await created.clone().json()));
  inserted.push(id);total+=BigInt(scaled);
  const dbRows=await pool.query('SELECT debit::text AS debit,credit::text AS credit FROM journal_lines WHERE entry_id=$1 ORDER BY debit DESC',[id]);
  assert.equal(dbRows.rows.length,2);
  assert.equal(dbRows.rows[0].debit,scaled);
  assert.equal(dbRows.rows[0].credit,'0');
  assert.equal(dbRows.rows[1].credit,scaled);
  const replay=await postJournal(req(payload));
  assert.equal(replay.status,200,reais+': idempotent replay');
  assert.equal((await pool.query('SELECT COUNT(*)::integer AS n FROM journal_entries WHERE id=$1',[id])).rows[0].n,1);
 }
 const ledgerReq=setTestIdentity(new Request('http://localhost/api/accounting/ledger?'+
  new URLSearchParams({accountId:debitAccount,from:'2030-04-01',to:'2030-04-30',page:'1'})),actor);
 const ledger=await readLedger(ledgerReq);
 assert.equal(ledger.status,200,JSON.stringify(await ledger.clone().json()));
 const data=await ledger.json() as {totals:{debitScaled:string;closingScaled:string},pageInfo:{total:number},emptyState:string|null};
 assert.equal(data.pageInfo.total,values.length);
 assert.equal(data.totals.debitScaled,total.toString());
 assert.equal(data.totals.closingScaled,total.toString());
 assert.equal(data.emptyState,null);
 const invalid={id:randomUUID(),effectiveDate:'2030-04-15',sourceReference:'BEYOND-BIGINT',
  description:'must reject overflow',lines:[
   {id:randomUUID(),accountId:debitAccount,debit:'9223372036854775808',credit:'0'},
   {id:randomUUID(),accountId:creditAccount,debit:'0',credit:'9223372036854775808'},
  ]};
 assert.equal((await postJournal(req(invalid))).status,400);
});
