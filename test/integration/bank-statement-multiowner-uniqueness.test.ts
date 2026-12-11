import test, {after} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {Pool} from 'pg';
import {closeDatabase} from '../../db/raw';
import {setTestIdentity} from '../../lib/api/test-identity.mjs';
import {POST as writeStatement, GET as listStatements} from '../../app/api/bank/statements/route';

if (process.env.NODE_ENV !== 'test' || !process.env.DATABASE_URL)
  throw new Error('BANK_OWNER_UNIQUENESS_NO_GO: isolated PostgreSQL required');
const target = new URL(process.env.DATABASE_URL);
if (!['localhost', '127.0.0.1'].includes(target.hostname) ||
    !['/cisne_test', '/cisne_ci'].includes(target.pathname) ||
    !['cisne_test', 'cisne_ci'].includes(target.username))
  throw new Error('BANK_OWNER_UNIQUENESS_NO_GO: refusing shared database');

const pool = new Pool({connectionString: process.env.DATABASE_URL, max: 2});
after(async () => { await closeDatabase(); await pool.end(); });

test('same bank source is independent across owners, but never duplicates within one owner', async () => {
  const first = randomUUID(), second = randomUUID();
  const accountReference = 'CI-SHARED-BANK-' + randomUUID().slice(0, 8);
  const sourceReference = 'CI-SHARED-REF-' + randomUUID().slice(0, 8);
  const makeStatement = () => ({
    id: randomUUID(), accountReference, sourceReference,
    periodStart: '2026-12-01', periodEnd: '2026-12-10',
    openingBalance: '100.0000', closingBalance: '105.0000',
    lines: [{
      id: randomUUID(), externalKey: 'CI-LINE-' + randomUUID(),
      bookedDate: '2026-12-10', amount: '5.0000', description: 'CI-only bank fact',
    }],
  });
  const send = (actor: string, data: unknown) => writeStatement(
    setTestIdentity(new Request('http://localhost/api/bank/statements', {
      method: 'POST', headers: {'content-type':'application/json'}, body:JSON.stringify(data),
    }), actor),
  );
  const a = makeStatement(), b = makeStatement();
  const firstSave = await send(first,a);
  assert.equal(firstSave.status,201,JSON.stringify(await firstSave.clone().json()));
  const secondSave = await send(second,b);
  assert.equal(secondSave.status,201,
    'Same account/source reference is valid when owned by an independent tenant: '+
    JSON.stringify(await secondSave.clone().json()));

  const replay = await send(first,a);
  assert.equal(replay.status,200);
  assert.equal((await replay.json() as {replayed:boolean}).replayed,true);

  const repeat = await send(first,makeStatement());
  assert.equal(repeat.status,409);
  assert.equal((await repeat.json() as {code:string}).code,'DUPLICATE_STATEMENT');

  const db = await pool.query(
    'SELECT actor_id, count(*)::int AS n FROM bank_statements WHERE id=ANY($1::text[]) GROUP BY actor_id',
    [[a.id,b.id]],
  );
  assert.equal(db.rowCount,2);
  assert.deepEqual(new Map(db.rows.map(x=>[x.actor_id,x.n])),new Map([[first,1],[second,1]]));
  const read = async (actor:string) => {
    const r=await listStatements(setTestIdentity(new Request(
      'http://localhost/api/bank/statements?accountReference='+encodeURIComponent(accountReference),
    ),actor));
    assert.equal(r.status,200);
    return (await r.json() as {items:Array<{id:string}>}).items.map(x=>x.id);
  };
  assert.deepEqual(await read(first),[a.id]);
  assert.deepEqual(await read(second),[b.id]);
});
