import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { closeDatabase } from '../../db/raw';
import { setTestIdentity } from '../../lib/api/test-identity.mjs';
import { POST as reportExecution } from '../../app/api/orders/[id]/execution/route';
import { POST as createMeasurement } from '../../app/api/orders/[id]/measurements/route';

if (process.env.NODE_ENV !== 'test') throw new Error('Integration harness must run with NODE_ENV=test');
if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is required for field-service integer integrity tests');
const pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 3 });
const actor = randomUUID(), executionOrder = randomUUID(), measurementOrder = randomUUID();
const executionEntry = randomUUID(), executionEvent = randomUUID();
const params = (id: string) => ({ params: Promise.resolve({ id }) });
const req = (url: string, body: unknown) => setTestIdentity(new Request(`http://localhost${url}`, {
  method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
}), actor);

before(async () => {
  const now = new Date().toISOString();
  await pool.query(`INSERT INTO service_orders(id,owner_id,title,client,category,description,status,version,created_at)
    VALUES($1,$2,'Integer execution CI','CI client','Serviços','Overflow boundary','executing',1,$3),
          ($4,$2,'Integer measurement CI','CI client','Serviços','Overflow boundary','completed',1,$3)`,
    [executionOrder, actor, now, measurementOrder]);
  await pool.query(`INSERT INTO order_events(id,order_id,command,version,created_at,actor_id,request_hash,target_id,result,correlation_id)
    VALUES($1,$2,'report',1,$3,$4,'fixture',$1,NULL,'fixture'),
          ($5,$2,'report',1,$3,$4,'fixture',$5,NULL,'fixture')`, [executionEvent, measurementOrder, now, actor, executionEntry]);
  await pool.query(`INSERT INTO execution_entries(id,order_id,kind,resource_kind,description,quantity,unit,effective_date,reference,actor_id,created_at)
    VALUES($1,$2,'report','labor','Existing execution',1000000,'hora','2026-12-01','FIXTURE',$3,$4)`,
    [executionEntry, measurementOrder, actor, now]);
});
after(async () => {
  await pool.query('DELETE FROM field_measurement_events WHERE order_id IN ($1,$2)', [executionOrder, measurementOrder]);
  await pool.query('DELETE FROM measurements WHERE order_id IN ($1,$2)', [executionOrder, measurementOrder]);
  await pool.query('DELETE FROM execution_entries WHERE order_id IN ($1,$2)', [executionOrder, measurementOrder]);
  await pool.query('DELETE FROM order_events WHERE order_id IN ($1,$2)', [executionOrder, measurementOrder]);
  await pool.query('DELETE FROM service_orders WHERE id IN ($1,$2)', [executionOrder, measurementOrder]);
  await closeDatabase(); await pool.end();
});

test('rejects execution int4 overflow before PostgreSQL write', async () => {
  const key = randomUUID();
  const response = await reportExecution(req(`/api/orders/${executionOrder}/execution`, {
    command:'report', key, version:1, resourceKind:'labor', description:'Overflow execution',
    quantity:'2147,483648', unit:'hora', resourceReference:null, effectiveDate:'2026-12-01', reference:'OVERFLOW-EXEC',
  }), params(executionOrder));
  assert.equal(response.status, 400, await response.text());
  assert.equal((await pool.query('SELECT count(*)::int AS n FROM execution_entries WHERE id=$1',[key])).rows[0].n, 0);
  assert.equal((await pool.query('SELECT count(*)::int AS n FROM order_events WHERE id=$1',[key])).rows[0].n, 0);
});

test('rejects measurement int4 overflow before PostgreSQL write', async () => {
  const key = randomUUID();
  const response = await createMeasurement(req(`/api/orders/${measurementOrder}/measurements`, {
    key, executionId:executionEntry, description:'Overflow measurement', amount:'214748,3648',
  }), params(measurementOrder));
  assert.equal(response.status, 400, await response.text());
  assert.equal((await pool.query('SELECT count(*)::int AS n FROM measurements WHERE id=$1',[key])).rows[0].n, 0);
  assert.equal((await pool.query('SELECT count(*)::int AS n FROM field_measurement_events WHERE id=$1',[key])).rows[0].n, 0);
});
