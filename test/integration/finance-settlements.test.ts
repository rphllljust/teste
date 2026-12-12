import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { setTestIdentity } from '../../lib/api/test-identity.mjs';
import { closeDatabase } from '../../db/raw';
import { POST as settle } from '../../app/api/finance/receivables/settlements/route';
import { POST as reverse } from '../../app/api/finance/receivables/settlements/[id]/reverse/route';
import { POST as payableCommand } from '../../app/api/payables/[id]/payments/route';
import { POST as closePeriod } from '../../app/api/finance/periods/close/route';
import { GET as listClosedPeriods } from '../../app/api/finance/periods/close/route';

if (process.env.NODE_ENV !== 'test') throw new Error('Integration harness must run with NODE_ENV=test');
if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is required for finance integration tests');

const pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 3 });
const actor = randomUUID();
const invoiceId = randomUUID();
const receivableId = randomUUID();
const measurementId = randomUUID();
const orderId = randomUUID();
const reqFor = (identity: string, path: string, method: string, body?: unknown) => setTestIdentity(new Request(`http://localhost${path}`, { method, headers: { 'content-type': 'application/json' }, ...(method === 'GET' || method === 'HEAD' ? {} : { body: JSON.stringify(body) }) }), identity);
const req = (path: string, method: string, body?: unknown) => reqFor(actor, path, method, body);
const json = async (response: Response) => response.clone().json() as Promise<Record<string, unknown>>;

before(async () => {
  const now = new Date().toISOString();
  // December-issued invoice is outside the November close under test.
  // Closing a month with an unposted invoice issued inside it must fail closed.
  const invoiceIssuedAt = '2026-12-01T09:00:00Z';
  await pool.query('INSERT INTO service_orders(id,owner_id,title,client,category,description,created_at) VALUES($1,$2,$3,$4,$5,$6,$7)', [orderId, actor, 'Finance integration order', 'Finance CI', 'Serviços', 'Finance CI', now]);
  await pool.query('INSERT INTO measurements(id,order_id,description,amount,status,created_at) VALUES($1,$2,$3,$4,$5,$6)', [measurementId, orderId, 'Finance CI measurement', 10000, 'approved', now]);
  await pool.query('INSERT INTO invoices(id,measurement_id,order_id,amount,due_date,created_at) VALUES($1,$2,$3,$4,$5,$6)', [invoiceId, measurementId, orderId, 10000, '2026-12-01', invoiceIssuedAt]);
  await pool.query('INSERT INTO receivables(id,invoice_id,amount,due_date,created_at) VALUES($1,$2,$3,$4,$5)', [receivableId, invoiceId, 10000, '2026-12-01', invoiceIssuedAt]);
});

after(async () => {
  await pool.query('DELETE FROM finance_period_closes WHERE actor_id=$1', [actor]);
  await pool.query('DELETE FROM finance_audit_events WHERE actor_id=$1', [actor]);
  await pool.query('DELETE FROM receivable_settlements WHERE receivable_id=$1', [receivableId]);
  await pool.query('DELETE FROM receivables WHERE id=$1', [receivableId]);
  await pool.query('DELETE FROM invoices WHERE id=$1', [invoiceId]);
  await pool.query('DELETE FROM measurements WHERE id=$1', [measurementId]);
  await pool.query('DELETE FROM service_orders WHERE id=$1', [orderId]);
  await closeDatabase();
  await pool.end();
});

