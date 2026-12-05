import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test, { after } from 'node:test';
import { Pool } from 'pg';
import { GET, POST } from '../../app/api/accounting/journals/route';
import { POST as reverseJournal } from '../../app/api/accounting/journals/[id]/reverse/route';
import { POST as closePeriod } from '../../app/api/finance/periods/close/route';
import { closeDatabase } from '../../db/raw';
import { setTestIdentity } from '../../lib/api/test-identity.mjs';
import {validateJournalDraft,requireAccountingReceipt} from '../../lib/application/accounting-command';

if (process.env.NODE_ENV !== 'test') throw new Error('Integration harness must run with NODE_ENV=test');
if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is required for accounting integration tests');

const pool = new Pool({ connectionString: process.env.DATABASE_URL });
const url = 'http://localhost/api/accounting/journals';
const request = (actor: string, search = '') => setTestIdentity(new Request(url + search), actor);
type ErrorBody = { code: string };
type JournalBody = { items: Array<{ id: string; effectiveDate: string; sourceReference: string; description: string; status: string; debitScaled: string; creditScaled: string; reversalOf: string|null }>; pageInfo: { page: number; total: number; hasMore: boolean } };

after(async () => { await closeDatabase(); await pool.end(); });

test('GET rejects anonymous and malformed requests with JSON', async () => {
  const unauthorized = await GET(new Request(url));
  assert.equal(unauthorized.status, 401);
  assert.equal(unauthorized.headers.get('content-type'), 'application/json');
  assert.equal((await unauthorized.json() as ErrorBody).code, 'AUTHENTICATION_REQUIRED');

  const invalid = await GET(request(randomUUID(), '?page=abc'));
  assert.equal(invalid.status, 400);
  assert.equal((await invalid.json() as ErrorBody).code, 'VALIDATION_FAILED');
});

test('GET paginates persisted journals for the current actor and returns scaled totals', async () => {
  const actor = randomUUID();
  const otherActor = randomUUID();
  const accountId = randomUUID();
  const journalId = randomUUID();
  const now = new Date().toISOString();

  try {
    await pool.query(`INSERT INTO chart_accounts (id, code, name, type, created_at, actor_id, request_hash)
      VALUES ($1, $1, 'Conta de teste', 'asset', $2, $3, 'test')`, [accountId, now, actor]);
    await pool.query(`INSERT INTO journal_entries
      (id, effective_date, source_reference, description, status, expected_count, created_at, actor_id, request_hash, correlation_id)
      VALUES ($1, '2026-11-24', 'CI', 'Lançamento de teste', 'posted', 2, $2, $3, 'test', 'test')`, [journalId, now, actor]);
    await pool.query(`INSERT INTO journal_lines (id, entry_id, account_id, debit, credit)
      VALUES ($1, $3, $4, 125000, 0), ($2, $3, $4, 0, 125000)`, [randomUUID(), randomUUID(), journalId, accountId]);
    await pool.query(`INSERT INTO journal_entries
      (id, effective_date, source_reference, description, status, expected_count, created_at, actor_id, request_hash, correlation_id)
      SELECT $1 || '-' || n::text, '2026-11-01', 'CI', 'Paginação', 'posted', 0, $2, $1, 'test', 'test'
      FROM generate_series(1, 25) n`, [actor, now]);

    const first = await GET(request(actor));
    assert.equal(first.status, 200);
    assert.equal(first.headers.get('content-type'), 'application/json');
    const pageOne = await first.json() as JournalBody;
    assert.deepEqual(pageOne.pageInfo, { page: 1, total: 26, hasMore: true });
    assert.equal(pageOne.items.length, 25);
    assert.deepEqual(pageOne.items[0], {
      id: journalId, effectiveDate: '2026-11-24', sourceReference: 'CI', description: 'Lançamento de teste',
      status: 'posted', debitScaled: '125000', creditScaled: '125000', reversalOf: null,
    });

    const second = await GET(request(actor, '?page=2'));
    assert.equal(second.status, 200);
    const pageTwo = await second.json() as JournalBody;
    assert.deepEqual(pageTwo.pageInfo, { page: 2, total: 26, hasMore: false });
    assert.equal(pageTwo.items.length, 1);
    assert.ok(!pageOne.items.some(item => item.id === pageTwo.items[0].id));

    const isolated = await GET(request(otherActor));
    assert.equal(isolated.status, 200);
    const empty = await isolated.json() as JournalBody;
    assert.deepEqual(empty.items, []);
    assert.deepEqual(empty.pageInfo, { page: 1, total: 0, hasMore: false });
  } finally {
    await pool.query('DELETE FROM journal_lines WHERE entry_id=$1', [journalId]);
    await pool.query('DELETE FROM journal_entries WHERE actor_id=$1', [actor]);
    await pool.query('DELETE FROM chart_accounts WHERE id=$1', [accountId]);
  }
});


