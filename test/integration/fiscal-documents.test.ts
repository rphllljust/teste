import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { GET as listDocuments, POST as registerDocument } from '../../app/api/fiscal/documents/route';
import { closeDatabase } from '../../db/raw';
import { setTestIdentity } from '../../lib/api/test-identity.mjs';

if (process.env.NODE_ENV !== 'test' || !process.env.DATABASE_URL) {
  throw new Error('Fiscal integration tests require NODE_ENV=test and DATABASE_URL');
}

const pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 2 });
after(async () => { await closeDatabase(); await pool.end(); });

test('fiscal registration resolves persisted UUIDs and enforces source ownership and type', async () => {
  const owner = randomUUID(), other = randomUUID();
  const customerId = randomUUID(), otherCustomerId = randomUUID(), orderId = randomUUID(), foreignOrderId = randomUUID();
  const now = new Date().toISOString();
  const issuedOn = now.slice(0, 10);
  const documentIds: string[] = [];
  async function register(links: Record<string, string>) {
    const id = randomUUID();
    documentIds.push(id);
    const request = setTestIdentity(new Request('http://localhost/api/fiscal/documents', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        id, direction: 'service', documentType: 'service_invoice',
        number: id, issuedOn, period: issuedOn.slice(0, 7), grossAmount: '100,25',
        ...links,
      }),
    }), owner);
    const response = await registerDocument(request);
    return { id, status: response.status, body: await response.json() as { error?: string; code?: string } };
  }

  try {
    await pool.query(
      'INSERT INTO clients(id,owner_id,legal_name,created_at,updated_at) VALUES($1,$2,$3,$5,$5),($4,$2,\'Outro cliente fiscal CI\',$5,$5)',
      [customerId, owner, 'Cliente fiscal CI', otherCustomerId, now],
    );
    await pool.query(
      `INSERT INTO service_orders(id,owner_id,client_id,title,client,category,description,created_at)
       VALUES($1,$2,$3,'OS fiscal CI','Cliente fiscal CI','Serviços','Fiscal CI',$4),
             ($5,$6,NULL,'Outra OS','Outro cliente','Serviços','Fiscal CI',$4)`,
      [orderId, owner, customerId, now, foreignOrderId, other],
    );

    const malformed = await register({ orderId: orderId.slice(0, 8) });
    assert.equal(malformed.status, 400);
    assert.match(malformed.body.error ?? '', /Ordem de serviço.*UUID completo/);

    const invalidLinks: Record<string, string>[] = [{ orderId: foreignOrderId }, { billingId: orderId }];
    for (const links of invalidLinks) {
      const rejected = await register(links);
      assert.equal(rejected.status, 422);
      assert.equal(rejected.body.code, 'FISCAL_ORIGIN_NOT_FOUND');
    }

    // Both IDs are accessible to the same owner, but they are not one origin chain.
    // A manual fiscal record must not combine the order of customer A with customer B.
    const conflictingCustomer = await register({ orderId, customerId: otherCustomerId });
    assert.equal(conflictingCustomer.status, 422);
    assert.equal(conflictingCustomer.body.code, 'FISCAL_ORIGIN_NOT_FOUND');
    const rejectedDocument = await pool.query('SELECT COUNT(*)::int AS n FROM fiscal_documents WHERE id=$1', [conflictingCustomer.id]);
    assert.equal(rejectedDocument.rows[0].n, 0);

    const created = await register({ orderId: ` ${orderId.toUpperCase()} `, customerId });
    assert.equal(created.status, 201, JSON.stringify(created.body));
    const saved = await pool.query(
      'SELECT id,order_id,customer_id,integration_provider FROM fiscal_documents WHERE id=ANY($1::text[])',
      [documentIds],
    );
    assert.deepEqual(saved.rows, [{ id: created.id, order_id: orderId, customer_id: customerId, integration_provider: 'manual' }]);
  } finally {
    await pool.query('DELETE FROM fiscal_document_events WHERE document_id=ANY($1::text[])', [documentIds]);
    await pool.query('DELETE FROM fiscal_documents WHERE id=ANY($1::text[])', [documentIds]);
    await pool.query('DELETE FROM business_commands WHERE id=ANY($1::text[])', [documentIds]);
    await pool.query('DELETE FROM service_orders WHERE id=ANY($1::text[])', [[orderId, foreignOrderId]]);
    await pool.query('DELETE FROM clients WHERE id=ANY($1::text[])', [[customerId, otherCustomerId]]);
  }
});

