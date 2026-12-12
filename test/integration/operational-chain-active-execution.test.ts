import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { closeDatabase } from '../../db/raw';
import { setTestIdentity } from '../../lib/api/test-identity.mjs';
import { GET as readChain } from '../../app/api/enterprise/operational-chain/route';

// This test inserts synthetic evidence only into disposable local CI databases.
if (process.env.NODE_ENV !== 'test' || !process.env.DATABASE_URL) {
  throw new Error('OPERATIONAL_CHAIN_NO_GO: isolated test PostgreSQL required');
}
const dbUrl = new URL(process.env.DATABASE_URL);
if (!['localhost', '127.0.0.1'].includes(dbUrl.hostname) ||
    !['/cisne_test', '/cisne_ci'].includes(dbUrl.pathname)) {
  throw new Error('OPERATIONAL_CHAIN_NO_GO: refusing shared databases');
}
const pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 2 });
after(async () => { await closeDatabase(); await pool.end(); });

test('operational chain counts only active execution entries, retaining audit rows', async () => {
  const owner = randomUUID(), outsider = randomUUID(), orderId = randomUUID();
  const reversedReportId = randomUUID(), activeReportId = randomUUID(), voidId = randomUUID();
  const now = '2026-12-11T12:00:00Z';
  await pool.query(
    `INSERT INTO service_orders(id,owner_id,title,client,category,description,status,created_at)
     VALUES($1,$2,'CI Active Execution Count','CI Client','Serviços','CI-only execution','executing',$3)`,
    [orderId, owner, now],
  );
  for (const [id, command] of [
    [reversedReportId, 'report'],
    [activeReportId, 'report'],
    [voidId, 'void'],
  ] as const) {
    await pool.query(
      `INSERT INTO order_events(id,order_id,command,version,created_at,actor_id,request_hash,target_id,correlation_id)
       VALUES($1,$2,$3,1,$4,$5,'ci',$1,'ci')`,
      [id, orderId, command, now, owner],
    );
  }
  for (const [id, kind, reversesId] of [
    [reversedReportId, 'report', null],
    [activeReportId, 'report', null],
    [voidId, 'void', reversedReportId],
  ] as const) {
    await pool.query(
      `INSERT INTO execution_entries(id,order_id,kind,resource_kind,description,quantity,unit,resource_reference,
       effective_date,reference,reverses_id,actor_id,created_at)
       VALUES($1,$2,$3,'labor','CI report',1000000,'hora',NULL,'2026-12-11','CI', $4,$5,$6)`,
      [id, orderId, kind, reversesId, owner, now],
    );
  }
  const mine = setTestIdentity(
    new Request('http://localhost/api/enterprise/operational-chain?orderId=' + orderId), owner,
  );
  const ownResponse = await readChain(mine);
  assert.equal(ownResponse.status, 200, JSON.stringify(await ownResponse.clone().json()));
  const ownBody = await ownResponse.json() as {
    items: Array<{ id: string; executionEntries: number }>;
    total: number;
  };
  assert.equal(ownBody.total, 1);
  assert.equal(ownBody.items[0]?.id, orderId);
  assert.equal(ownBody.items[0]?.executionEntries, 1,
    'voided execution must not inflate the active operational chain');

  const stored = await pool.query(
    'SELECT kind, reverses_id FROM execution_entries WHERE order_id=$1 ORDER BY id',
    [orderId],
  );
  assert.equal(stored.rowCount, 3, 'audit history remains intact');

  const outsiderRequest = setTestIdentity(
    new Request('http://localhost/api/enterprise/operational-chain?orderId=' + orderId), outsider,
  );
  const outsiderResponse = await readChain(outsiderRequest);
  assert.equal(outsiderResponse.status, 200);
  const outside = await outsiderResponse.json() as { items: unknown[]; total: number };
  assert.equal(outside.total, 0);
  assert.deepEqual(outside.items, []);
});