test('POST journals persists balanced double-entry accounting and replays the same command idempotently', async () => {
  const actor = randomUUID();
  const debitAccount = randomUUID();
  const creditAccount = randomUUID();
  const journalId = randomUUID();
  const debitLine = randomUUID();
  const creditLine = randomUUID();
  const now = new Date().toISOString();
  const payload = {
    id: journalId,
    effectiveDate: '2026-11-27',
    sourceReference: 'CI-MANUAL-JOURNAL',
    description: 'Prova fictícia de lançamento contábil idempotente',
    lines: [
      { id: debitLine, accountId: debitAccount, debit: '125000', credit: '0' },
      { id: creditLine, accountId: creditAccount, debit: '0', credit: '125000' },
    ],
  };
  const request = () => setTestIdentity(new Request(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(payload),
  }), actor);
  try {
    await pool.query(`INSERT INTO chart_accounts(id,code,name,type,created_at,actor_id,request_hash)
      VALUES($1,$1,'Conta devedora fictícia','asset',$3,$4,'ci'),
            ($2,$2,'Conta credora fictícia','revenue',$3,$4,'ci')`,
      [debitAccount, creditAccount, now, actor]);
    const first = await POST(request());
    const response = await first.json() as { ok?: boolean; replayed?: boolean; code?: string; resource?: { id: string; status: string } };
    assert.equal(first.status, 201, JSON.stringify(response));
    assert.equal(response.ok, true);
    assert.equal(response.resource?.id, journalId);
    assert.equal(response.resource?.status, 'posted');
    const stored = await pool.query('SELECT debit,credit FROM journal_lines WHERE entry_id=$1 ORDER BY id',[journalId]);
    assert.equal(stored.rowCount, 2);
    assert.equal(stored.rows.reduce((total,row)=>total+Number(row.debit),0), 125000);
    assert.equal(stored.rows.reduce((total,row)=>total+Number(row.credit),0), 125000);
    const replay = await POST(request());
    const replayBody = await replay.json() as { replayed?: boolean; code?: string };
    assert.equal(replay.status, 200, JSON.stringify(replayBody));
    assert.equal(replayBody.replayed, true);
    const count = await pool.query('SELECT COUNT(*)::int AS count FROM journal_lines WHERE entry_id=$1',[journalId]);
    assert.equal(count.rows[0].count,2,'replay must not duplicate ledger rows');
  } finally {
    await pool.query('DELETE FROM business_commands WHERE id=$1',[journalId]);
    await pool.query('DELETE FROM journal_lines WHERE entry_id=$1',[journalId]);
    await pool.query('DELETE FROM journal_entries WHERE id=$1',[journalId]);
    await pool.query('DELETE FROM chart_accounts WHERE id IN ($1,$2)',[debitAccount,creditAccount]);
  }
});