test('manual fiscal rejects contradictory same-owner contract, billing and receivable chains', async () => {
  const owner = randomUUID(), customerA = randomUUID(), customerB = randomUUID();
  const proposalA = randomUUID(), proposalB = randomUUID();
  const contractA = randomUUID(), contractB = randomUUID();
  const orderId = randomUUID(), measurementId = randomUUID(), invoiceId = randomUUID();
  const receivableId = randomUUID(), createdIds: string[] = [];
  const now = new Date().toISOString(), issuedOn = now.slice(0, 10);
  async function register(links: Record<string, string>) {
    const id = randomUUID();
    createdIds.push(id);
    const request = setTestIdentity(new Request('http://localhost/api/fiscal/documents', {
      method:'POST', headers:{'content-type':'application/json'},
      body:JSON.stringify({
        id, direction:'service', documentType:'service_invoice', number:id,
        issuedOn, period:issuedOn.slice(0, 7), grossAmount:'100.25', ...links,
      }),
    }), owner);
    const response = await registerDocument(request);
    return { id, status: response.status, body: await response.json() as {code?:string;error?:string} };
  }
  try {
    for (const [customerId, label] of [[customerA, 'A'], [customerB, 'B']]) {
      await pool.query('INSERT INTO clients(id,owner_id,legal_name,created_at,updated_at) VALUES($1,$2,$3,$4,$4)',
        [customerId, owner, 'Fiscal chain '+label, now]);
    }
    for (const [customerId, proposalId, contractId] of [
      [customerA, proposalA, contractA], [customerB, proposalB, contractB],
    ]) {
      await pool.query(`INSERT INTO proposals
        (id,owner_id,client_id,title,scope,valid_until,total,created_at,updated_at)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8,$8)`,
        [proposalId, owner, customerId, 'Fiscal contract CI', 'Fiscal chain CI', issuedOn, 10025, now]);
      await pool.query(`INSERT INTO contracts
        (id,owner_id,client_id,proposal_id,reference,scope,starts_on,created_at,updated_at)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8,$8)`,
        [contractId, owner, customerId, proposalId, 'FISCAL-CI-'+contractId,
          'Fiscal chain CI', issuedOn, now]);
    }
    await pool.query(`INSERT INTO service_orders
      (id,owner_id,client_id,contract_id,title,client,category,description,created_at)
      VALUES($1,$2,$3,$4,'OS fiscal chain','Fiscal chain A','Serviços','CI',$5)`,
      [orderId, owner, customerA, contractA, now]);
    await pool.query(`INSERT INTO measurements
      (id,order_id,description,amount,created_at)
      VALUES($1,$2,'Medição fiscal CI',10025,$3)`, [measurementId, orderId, now]);
    await pool.query(`INSERT INTO invoices
      (id,measurement_id,order_id,amount,due_date,created_at)
      VALUES($1,$2,$3,10025,$4,$5)`, [invoiceId, measurementId, orderId, issuedOn, now]);
    await pool.query(`INSERT INTO receivables
      (id,invoice_id,amount,due_date,created_at)
      VALUES($1,$2,10025,$3,$4)`, [receivableId, invoiceId, issuedOn, now]);

    const contradictory: Record<string, string>[] = [
      {contractId: contractA, customerId: customerB},
      {billingId: invoiceId, customerId: customerB},
      {receivableId, customerId: customerB},
      {receivableId, contractId: contractB},
      {billingId: invoiceId, contractId: contractB},
    ];
    const rejectedIds: string[] = [];
    for (const links of contradictory) {
      const response = await register(links);
      rejectedIds.push(response.id);
      assert.equal(response.status, 422, 'Conflicting same-owner links: '+JSON.stringify(links));
      assert.equal(response.body.code, 'FISCAL_ORIGIN_NOT_FOUND');
    }
    const noneSaved = await pool.query(
      'SELECT COUNT(*)::int AS n FROM fiscal_documents WHERE id=ANY($1::text[])',
      [rejectedIds],
    );
    assert.equal(noneSaved.rows[0].n, 0, 'Rejected lineage must never persist fiscal records');
    const noneReserved = await pool.query(
      'SELECT COUNT(*)::int AS n FROM business_commands WHERE id=ANY($1::text[])',
      [rejectedIds],
    );
    assert.equal(noneReserved.rows[0].n, 0, 'Failed commands must roll back their idempotency reservation');

    const valid = await register({
      customerId:customerA, contractId:contractA, orderId,
      billingId:invoiceId, receivableId,
    });
    assert.equal(valid.status, 201, JSON.stringify(valid.body));
    const persisted = await pool.query(
      'SELECT customer_id,contract_id,order_id,billing_id,receivable_id FROM fiscal_documents WHERE id=$1',
      [valid.id],
    );
    assert.deepEqual(persisted.rows, [{
      customer_id:customerA, contract_id:contractA, order_id:orderId,
      billing_id:invoiceId, receivable_id:receivableId,
    }]);
  } finally {
    await pool.query('DELETE FROM fiscal_document_events WHERE document_id=ANY($1::text[])', [createdIds]);
    await pool.query('DELETE FROM fiscal_documents WHERE id=ANY($1::text[])', [createdIds]);
    await pool.query('DELETE FROM business_commands WHERE id=ANY($1::text[])', [createdIds]);
    await pool.query('DELETE FROM receivables WHERE id=$1', [receivableId]);
    await pool.query('DELETE FROM invoices WHERE id=$1', [invoiceId]);
    await pool.query('DELETE FROM measurements WHERE id=$1', [measurementId]);
    await pool.query('DELETE FROM service_orders WHERE id=$1', [orderId]);
    await pool.query('DELETE FROM contracts WHERE id=ANY($1::text[])', [[contractA, contractB]]);
    await pool.query('DELETE FROM proposals WHERE id=ANY($1::text[])', [[proposalA, proposalB]]);
    await pool.query('DELETE FROM clients WHERE id=ANY($1::text[])', [[customerA, customerB]]);
  }
});

