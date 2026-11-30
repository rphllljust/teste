import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test, { after } from 'node:test';
import { Pool } from 'pg';
import { GET, POST } from '../../app/api/accounting/journals/route';
import { POST as reverseJournal } from '../../app/api/accounting/journals/[id]/reverse/route';
import { closeDatabase } from '../../db/raw';
import { setTestIdentity } from '../../lib/api/test-identity.mjs';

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

test('bigint high-value balanced journal posts, replays and reverses exact 4dp without duplicate entries', async () => {
  const actor=randomUUID(), foreignActor=randomUUID();
  const debitAccount=randomUUID(), creditAccount=randomUUID();
  const journalId=randomUUID(), reversalCommandKey=randomUUID();
  const lineDebit=randomUUID(), lineCredit=randomUUID();
  const amount='1000000000000'; // R$ 100,000,000.0000 scaled by 10,000, > int4
  const now=new Date().toISOString();
  const payload={
    id:journalId,effectiveDate:'2026-11-27',
    sourceReference:'CI-BIGINT-11A',
    description:'Prova isolada de lancamento acima de int32',
    lines:[
      {id:lineDebit,accountId:debitAccount,debit:amount,credit:'0'},
      {id:lineCredit,accountId:creditAccount,debit:'0',credit:amount},
    ],
  };
  const post=(by=actor)=>setTestIdentity(new Request(url,{
    method:'POST',headers:{'Content-Type':'application/json'},
    body:JSON.stringify(payload),
  }),by);
  let reversalId:string|undefined;
  try {
    await pool.query(`INSERT INTO chart_accounts(id,code,name,type,created_at,actor_id,request_hash)
      VALUES($1,$1,'Conta ativo ficticia','asset',$3,$4,'ci-bigint'),
            ($2,$2,'Conta receita ficticia','revenue',$3,$4,'ci-bigint')`,
      [debitAccount,creditAccount,now,actor]);
    const first=await POST(post());
    const created=await first.json() as {ok?:boolean;code?:string;resource?:{id:string}};
    assert.equal(first.status,201,JSON.stringify(created));
    assert.equal(created.resource?.id,journalId);
    const sql=`SELECT CAST(COALESCE(SUM(debit),0) AS TEXT) AS debit,
      CAST(COALESCE(SUM(credit),0) AS TEXT) AS credit,
      COUNT(*)::int AS row_count FROM journal_lines WHERE entry_id=$1`;
    const stored=await pool.query(sql,[journalId]);
    assert.deepEqual(stored.rows[0],{debit:amount,credit:amount,row_count:2});
    const readBack=await GET(request(actor));
    assert.equal(readBack.status,200);
    const journalView=await readBack.json() as JournalBody;
    const item=journalView.items.find(j=>j.id===journalId);
    assert.equal(item?.debitScaled,amount);
    assert.equal(item?.creditScaled,amount);

    const replay=await POST(post());
    const replayBody=await replay.json() as {replayed?:boolean;code?:string};
    assert.equal(replay.status,200,JSON.stringify(replayBody));
    assert.equal(replayBody.replayed,true);
    const afterReplay=await pool.query(sql,[journalId]);
    assert.deepEqual(afterReplay.rows[0],{debit:amount,credit:amount,row_count:2});
    const stolen=await POST(post(foreignActor));
    assert.equal(stolen.status,409,'a foreign actor cannot replay the original command');

    const reverseInput={
      commandKey:reversalCommandKey,effectiveDate:'2026-11-28',
      sourceReference:'CI-REVERSE-BIGINT-11A',
      description:'Estorno da evidencia ficticia por partidas inversas',
    };
    const reversalRequest=()=>setTestIdentity(new Request(url+'/'+journalId+'/reverse',{
      method:'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify(reverseInput),
    }),actor);
    const reversal=await reverseJournal(reversalRequest(),{params:Promise.resolve({id:journalId})});
    const reversedBody=await reversal.json() as {code?:string;resource?:{id:string;reversalOf:string}};
    assert.equal(reversal.status,201,JSON.stringify(reversedBody));
    reversalId=reversedBody.resource?.id;
    assert.ok(reversalId);
    assert.equal(reversedBody.resource?.reversalOf,journalId);
    const reversed=await pool.query(sql,[reversalId]);
    assert.deepEqual(reversed.rows[0],{debit:amount,credit:amount,row_count:2});
    const reversedLines=await pool.query(
      'SELECT account_id,CAST(debit AS TEXT) AS debit,CAST(credit AS TEXT) AS credit FROM journal_lines WHERE entry_id=$1',
      [reversalId]);
    const byAccount=new Map(reversedLines.rows.map(row=>[String(row.account_id),row]));
    assert.deepEqual({debit:byAccount.get(debitAccount)?.debit,credit:byAccount.get(debitAccount)?.credit},
      {debit:'0',credit:amount});
    assert.deepEqual({debit:byAccount.get(creditAccount)?.debit,credit:byAccount.get(creditAccount)?.credit},
      {debit:amount,credit:'0'});
    const reversalReplay=await reverseJournal(reversalRequest(),{params:Promise.resolve({id:journalId})});
    assert.equal(reversalReplay.status,200,'replayed reverse command is idempotent');
    const entries=await pool.query('SELECT COUNT(*)::int AS n FROM journal_entries WHERE id=$1 OR reversal_of=$1',[journalId]);
    assert.equal(entries.rows[0].n,2);
  } finally {
    await pool.query('DELETE FROM business_commands WHERE id IN ($1,$2)',[journalId,reversalCommandKey]);
    await pool.query('DELETE FROM journal_lines WHERE entry_id=$1 OR entry_id=$2',[journalId,reversalId??null]);
    await pool.query('DELETE FROM journal_entries WHERE id=$1 OR id=$2',[journalId,reversalId??null]);
    await pool.query('DELETE FROM chart_accounts WHERE id IN ($1,$2)',[debitAccount,creditAccount]);
  }
});