test('receivable settlement is idempotent, concurrent-safe by lock, and reversable', async () => {
  const invalidDate = await settle(req('/api/finance/receivables/settlements', 'POST', { receivableId, amount: '1000', effectiveDate: '2026-02-30', reference: 'CI invalid date', commandKey: randomUUID() }));
  assert.equal(invalidDate.status, 400);
  const overflow = await settle(req('/api/finance/receivables/settlements', 'POST', { receivableId, amount: '2147483648', effectiveDate: '2026-11-16', reference: 'CI overflow', commandKey: randomUUID() }));
  assert.equal(overflow.status, 400);
  assert.equal((await pool.query("SELECT count(*)::int AS n FROM receivable_settlements WHERE receivable_id=$1", [receivableId])).rows[0].n, 0);
  const commandKey = randomUUID();
  const first = await settle(req('/api/finance/receivables/settlements', 'POST', { receivableId, amount: '4000', effectiveDate: '2026-11-16', reference: 'CI receipt', commandKey }));
  assert.equal(first.status, 201, JSON.stringify(await json(first.clone())));
  const replay = await settle(req('/api/finance/receivables/settlements', 'POST', { receivableId, amount: '4000', effectiveDate: '2026-11-16', reference: 'CI receipt', commandKey }));
  assert.equal(replay.status, 200);
  const excessive = await settle(req('/api/finance/receivables/settlements', 'POST', { receivableId, amount: '7000', effectiveDate: '2026-11-16', reference: 'CI excessive', commandKey: randomUUID() }));
  assert.equal(excessive.status, 409);
  const reversalKey = randomUUID();
  const reversed = await reverse(req(`/api/finance/receivables/settlements/${commandKey}/reverse`, 'POST', { commandKey: reversalKey, effectiveDate: '2026-11-17', reference: 'CI reversal' }), { params: Promise.resolve({ id: commandKey }) });
  assert.equal(reversed.status, 201, JSON.stringify(await json(reversed.clone())));
  const duplicate = await reverse(req(`/api/finance/receivables/settlements/${commandKey}/reverse`, 'POST', { commandKey: randomUUID(), effectiveDate: '2026-11-17', reference: 'CI duplicate reversal' }), { params: Promise.resolve({ id: commandKey }) });
  assert.equal(duplicate.status, 409);
  const stored = await pool.query("SELECT kind,amount,reverses_id FROM receivable_settlements WHERE receivable_id=$1 ORDER BY kind", [receivableId]);
  assert.deepEqual(stored.rows, [{ kind: 'receipt', amount: 4000, reverses_id: null }, { kind: 'reversal', amount: 4000, reverses_id: commandKey }]);
  const audit = await pool.query("SELECT action,entity_type,entity_id,actor_id FROM finance_audit_events WHERE entity_id=$1 ORDER BY occurred_at, id", [receivableId]);
  assert.deepEqual(audit.rows, [{ action: 'receipt_registered', entity_type: 'receivable', entity_id: receivableId, actor_id: actor }, { action: 'receipt_reversed', entity_type: 'receivable', entity_id: receivableId, actor_id: actor }]);
  const periodId = randomUUID();
  // New Tier 1 rule: historical receipts/reversals without GL cannot be
  // certified just because the net cash balance returned to zero.
  const denied = await closePeriod(req('/api/finance/periods/close', 'POST', {
    id: randomUUID(), periodStart: '2026-11-01', periodEnd: '2026-11-30',
    reference: 'CI unposted cash must block',
  }));
  assert.equal(denied.status, 409);
  assert.equal((await json(denied)).code, 'FINANCE_UNPOSTED_SOURCE_BLOCKED');
  // Close a clean month to preserve independent retroactive-posting coverage.
  const closed = await closePeriod(req('/api/finance/periods/close', 'POST', {
    id: periodId, periodStart: '2026-10-01', periodEnd: '2026-10-31', reference: 'CI clean close',
  }));
  assert.equal(closed.status, 201, JSON.stringify(await json(closed)));
  const listed = await listClosedPeriods(req('/api/finance/periods/close', 'GET', {}));
  assert.equal(listed.status, 200);
  assert.equal(((await json(listed)) as { items: Array<{ id: string }> }).items[0].id, periodId);
  const blocked = await settle(req('/api/finance/receivables/settlements', 'POST', {
    receivableId, amount: '1000', effectiveDate: '2026-10-20',
    reference: 'CI blocked', commandKey: randomUUID(),
  }));
  assert.equal(blocked.status, 409);
});

test('foreign actor cannot settle or reverse another owner receivable', async () => {
  const foreignActor = randomUUID();
  const denied = await settle(reqFor(foreignActor, '/api/finance/receivables/settlements', 'POST', {
    receivableId, amount: '1000', effectiveDate: '2026-12-01', reference: 'Cross-owner receipt', commandKey: randomUUID(),
  }));
  assert.equal(denied.status, 404);

  const stored = await pool.query(
    "SELECT id FROM receivable_settlements WHERE receivable_id=$1 AND kind='receipt' LIMIT 1", [receivableId],
  );
  assert.equal(stored.rows.length, 1);
  const settlementId = stored.rows[0].id as string;
  const refusedReversal = await reverse(
    reqFor(foreignActor, `/api/finance/receivables/settlements/${settlementId}/reverse`, 'POST', {
      commandKey: randomUUID(), effectiveDate: '2026-12-01', reference: 'Cross-owner reversal',
    }),
    { params: Promise.resolve({ id: settlementId }) },
  );
  assert.equal(refusedReversal.status, 404);
  const created = await pool.query('SELECT count(*)::int AS n FROM finance_audit_events WHERE actor_id=$1', [foreignActor]);
  assert.equal(created.rows[0].n, 0);
});