test('POST rejects an impossible calendar date without creating a journal, lines, or command', async () => {
  const actor=randomUUID(),id=randomUUID(),a=randomUUID(),b=randomUUID(),now=new Date().toISOString();
  const payload={id,effectiveDate:'2027-02-31',sourceReference:'CI-INVALID-DATE',description:'Invalid date journal',lines:[
    {id:randomUUID(),accountId:a,debit:'100',credit:'0'},
    {id:randomUUID(),accountId:b,debit:'0',credit:'100'},
  ]};
  try{
    await pool.query(`INSERT INTO chart_accounts(id,code,name,type,created_at,actor_id,request_hash)
      VALUES($1,$1,'Invalid date debit','asset',$3,$4,'ci'),($2,$2,'Invalid date credit','revenue',$3,$4,'ci')`,[a,b,now,actor]);
    const response=await POST(setTestIdentity(new Request(url,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(payload)}),actor));
    assert.equal(response.status,400);
    assert.equal((await response.json() as ErrorBody).code,'VALIDATION_FAILED');
    const persisted=await pool.query(`SELECT
      (SELECT count(*)::int FROM journal_entries WHERE id=$1) AS journals,
      (SELECT count(*)::int FROM journal_lines WHERE entry_id=$1) AS lines,
      (SELECT count(*)::int FROM business_commands WHERE id=$1) AS commands`,[id]);
    assert.deepEqual(persisted.rows[0],{journals:0,lines:0,commands:0});
  }finally{
    await pool.query('DELETE FROM business_commands WHERE id=$1',[id]);
    await pool.query('DELETE FROM journal_lines WHERE entry_id=$1',[id]);
    await pool.query('DELETE FROM journal_entries WHERE id=$1',[id]);
    await pool.query('DELETE FROM chart_accounts WHERE id IN ($1,$2)',[a,b]);
  }
});


test('closed effective period forbids standalone journal reversal; open-period reversal is balanced and replay-safe',async()=>{
 const actor=randomUUID(),a=randomUUID(),b=randomUUID(),journalId=randomUUID(),openJournal=randomUUID();
 const closeId=randomUUID(),blockedKey=randomUUID(),reverseKey=randomUUID(),now=new Date().toISOString();
 const req=(path:string,payload:object)=>setTestIdentity(
  new Request('http://localhost'+path,{method:'POST',headers:{'content-type':'application/json'},
   body:JSON.stringify(payload)}),actor);
 const posted=(id:string,effectiveDate:string)=>POST(req('/api/accounting/journals',{
  id,effectiveDate,sourceReference:'CI-PERIOD-JOURNAL',description:'Contabilizacao manual periodificada',
  lines:[{id:randomUUID(),accountId:a,debit:'12500',credit:'0'},
   {id:randomUUID(),accountId:b,debit:'0',credit:'12500'}],
 }));
 const reversed=(id:string,key:string,effectiveDate:string)=>reverseJournal(
  req('/api/accounting/journals/'+id+'/reverse',{
   commandKey:key,effectiveDate,sourceReference:'CI-REVERSE-CONTROL',
   description:'Estorno controlado de diário de homologação'}),
  {params:Promise.resolve({id})});
 try{
  await pool.query("INSERT INTO chart_accounts(id,code,name,type,created_at,actor_id,request_hash) "+
   "VALUES($1,$1,'CI debito periodo','asset',$3,$4,'ci'),"+
   "($2,$2,'CI credito periodo','revenue',$3,$4,'ci')",[a,b,now,actor]);
  const initial=await posted(journalId,'2096-05-06');
  assert.equal(initial.status,201,JSON.stringify(await initial.clone().json()));
  const close=await closePeriod(req('/api/finance/periods/close',{
   id:closeId,periodStart:'2096-05-01',periodEnd:'2096-05-31',reference:'CI-CLOSE-ORIGINAL',
  }));
  assert.equal(close.status,201,JSON.stringify(await close.clone().json()));
  const denial=await reversed(journalId,blockedKey,'2096-06-03');
  assert.equal(denial.status,409,JSON.stringify(await denial.clone().json()));
  assert.equal((await denial.json() as {code:string}).code,'ACCOUNTING_CLOSED_ORIGIN');
  assert.equal((await pool.query('SELECT count(*)::int AS n FROM journal_entries WHERE reversal_of=$1',[journalId])).rows[0].n,0);
  assert.equal((await pool.query('SELECT count(*)::int AS n FROM business_commands WHERE id=$1',[blockedKey])).rows[0].n,0);
  assert.equal((await pool.query('SELECT status FROM journal_entries WHERE id=$1',[journalId])).rows[0].status,'posted');
  assert.equal((await posted(openJournal,'2096-06-02')).status,201);
  const reversedOpen=await reversed(openJournal,reverseKey,'2096-06-03');
  assert.equal(reversedOpen.status,201,JSON.stringify(await reversedOpen.clone().json()));
  assert.equal((await reversed(openJournal,reverseKey,'2096-06-03')).status,200);
  const journals=await pool.query('SELECT j.reversal_of,SUM(l.debit)::bigint AS debit,SUM(l.credit)::bigint AS credit '+
   'FROM journal_entries j JOIN journal_lines l ON l.entry_id=j.id WHERE j.reversal_of=$1 GROUP BY j.id',[openJournal]);
  assert.equal(journals.rowCount,1);
  assert.equal(journals.rows[0].reversal_of,openJournal);
  assert.equal(String(journals.rows[0].debit),'12500');
  assert.equal(String(journals.rows[0].credit),'12500');
 }finally{
  await pool.query('DELETE FROM business_commands WHERE actor_id=$1',[actor]);
  await pool.query('DELETE FROM journal_lines WHERE entry_id IN (SELECT id FROM journal_entries WHERE actor_id=$1)',[actor]);
  await pool.query('DELETE FROM journal_entries WHERE actor_id=$1 AND reversal_of IS NOT NULL',[actor]);
  await pool.query('DELETE FROM journal_entries WHERE actor_id=$1',[actor]);
  await pool.query('DELETE FROM finance_audit_events WHERE actor_id=$1',[actor]);
  await pool.query('DELETE FROM finance_period_closes WHERE actor_id=$1',[actor]);
  await pool.query('DELETE FROM chart_accounts WHERE id=ANY($1::text[])',[[a,b]]);
 }
});

