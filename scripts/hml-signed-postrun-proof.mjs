#!/usr/bin/env node
/**
 * One-off POSTRUN independent staging SQL and dual-tenant access verifier.
 * Existing invoice/receivable/GL are READ ONLY.
 * Optional creation of a synthetic second tenant uses only the signed ERP API.
 */
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {Pool} from 'pg';
const env=process.env;
const base='https://cisne-web-staging-staging.up.railway.app';
const runId='CISNE-HML-POSTRUN-'+randomUUID().slice(0,8);
const marker=env.CISNE_HML_RECONCILE_SOURCE_RUN||'';
const ids={
 invoice:env.CISNE_HML_RECONCILE_INVOICE_ID,
 settlement:env.CISNE_HML_RECONCILE_SETTLEMENT_ID,
 bank:env.CISNE_HML_RECONCILE_BANK_ID,
};
const fail=(msg)=>{throw Error('NO_GO:'+msg)};
const log=(stage,status,info='')=>console.log('CISNE_HML_POSTRUN_STEP '+JSON.stringify({runId,sourceRun:marker,stage,status,info}));
let pool,db;
async function query(text,params=[]){return (await db.query(text,params)).rows;}
async function signed(key,method,path,body,expected){
 const response=await fetch(base+path,{method,redirect:'manual',signal:AbortSignal.timeout(20000),
  headers:{Origin:base,'Content-Type':'application/json',Cookie:sessions[key]?.cookie||''},
  ...(body?{body:JSON.stringify(body)}:{})});
 const json=await response.json().catch(()=>({}));
 if(response.status!==expected)throw Error('HTTP_'+response.status+'_EXPECTED_'+expected+'_PATH_'+path.replace(/[a-f0-9-]{36}/g,':id'));
 return {json,response};
}
const sessions={};
async function login(key,handle,pass){
 const response=await fetch(base+'/api/auth/staging-login',{method:'POST',headers:{'Content-Type':'application/json',Origin:base},
   body:JSON.stringify({login:handle,passphrase:pass}),signal:AbortSignal.timeout(20000)});
 if(response.status!==200)fail('LOGIN_'+key+'_HTTP_'+response.status);
 const cookie=(response.headers.get('set-cookie')||'').split(';')[0];
 if(!/^__Host-cisne_staging=[A-Za-z0-9_.-]+$/.test(cookie))fail('SESSION_'+key);
 sessions[key]={cookie};
}
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
let failure=false;
try{
 if(env.RAILWAY_ENVIRONMENT_NAME!=='staging'||env.CISNE_STAGING_AUTH_MODE!=='individual'||
   env.CISNE_HML_JOB_CONFIRM!=='STAGING_ONLY_SIGNED_UAT'||env.CISNE_HML_JOB_WRITE!=='VERIFY_ONLY')
  fail('UNSAFE_EXECUTION_ENV');
 if(marker!=='CISNE-HML-20261204-e0e5f5ba'||!Object.values(ids).every(x=>uuid.test(x||'')))
  fail('UNTRUSTED_DOCUMENT_IDS');
 pool=new Pool({connectionString:env.DATABASE_URL,max:1,connectionTimeoutMillis:10000});db=await pool.connect();
 await db.query('SET default_transaction_read_only = on');
 const roles=[
  ['ownerA',env.CISNE_HML_OWNER_A_LOGIN,env.CISNE_HML_OWNER_A_PASSPHRASE,env.CISNE_HML_OWNER_A_ACTOR_ID],
  ['ownerB',env.CISNE_HML_OWNER_B_LOGIN,env.CISNE_HML_OWNER_B_PASSPHRASE,env.CISNE_HML_OWNER_B_ACTOR_ID],
  ['employee',env.CISNE_HML_EMPLOYEE_LOGIN,env.CISNE_HML_EMPLOYEE_PASSPHRASE,env.CISNE_HML_EMPLOYEE_ACTOR_ID],
 ];
 if(roles.some(r=>r.some(x=>!x))||new Set(roles.map(r=>r[3])).size!==3)fail('PERSONAS');
 for(const [key,handle,pass] of roles)await login(key,handle,pass);
 log('THREE_PERSONA_AUTH','APROVADO');
 const proof=await query(
  "SELECT i.id AS invoice_id,i.amount AS invoiced,r.id AS receivable_id,r.amount AS receivable_amount,"+
  "s.id AS settlement_id,s.amount AS settled_amount,ar.journal_id AS invoice_journal,"+
  "sl.journal_id AS settlement_journal,j1.status AS invoice_gl_status,j2.status AS cash_gl_status "+
  "FROM invoices i JOIN receivables r ON r.invoice_id=i.id "+
  "JOIN receivable_settlements s ON s.receivable_id=r.id AND s.kind='receipt' "+
  "JOIN accounting_invoice_links ar ON ar.invoice_id=i.id "+
  "JOIN accounting_settlement_links sl ON sl.settlement_id=s.id AND sl.kind='receipt' "+
  "JOIN journal_entries j1 ON j1.id=ar.journal_id "+
  "JOIN journal_entries j2 ON j2.id=sl.journal_id "+
  "WHERE i.id=$1 AND s.id=$2",
  [ids.invoice,ids.settlement]);
 assert.equal(proof.length,1,'unique billing/settlement/GL lineage');
 const row=proof[0],expected=2990000n;
 assert.equal(BigInt(row.invoiced),expected);
 assert.equal(BigInt(row.receivable_amount),expected);
 assert.equal(BigInt(row.settled_amount),expected);
 assert.equal(row.invoice_gl_status,'posted');assert.equal(row.cash_gl_status,'posted');
 assert.notEqual(row.invoice_journal,row.settlement_journal);
 log('INVOICE_AR_RECEIPT_LINEAGE','APROVADO','2990000 internally scaled units, 1 invoice, 1 receipt, 2 posted journals');
 const journals=await query(
  'SELECT entry_id,SUM(debit)::text AS debit,SUM(credit)::text AS credit,COUNT(*)::int AS lines '+
  'FROM journal_lines WHERE entry_id=ANY($1::text[]) GROUP BY entry_id',
  [[row.invoice_journal,row.settlement_journal]]);
 assert.equal(journals.length,2,'both journals have real lines');
 for(const j of journals){
  assert.ok(BigInt(j.debit)>0n,'nonzero accounting');
  assert.equal(BigInt(j.debit),BigInt(j.credit),'balanced posting');
  assert.equal(BigInt(j.debit),expected,'full amount in both journals');
 }
 log('BALANCED_GL_TWO_JOURNALS','APROVADO',JSON.stringify(journals.map(x=>({journalId:x.entry_id,debited:x.debit,credited:x.credit,lines:x.lines}))));
 const bank=await query(
  "SELECT m.receipt_id,bl.amount FROM bank_statement_lines bl "+
  "JOIN bank_reconciliation_events m ON m.line_id=bl.id AND m.kind='match' "+
  "WHERE bl.statement_id=$1",
  [ids.bank]);
 assert.equal(bank.length,1);assert.equal(bank[0].receipt_id,ids.settlement);
 assert.equal(BigInt(bank[0].amount),expected);
 log('BANK_RECEIPT_MATCH','APROVADO','statement line and receipt persisted, equal amount');
 const extra=await query(
  "SELECT p.id AS proposal_id,ct.id AS contract_id,o.id AS order_id,n.id AS need_id "+
  "FROM invoices i JOIN measurements m ON m.id=i.measurement_id "+
  "JOIN service_orders o ON o.id=m.order_id JOIN svc_needs n ON n.order_id=o.id "+
  "JOIN svc_commercial_source_links l ON l.need_id=n.id AND l.source_type='contract' "+
  "JOIN contracts ct ON ct.id=l.source_id JOIN proposals p ON p.id=ct.proposal_id "+
  "WHERE i.id=$1",
  [ids.invoice]);
 assert.equal(extra.length,1);log('CRM_TO_GL_NATIVE_LINEAGE','APROVADO','same contract, service need, order, measurement and invoice in PostgreSQL');
 if(env.CISNE_HML_CROSS_TENANT_TEST!=='AUTHORIZED_CREATE')
  log('CROSS_TENANT_ACCESS','NÃO VERIFICADO','explicit authorized second tenant write gate missing');
 else{
  const existingTenant=env.CISNE_HML_SECOND_TENANT_ID||'';
  if(existingTenant&&!uuid.test(existingTenant))fail('INVALID_SECOND_TENANT_ID');
  const tenantId=existingTenant||randomUUID(),slug='cisne-hml-second-'+randomUUID().slice(0,8);
  if(!existingTenant)
    await signed('ownerB','POST','/api/enterprise/tenants',{id:tenantId,commandKey:randomUUID(),slug,name:'CISNE HML Segunda Empresa '+runId},201);
  const roleRows=await query('SELECT actor_id,role FROM enterprise_tenant_memberships WHERE tenant_id=$1',[tenantId]);
  assert.equal(roleRows.length,1);assert.equal(roleRows[0].actor_id,env.CISNE_HML_OWNER_B_ACTOR_ID);
  assert.equal(roleRows[0].role,'owner');
  const ownerAccess=await signed('ownerB','GET','/api/enterprise/tenants/'+tenantId+'/members',undefined,200);
  assert.equal(ownerAccess.json.items.length,1);
  await signed('ownerA','GET','/api/enterprise/tenants/'+tenantId+'/members',undefined,404);
  await signed('employee','GET','/api/enterprise/tenants/'+tenantId+'/service-needs',undefined,404);
  const crossNeedId=randomUUID();
  await signed('ownerA','POST','/api/enterprise/tenants/'+tenantId+'/service-needs',{
    id:crossNeedId,commandKey:randomUUID(),channel:'contract',originRef:runId,
    clientName:'Cliente ficticio sem autorizacao',contactName:'Contato ficticio',
    contactEmail:null,serviceDescription:'Tentativa negada de outro controlador',
    location:'Homologacao',requestedDate:'2026-12-10',priority:'normal'
  },404);
  const deniedNeed=await query('SELECT count(*)::int AS n FROM svc_needs WHERE tenant_id=$1 AND id=$2',[tenantId,crossNeedId]);
  assert.equal(Number(deniedNeed[0].n),0,'no unauthorized cross-company SQL rows');
  log('CROSS_TENANT_WRITE_DENIED','APROVADO','signed ownerA POST denied 404; zero rows in tenantB');
  const receivableId=env.CISNE_HML_RECONCILE_RECEIVABLE_ID;
  if(!uuid.test(receivableId||''))fail('MISSING_RECEIVABLE_ID');
  const employeeCash={
    receivableId,amount:'2990000',effectiveDate:new Date().toISOString().slice(0,10),
    reference:'TENTATIVA FINANCEIRA NAO AUTORIZADA '+runId,commandKey:randomUUID()
  };
  await signed('employee','POST','/api/finance/receivables/settlements',employeeCash,404);
  const after=await query('SELECT count(*)::int AS n FROM receivable_settlements WHERE receivable_id=$1',[receivableId]);
  assert.equal(Number(after[0].n),1,'no unauthorized employee cash settlement');
  log('FINANCE_EMPLOYEE_DENIAL','APROVADO','signed employee receipt denied 404, SQL still one settlement');
  log('CROSS_TENANT_ACCESS','APROVADO','second tenant owner controls verified; cross-company read/write denied');
  console.log('CISNE_HML_SECOND_TENANT '+JSON.stringify({runId,tenantId,sourceRun:marker}));
 }
 console.log('CISNE_HML_POSTRUN_VERDICT '+JSON.stringify({runId,sourceRun:marker,status:'APROVADO',referenceSha:env.CISNE_HML_EXPECT_SHA||'',sourceInvoice:ids.invoice,sourceSettlement:ids.settlement}));
}catch(e){
 failure=true;log('POSTRUN_VERIFICATION','REPROVADO',String(e.message).slice(0,190));
 console.error('CISNE_HML_POSTRUN_VERDICT '+JSON.stringify({runId,sourceRun:marker,status:'REPROVADO'}));
}finally{
 if(db){await db.query('RESET default_transaction_read_only').catch(()=>{});db.release();}
 if(pool)await pool.end().catch(()=>{});
 if(failure)process.exitCode=1;
}