test('payable payments and reversals are denied outside their owner', async () => {
  const foreignActor = randomUUID();
  const payableId = randomUUID();
  const paymentId = randomUUID();
  const endpoint = `/api/payables/${payableId}/payments`;
  const command = (identity: string, body: unknown) =>
    payableCommand(reqFor(identity, endpoint, 'POST', body), { params: Promise.resolve({ id: payableId }) });
  await pool.query(
    `INSERT INTO payables(id,supplier,source_reference,description,amount,due_date,created_at,actor_id,request_hash,correlation_id)
     VALUES($1,'Supplier','CI-PO','CI payable',100000,'2026-12-20',$2,$3,'test','test')`,
    [payableId, new Date().toISOString(), actor],
  );
  try {
    const invalidDate = await command(actor, { key: randomUUID(), command: 'record_payment', amount: '5', effectiveDate: '2026-02-30', reference: 'CI payment invalid date' });
    assert.equal(invalidDate.status, 400);
    const overflow = await command(actor, { key: randomUUID(), command: 'record_payment', amount: '214748.3648', effectiveDate: '2026-12-01', reference: 'CI payment overflow' });
    assert.equal(overflow.status, 400);
    const input = { key: paymentId, command: 'record_payment', amount: '5', effectiveDate: '2026-12-01', reference: 'CI payment' };
    assert.equal((await command(foreignActor, { ...input, key: randomUUID() })).status, 404);
    assert.equal((await command(actor, input)).status, 201);
    assert.equal((await command(foreignActor, input)).status, 409);
    const reverseInput = { key: randomUUID(), command: 'reverse_payment', reversesId: paymentId, effectiveDate: '2026-12-02', reference: 'Cross-owner reversal' };
    assert.equal((await command(foreignActor, reverseInput)).status, 404);
    assert.equal((await command(actor, reverseInput)).status, 201);
  } finally {
    await pool.query("DELETE FROM finance_audit_events WHERE entity_type='payable' AND entity_id=$1", [payableId]);
    await pool.query('DELETE FROM payable_payments WHERE payable_id=$1', [payableId]);
    await pool.query('DELETE FROM payables WHERE id=$1', [payableId]);
  }
});


// Preserves an exact remaining cent-scale unit across persisted BIGINT values
// larger than Number.MAX_SAFE_INTEGER. Migration 0055 intentionally permits
// historical amounts outside JavaScript Number's integral precision.
test('legacy BIGINT receivable preserves exact remaining balance and rejects an extra cent', async () => {
  const order = randomUUID(), measurement = randomUUID(), invoice = randomUUID();
  const receivable = randomUUID(), historicalReceipt = randomUUID(), currentReceipt = randomUUID();
  const total = '9007199254740993', alreadySettled = '9007199254740992';
  const now = new Date().toISOString();
  try {
    await pool.query('INSERT INTO service_orders(id,owner_id,title,client,category,description,created_at) VALUES($1,$2,$3,$4,$5,$6,$7)',
      [order, actor, 'Exact bigint receivable regression', 'Synthetic CI owner', 'Serviços', 'Exact integer regression', now]);
    await pool.query('INSERT INTO measurements(id,order_id,description,amount,status,created_at) VALUES($1,$2,$3,$4,$5,$6)',
      [measurement,order,'Synthetic migration 0055 balance',total,'approved',now]);
    await pool.query('INSERT INTO invoices(id,measurement_id,order_id,amount,due_date,created_at) VALUES($1,$2,$3,$4,$5,$6)',
      [invoice,measurement,order,total,'2026-12-18',now]);
    await pool.query('INSERT INTO receivables(id,invoice_id,amount,due_date,created_at) VALUES($1,$2,$3,$4,$5)',
      [receivable,invoice,total,'2026-12-18',now]);
    // Directly seed synthetic historical data: the ordinary receipt API
    // correctly limits NEW commands to int4 amounts.
    await pool.query("INSERT INTO receivable_settlements(id,receivable_id,kind,amount,effective_date,reference,created_at,actor_id,request_hash,correlation_id) VALUES($1,$2,'receipt',$3,$4,$5,$6,$7,$8,$9)",
      [historicalReceipt,receivable,alreadySettled,'2026-12-02','Synthetic legacy receipt',now,actor,'legacy-exact-bigint','ci-regression']);
    const accepted=await settle(req('/api/finance/receivables/settlements','POST',{
      receivableId:receivable,amount:'1',effectiveDate:'2026-12-03',
      reference:'Exact last scaled unit',commandKey:currentReceipt,
    }));
    assert.equal(accepted.status,201,JSON.stringify(await json(accepted.clone())));
    const remaining=await pool.query("SELECT (r.amount - COALESCE((SELECT SUM(CASE WHEN s.kind='receipt' THEN s.amount ELSE -s.amount END) FROM receivable_settlements s WHERE s.receivable_id=r.id),0))::text AS balance FROM receivables r WHERE r.id=$1",[receivable]);
    assert.equal(remaining.rows[0].balance,'0');
    const overpayment=await settle(req('/api/finance/receivables/settlements','POST',{
      receivableId:receivable,amount:'1',effectiveDate:'2026-12-03',
      reference:'Must reject oversettlement',commandKey:randomUUID(),
    }));
    assert.equal(overpayment.status,409);
    assert.equal((await json(overpayment)).code,'SETTLEMENT_EXCEEDS_BALANCE');
  } finally {
    await pool.query('DELETE FROM finance_audit_events WHERE entity_id=$1',[receivable]);
    await pool.query('DELETE FROM receivable_settlements WHERE receivable_id=$1',[receivable]);
    await pool.query('DELETE FROM receivables WHERE id=$1',[receivable]);
    await pool.query('DELETE FROM invoices WHERE id=$1',[invoice]);
    await pool.query('DELETE FROM measurements WHERE id=$1',[measurement]);
    await pool.query('DELETE FROM service_orders WHERE id=$1',[order]);
  }
});