test('journal worklist rejects unbalanced, empty or invalid lines before posting',()=>{
 const rows=[
  {accountId:randomUUID(),side:'debit' as const,amount:'120,0125'},
  {accountId:randomUUID(),side:'credit' as const,amount:'120,0125'},
 ];
 assert.deepEqual(validateJournalDraft(rows),{
  valid:true,debit:'1200125',credit:'1200125',error:''});
 assert.equal(validateJournalDraft([{...rows[0]}, {...rows[1],amount:'120,0124'}]).valid,false);
 assert.equal(validateJournalDraft([{...rows[0]}, {...rows[1],amount:'0'}]).valid,false);
 assert.equal(validateJournalDraft([{...rows[0],accountId:''},rows[1]]).valid,false);
 assert.equal(validateJournalDraft([rows[0]]).valid,false);
});

test('accounting UI requires real committed receipt and the original reversal reference',()=>{
 const journal=randomUUID(),account=randomUUID(),reversal=randomUUID();
 assert.equal(requireAccountingReceipt({ok:true,resource:{type:'accounting-account',id:account}},'accounting-account',account),account);
 assert.equal(requireAccountingReceipt({ok:true,resource:{type:'accounting-journal',id:journal,status:'posted'}},'accounting-journal',journal),journal);
 assert.equal(requireAccountingReceipt({ok:true,resource:{type:'accounting-journal-reversal',id:reversal,status:'posted',reversalOf:journal}},'accounting-journal-reversal',undefined,journal),reversal);
 for(const bad of [
  {ok:true,resource:{type:'accounting-journal',id:journal}},
  {ok:false,resource:{type:'accounting-journal',id:journal,status:'posted'}},
  {ok:true,resource:{type:'accounting-journal',id:reversal,status:'posted'}},
 ])
  assert.throws(()=>requireAccountingReceipt(bad,'accounting-journal',journal),/não confirmou/);
 assert.throws(()=>requireAccountingReceipt({ok:true,resource:{type:'accounting-journal-reversal',id:reversal,status:'posted',reversalOf:account}},'accounting-journal-reversal',undefined,journal),/não confirmou/);
});
