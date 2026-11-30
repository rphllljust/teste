import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { GET as listDocuments, POST as registerDocument } from '../../app/api/fiscal/documents/route';
import { GET as listOrigins } from '../../app/api/fiscal/origins/route';
import { closeDatabase } from '../../db/raw';
import { setTestIdentity } from '../../lib/api/test-identity.mjs';

if (process.env.NODE_ENV !== 'test' || !process.env.DATABASE_URL) {
  throw new Error('Fiscal integration tests require NODE_ENV=test and DATABASE_URL');
}

const pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 2 });
after(async () => { await closeDatabase(); await pool.end(); });

test('fiscal registration resolves persisted UUIDs and enforces source ownership and type', async () => {
  const owner = randomUUID(), other = randomUUID();
  const customerId = randomUUID(), orderId = randomUUID(), foreignOrderId = randomUUID();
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
      'INSERT INTO clients(id,owner_id,legal_name,created_at,updated_at) VALUES($1,$2,$3,$4,$4)',
      [customerId, owner, 'Cliente fiscal CI', now],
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

    const created = await register({ orderId: ` ${orderId.toUpperCase()} `, customerId });
    assert.equal(created.status, 201, JSON.stringify(created.body));
    const saved = await pool.query(
      'SELECT id,order_id,customer_id,integration_provider FROM fiscal_documents WHERE id=ANY($1::text[])',
      [documentIds],
    );
    assert.deepEqual(saved.rows, [{ id: created.id, order_id: orderId, customer_id: customerId, integration_provider: 'manual' }]);
    const originsFor=async(actor:string,query='')=>{
      const response=await listOrigins(setTestIdentity(new Request(
        'http://localhost/api/fiscal/origins'+query),actor));
      return {status:response.status,body:await response.json() as {
        clients:Array<{id:string}>;orders:Array<{id:string}>;invoices:unknown[];
        pageInfo:{page:number;pageSize:number;hasMore:boolean};code?:string;
      }};
    };
    const firstOrigin=await originsFor(owner,'?q='+encodeURIComponent(orderId)+'&page=1');
    assert.equal(firstOrigin.status,200);
    assert.equal(firstOrigin.body.orders.length,1);
    assert.equal(firstOrigin.body.orders[0]?.id,orderId);
    assert.equal(firstOrigin.body.pageInfo.hasMore,false);
    const originNext=await originsFor(owner,'?q='+encodeURIComponent(orderId)+'&page=2');
    assert.equal(originNext.status,200);
    assert.equal(originNext.body.orders.length,0);
    assert.equal((await originsFor(other,'?q='+encodeURIComponent(orderId))).body.orders.length,0);
    assert.equal((await originsFor(owner,'?page=NaN')).status,400);
    assert.equal((await originsFor(owner,'?page=10001')).status,400);
    assert.equal((await originsFor(owner,'?q='+('x'.repeat(121)))).status,400);
    const listFor=async(actor:string,query='')=>{
      const response=await listDocuments(setTestIdentity(new Request(
       'http://localhost/api/fiscal/documents'+query),actor));
      return {status:response.status,body:await response.json() as {
       items:Array<{id:string}>;pageInfo:{page:number;pageSize:number;total:number;hasMore:boolean};
       code?:string;
      }};
    };
    const list=await listFor(owner,'?page=1&pageSize=25');
    assert.equal(list.status,200);
    assert.equal(list.body.pageInfo.total,1);
    assert.equal(list.body.pageInfo.hasMore,false);
    assert.equal(list.body.items[0]?.id,created.id);
    const search=await listFor(owner,'?q='+encodeURIComponent(created.id));
    assert.equal(search.status,200);
    assert.equal(search.body.pageInfo.total,1);
    const next=await listFor(owner,'?page=2&pageSize=25');
    assert.equal(next.status,200);
    assert.equal(next.body.pageInfo.total,1);
    assert.equal(next.body.items.length,0);
    const isolation=await listFor(other,'?page=1&pageSize=25');
    assert.equal(isolation.status,200);
    assert.equal(isolation.body.pageInfo.total,0);
    for(const invalid of ['?page=NaN','?page=-1','?page=1.5','?pageSize=0',
      '?pageSize=999','?q='+('x'.repeat(161))]){
      const bad=await listFor(owner,invalid);
      assert.equal(bad.status,400,'invalid fiscal filter must be rejected: '+invalid.slice(0,40));
    }
  } finally {
    await pool.query('DELETE FROM fiscal_document_events WHERE document_id=ANY($1::text[])', [documentIds]);
    await pool.query('DELETE FROM fiscal_documents WHERE id=ANY($1::text[])', [documentIds]);
    await pool.query('DELETE FROM business_commands WHERE id=ANY($1::text[])', [documentIds]);
    await pool.query('DELETE FROM service_orders WHERE id=ANY($1::text[])', [[orderId, foreignOrderId]]);
    await pool.query('DELETE FROM clients WHERE id=$1', [customerId]);
  }
});