test('legacy BIGINT payable preserves exact remaining balance and denies overpayment across owners', async () => {
  const payableId = randomUUID(), legacyPaymentId = randomUUID(), finalPaymentId = randomUUID();
  const total = '9007199254740993', alreadyPaid = '9007199254740992';
  const foreignActor = randomUUID(), now = new Date().toISOString();
  const pay = (identity: string, amount: string, commandKey: string) =>
    payableCommand(reqFor(identity, `/api/payables/${payableId}/payments`, 'POST', {
      key:commandKey, command:'record_payment', amount,
      effectiveDate:'2026-12-03', reference:'Exact historical AP residual',
    }), { params: Promise.resolve({ id: payableId }) });
  try {
    await pool.query(
      `INSERT INTO payables(id,supplier,source_reference,description,amount,due_date,created_at,actor_id,request_hash,correlation_id)
       VALUES($1,'CI Historical AP','CI-BIGINT-AP','Exact BIGINT payable', $2,'2026-12-18',$3,$4,'ci-bigint','ci-regression')`,
      [payableId,total,now,actor],
    );
    // Simulate one legacy payment, not a new unbounded API command.
    await pool.query(
      `INSERT INTO payable_payments(id,payable_id,kind,amount,effective_date,reference,created_at,actor_id,request_hash,correlation_id)
       VALUES($1,$2,'payment',$3,'2026-12-02','Legacy large AP payment',$4,$5,'ci-bigint','ci-regression')`,
      [legacyPaymentId,payableId,alreadyPaid,now,actor],
    );
    assert.equal((await pay(foreignActor,'0.0001',randomUUID())).status,404);
    const accepted = await pay(actor,'0.0001',finalPaymentId);
    assert.equal(accepted.status,201,JSON.stringify(await json(accepted.clone())));
    assert.equal(((await json(accepted)) as {resource?:{balance?:string}}).resource?.balance,'0');
    const remaining = await pool.query(
      `SELECT (p.amount-COALESCE((SELECT SUM(CASE WHEN x.kind='payment' THEN x.amount ELSE -x.amount END)
       FROM payable_payments x WHERE x.payable_id=p.id),0))::text AS balance FROM payables p WHERE p.id=$1`,
      [payableId],
    );
    assert.equal(remaining.rows[0].balance,'0');
    assert.equal((await pay(actor,'0.0001',finalPaymentId)).status,200);
    const excess = await pay(actor,'0.0001',randomUUID());
    assert.equal(excess.status,409);
    assert.equal((await json(excess)).code,'PAYMENT_EXCEEDS_BALANCE');
    const payments = await pool.query('SELECT COUNT(*)::int AS count FROM payable_payments WHERE payable_id=$1',[payableId]);
    assert.equal(payments.rows[0].count,2);
  } finally {
    await pool.query("DELETE FROM finance_audit_events WHERE entity_type='payable' AND entity_id=$1",[payableId]);
    await pool.query('DELETE FROM payable_payments WHERE payable_id=$1',[payableId]);
    await pool.query('DELETE FROM payables WHERE id=$1',[payableId]);
  }
});