test('manual fiscal identical retry is HTTP 200, replayed=true and leaves one persisted event', async () => {
  const owner=randomUUID(),id=randomUUID(),now=new Date().toISOString().slice(0,10);
  const payload={id,direction:'service',documentType:'service_invoice',
    number:'CI-REPLAY-'+id.slice(0,20),issuedOn:now,period:now.slice(0,7),
    grossAmount:'300000.00',sourceReference:'CI-MANUAL-REPLAY'};
  const send=(data:unknown)=>registerDocument(setTestIdentity(new Request('http://localhost/api/fiscal/documents',{
    method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(data)}),owner));
  try {
    const first=await send(payload);
    assert.equal(first.status,201,JSON.stringify(await first.clone().json()));
    assert.equal((await first.json() as {replayed:boolean}).replayed,false);
    const again=await send(payload);
    assert.equal(again.status,200);
    assert.equal((await again.json() as {replayed:boolean}).replayed,true);
    const changed=await send({...payload,grossAmount:'300000.01'});
    assert.equal(changed.status,409);
    const docs=await pool.query('SELECT COUNT(*)::int AS n FROM fiscal_documents WHERE id=$1 AND actor_id=$2',[id,owner]);
    const events=await pool.query('SELECT COUNT(*)::int AS n FROM fiscal_document_events WHERE document_id=$1',[id]);
    assert.equal(docs.rows[0].n,1);
    assert.equal(events.rows[0].n,1);
  } finally {
    await pool.query('DELETE FROM fiscal_document_events WHERE document_id=$1',[id]);
    await pool.query('DELETE FROM fiscal_documents WHERE id=$1',[id]);
    await pool.query('DELETE FROM business_commands WHERE id=$1',[id]);
  }
});

test('fiscal page rejects invalid and repeated pagination parameters',async()=>{
  const actor=randomUUID();
  for(const query of ['page=NaN','page=0','page=10001','page=1&page=2',
    'page=1.0','page=1e2','page=01','page=-1','page=Infinity',
    'q=one&q=two','status=registered&status=cancelled',
    'period=2026-12&period=2026-11','unexpected=1','q='+encodeURIComponent('x'.repeat(161))]){
    const response=await listDocuments(setTestIdentity(
      new Request('http://localhost/api/fiscal/documents?'+query),actor));
    assert.equal(response.status,400,query);
  }
});
