import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { GET as listDocuments, POST as registerDocument } from '../../app/api/fiscal/documents/route';
import { GET as listOrigins } from '../../app/api/fiscal/origins/route';
import { GET as manualAssurance } from '../../app/api/fiscal/manual-assurance/route';
import { POST as manualDocumentCommand } from '../../app/api/fiscal/documents/[id]/route';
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

test('manual fiscal assurance proves real internal audit, catches tampered foreign origin, never claims transmission',async()=>{
 const owner=randomUUID(),outsider=randomUUID(),doc=randomUUID(),client=randomUUID();
 const date=new Date().toISOString(),issued=date.slice(0,10),period=issued.slice(0,7);
 const request=(actor:string,url='')=>manualAssurance(setTestIdentity(new Request(
  'http://localhost/api/fiscal/manual-assurance'+url),actor));
 try{
  await pool.query('INSERT INTO clients(id,owner_id,legal_name,created_at,updated_at) VALUES($1,$2,$3,$4,$4)',
   [client,owner,'CI proprietário fiscal',date]);
  await pool.query("INSERT INTO fiscal_documents (id,direction,document_type,number,issued_on,period,customer_id,gross_amount,actor_id,request_hash,correlation_id,created_at,updated_at,status,integration_provider) VALUES ($1,'service','service_invoice',$2,$3,$4,$5,150000,$6,'ci','ci',$7,$7,'registered','manual')",
   [doc,'CI-MANUAL-'+doc.slice(0,8),issued,period,client,owner,date]);
  await pool.query("INSERT INTO fiscal_document_events(id,document_id,action,actor_id,metadata,created_at,correlation_id) VALUES($1,$2,'registered',$3,'{}',$4,'ci')",
   [randomUUID(),doc,owner,date]);
  let r=await request(owner,'?period='+period);
  assert.equal(r.status,200);
  let value=await r.json() as {mode:string;externalFiscalIntegration:string;summary:{total:number;exceptions:number;registeredAmountScaled:string};items:Array<{exception:boolean;exceptionCodes:string[]}>;acceptance:{internalEvidenceReady:boolean;externalAuthorizationVerified:boolean}};
  assert.equal(value.mode,'manual_only');
  assert.equal(value.externalFiscalIntegration,'OUT_OF_SCOPE');
  assert.equal(value.summary.total,1);
  assert.equal(value.summary.exceptions,0);
  assert.equal(value.summary.registeredAmountScaled,'150000');
  assert.equal(value.acceptance.internalEvidenceReady,true);
  assert.equal(value.acceptance.externalAuthorizationVerified,false);
  assert.equal(value.items[0].exception,false);
  assert.equal((await request(outsider,'?period='+period)).status,200);
  assert.equal(((await (await request(outsider,'?period='+period)).json()) as typeof value).summary.total,0);
  await pool.query('UPDATE fiscal_documents SET customer_id=$1 WHERE id=$2',[randomUUID(),doc]);
  r=await request(owner,'?period='+period);
  value=await r.json() as typeof value;
  assert.equal(value.summary.exceptions,1);
  assert.equal(value.acceptance.internalEvidenceReady,false);
  assert.ok(value.items[0].exceptionCodes.includes('CUSTOMER_OWNER_MISMATCH'));
  for(const query of ['?page=0','?pageSize=11','?page=NaN','?period=2026-13']){
   assert.equal((await request(owner,query)).status,400,query);
  }
 }finally{
  await pool.query('DELETE FROM fiscal_document_events WHERE document_id=$1',[doc]);
  await pool.query('DELETE FROM fiscal_documents WHERE id=$1',[doc]);
  await pool.query('DELETE FROM clients WHERE id=$1',[client]);
 }
});

test('manual internal fiscal reversal is real, idempotent, owner-scoped and audited without external action',async()=>{
 const owner=randomUUID(),other=randomUUID(),id=randomUUID(),key=randomUUID();
 const issue=new Date().toISOString().slice(0,10);
 const path='/api/fiscal/documents/'+id;
 const command=(actor:string,body:object)=>manualDocumentCommand(
  setTestIdentity(new Request('http://localhost'+path,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)}),actor),
  {params:Promise.resolve({id})});
 try{
  const created=await registerDocument(setTestIdentity(new Request('http://localhost/api/fiscal/documents',{
   method:'POST',headers:{'content-type':'application/json'},
   body:JSON.stringify({id,direction:'inbound',documentType:'invoice',number:id,issuedOn:issue,period:issue.slice(0,7),supplier:'Fornecedor fictício CI',grossAmount:'45.00'})
  }),owner));
  assert.equal(created.status,201,JSON.stringify(await created.clone().json()));
  assert.equal((await command(other,{command:'reverse',key,reason:'Estorno fora do escopo'})).status,404);
  assert.equal((await command(owner,{command:'reverse',key,reason:'a'})).status,400);
  const body={command:'reverse',key,reason:'Correção interna do lançamento fictício'};
  const reversed=await command(owner,body);
  assert.equal(reversed.status,200,JSON.stringify(await reversed.clone().json()));
  assert.equal(((await reversed.json()) as {resource:{status:string}}).resource.status,'reversed');
  const replay=await command(owner,body);
  assert.equal(replay.status,200);
  assert.equal((await command(owner,{command:'cancel',key:randomUUID(),reason:'Outro ciclo'})).status,409);
  const proof=await pool.query('SELECT status,integration_provider FROM fiscal_documents WHERE id=$1',[id]);
  assert.deepEqual(proof.rows[0],{status:'reversed',integration_provider:'manual'});
  const audit=await pool.query('SELECT action,metadata FROM fiscal_document_events WHERE document_id=$1 ORDER BY created_at,id',[id]);
  assert.equal(audit.rowCount,2);
  assert.deepEqual(new Set(audit.rows.map(x=>x.action)),new Set(['registered','reversed']));
  assert.equal((audit.rows.find(x=>x.action==='reversed')?.metadata as string).includes('scope'),true);
  const verified=await manualAssurance(setTestIdentity(new Request('http://localhost/api/fiscal/manual-assurance?period='+issue.slice(0,7)),owner));
  assert.equal(verified.status,200);
  const report=await verified.json() as {summary:{total:number;reversed:number;exceptions:number}};
  assert.equal(report.summary.total,1);
  assert.equal(report.summary.reversed,1);
  assert.equal(report.summary.exceptions,0);
 }finally{
  await pool.query('DELETE FROM fiscal_document_events WHERE document_id=$1',[id]);
  await pool.query('DELETE FROM fiscal_documents WHERE id=$1',[id]);
  await pool.query('DELETE FROM business_commands WHERE id=ANY($1::text[])',[[id,key]]);
 }
});
