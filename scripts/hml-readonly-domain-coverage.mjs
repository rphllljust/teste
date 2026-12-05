#!/usr/bin/env node
/** CISNE Tier 1 — authenticated, read-only domain coverage against staging.
 * Uses independent PostgreSQL queries and genuine signed sessions.
 * No DML, no financial commands, no cross-company mutations, no secrets in logs.
 */
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {Pool} from 'pg';
import {assertApprovedLiveStagingRelease} from './hml-approved-live-release.mjs';
import {inspectHmlWriteGates} from './hml-gate-diagnostics.mjs';

const env=process.env;
const base='https://cisne-web-staging-staging.up.railway.app';
const runId='CISNE-HML-COVERAGE-'+randomUUID().slice(0,8);
const statuses=[];
const sessions={};
const roles=[
 ['ownerA','CISNE_HML_OWNER_A_LOGIN','CISNE_HML_OWNER_A_PASSPHRASE','CISNE_HML_OWNER_A_ACTOR_ID'],
 ['ownerB','CISNE_HML_OWNER_B_LOGIN','CISNE_HML_OWNER_B_PASSPHRASE','CISNE_HML_OWNER_B_ACTOR_ID'],
 ['employee','CISNE_HML_EMPLOYEE_LOGIN','CISNE_HML_EMPLOYEE_PASSPHRASE','CISNE_HML_EMPLOYEE_ACTOR_ID'],
];
const safe=(v)=>String(v).replace(/[a-f0-9]{8}-[a-f0-9-]{27,}/ig,':uuid').slice(0,140);
const step=(name,status,evidence)=>{statuses.push({name,status,evidence});console.log('CISNE_HML_COVERAGE_STEP '+JSON.stringify({runId,name,status,evidence:safe(evidence)}));};
const verify=async(name,fn)=>{try{const message=await fn();step(name,'APROVADO',message);}catch(error){step(name,'REPROVADO',String(error?.message||error));}};
let pool,db;
const sql=async(q,p=[])=>{const result=await db.query(q,p);return result.rows;};
const api=async(role,path,expected=200)=>{
 assert.ok(/^\/api\//.test(path));
 const res=await fetch(base+path,{method:'GET',redirect:'manual',signal:AbortSignal.timeout(20000),headers:{Origin:base,Accept:'application/json',Cookie:sessions[role]?.cookie||''}});
 const body=await res.json().catch(()=>({}));
 assert.equal(res.status,expected,'HTTP '+res.status+' expected '+expected+' at '+path.split('?')[0]);
 return body;
};
const login=async(key,user,pass)=>{
 const res=await fetch(base+'/api/auth/staging-login',{method:'POST',redirect:'manual',signal:AbortSignal.timeout(20000),
  headers:{Origin:base,'Content-Type':'application/json'},body:JSON.stringify({login:user,passphrase:pass})});
 assert.equal(res.status,200,'login HTTP '+res.status);
 const cookie=(res.headers.get('set-cookie')||'').split(';')[0];
 assert.match(cookie,/^__Host-cisne_staging=[A-Za-z0-9_.-]+$/);
 sessions[key]={cookie};
};
try{
 if(env.RAILWAY_ENVIRONMENT_NAME!=='staging'||env.CISNE_STAGING_AUTH_MODE!=='individual'||
    env.CISNE_HML_JOB_CONFIRM!=='STAGING_ONLY_SIGNED_UAT'||env.CISNE_HML_JOB_WRITE==='EXECUTE'||!env.DATABASE_URL)
    throw Error('NO_GO: read-only signed staging guard');
 if(roles.some(r=>r.slice(1).some(x=>!env[x])))throw Error('NO_GO: missing protected credentials');
 // CI-green branch SHA is authoritative; compare it with the live app in every run.
 const verifiedSha=await assertApprovedLiveStagingRelease();
 // Non-mutating diagnosis, with allowlisted variable *names* only.
 // Do not infer write authorization or disclose credential/configuration values.
 console.log('CISNE_HML_WRITE_GATE_DIAGNOSTIC '+JSON.stringify({
  runId,verifiedSha,
  fleet:inspectHmlWriteGates('fleet',env),
  finance:inspectHmlWriteGates('finance',env),
 }));

 pool=new Pool({connectionString:env.DATABASE_URL,max:1,connectionTimeoutMillis:10000});
 db=await pool.connect();
 await db.query('SET default_transaction_read_only = on');
 const settings=await sql('SELECT current_setting($1) AS mode',['default_transaction_read_only']);
 assert.equal(settings[0].mode,'on');
 step('DB_READ_ONLY','APROVADO','staging PostgreSQL read-only session established');
 for(const [role,user,pass,actor] of roles){
  await verify('AUTH_'+role,async()=>{
   await login(role,env[user],env[pass]);
   const who=await api(role,'/api/auth/staging-login');
   assert.equal(who.authenticated,true);
   const matched=await sql('SELECT COUNT(*)::int AS n FROM cisne_login_accounts WHERE actor_id=$1 AND login_handle=$2 AND enabled=TRUE',[env[actor],env[user]]);
   assert.equal(Number(matched[0].n),1);
   return 'signed HTTP session verified against login account';
  });
 }
 const available=roles.filter(r=>sessions[r[0]]);
 for(const [role,,,actor] of available){
  const id=env[actor];
  await verify('PROCUREMENT_LIST_'+role,async()=>{
   const b=await api(role,'/api/procurement');
   const rows=await sql('SELECT COUNT(*)::int AS n FROM supplier_purchase_orders WHERE owner_id=$1',[id]);
   assert.equal(Number(b.total),Number(rows[0].n));
   assert.ok(Array.isArray(b.items));
   return 'supplier orders persisted='+rows[0].n+' API total equals SQL';
  });
  await verify('INVENTORY_LIST_'+role,async()=>{
   const b=await api(role,'/api/inventory');
   assert.ok(Array.isArray(b.items));
   const rows=await sql('SELECT COUNT(*)::int AS n FROM inventory_items WHERE owner_id=$1',[id]);
   assert.ok(Number(rows[0].n)>=b.items.length);
   return 'inventory items SQL count='+rows[0].n+' API page='+b.items.length;
  });
  await verify('PAYABLES_LIST_'+role,async()=>{
   const b=await api(role,'/api/payables');
   const rows=await sql('SELECT COUNT(*)::int AS n FROM payables WHERE actor_id=$1',[id]);
   assert.equal(Number(b.pageInfo?.sourceTotal),Number(rows[0].n));
   return 'AP source total='+rows[0].n+' API reconciled with SQL';
  });
  await verify('PAYMENT_RUN_LIST_'+role,async()=>{
   const b=await api(role,'/api/finance/payment-runs');
   const rows=await sql('SELECT COUNT(*)::int AS n FROM finance_payment_runs WHERE actor_id=$1',[id]);
   assert.equal(Number(b.pageInfo?.total),Number(rows[0].n));
   return 'payment run count='+rows[0].n+' SQL/API consistent';
  });
  await verify('COLLECTION_LIST_'+role,async()=>{
   const b=await api(role,'/api/finance/collections');
   const rows=await sql('SELECT COUNT(*)::int AS n FROM finance_collection_cases WHERE actor_id=$1',[id]);
   assert.equal(Number(b.pageInfo?.total),Number(rows[0].n));
   return 'collection count='+rows[0].n+' SQL/API consistent';
  });
  await verify('ENTERPRISE_INTEGRITY_'+role,async()=>{
   const b=await api(role,'/api/enterprise/transaction-integrity');
   assert.equal(b.readOnly,true);
   assert.ok(Array.isArray(b.findings));
   assert.equal(b.findings.length,16,'all integrity rules must execute');
   const invoiceMismatch=await sql(
     "SELECT COUNT(*)::int AS n FROM invoices i JOIN service_orders o ON o.id=i.order_id LEFT JOIN receivables r ON r.invoice_id=i.id "+
     "WHERE o.owner_id=$1 AND (r.id IS NULL OR r.amount<>i.amount)",[id]);
   const found=b.findings.find(x=>x.code==='INVOICE_RECEIVABLE_MISMATCH');
   assert.equal(Number(found?.affected),Number(invoiceMismatch[0].n),'invoice invariant SQL mismatches API');
   const failures=b.findings.filter(x=>x.severity==='critical'&&x.affected>0);
   if(failures.length)throw Error('critical integrity records: '+failures.map(x=>x.code+'='+x.affected).join(','));
   return '16 PG-backed integrity rules, independent invoice/AR check, warnings='+b.summary?.warningRecords;
  });
  await verify('CHART_ACCOUNTS_'+role,async()=>{
   const b=await api(role,'/api/accounting/accounts');
   const rows=await sql('SELECT COUNT(*)::int AS n FROM chart_accounts WHERE actor_id=$1',[id]);
   assert.ok(Array.isArray(b.items));
   assert.equal(b.items.length,Number(rows[0].n));
   return 'chart accounts='+rows[0].n+' SQL/API consistent';
  });
 }
 await verify('GL_POSTED_ACCOUNT_TOTALS',async()=>{
  const invoice=env.CISNE_HML_RECONCILE_INVOICE_ID;
  if(!/^[0-9a-f-]{36}$/i.test(invoice||''))throw Error('missing prior synthetic invoice reference');
  const lines=await sql(
   'SELECT DISTINCT j.actor_id AS actor,l.account_id AS account FROM accounting_invoice_links il '+
   'JOIN journal_entries j ON j.id=il.journal_id JOIN journal_lines l ON l.entry_id=j.id '+
   'WHERE il.invoice_id=$1 AND j.status=$2 LIMIT 5',[invoice,'posted']);
  assert.ok(lines.length>0,'posted invoice GL absent');
  for(const line of lines){
   const r=roles.find(x=>env[x[3]]===line.actor);
   assert.ok(r,'journal owned by unconfigured actor');
   const b=await api(r[0],'/api/accounting/ledger?accountId='+line.account);
   const sums=await sql(
    "SELECT COALESCE(SUM(l.debit),0)::text AS debit,COALESCE(SUM(l.credit),0)::text AS credit "+
    "FROM journal_lines l JOIN journal_entries j ON j.id=l.entry_id WHERE l.account_id=$1 AND j.actor_id=$2 AND j.status='posted'",
    [line.account,line.actor]);
   assert.equal(b.totals?.debitScaled,sums[0].debit,'ledger debit mismatch');
   assert.equal(b.totals?.creditScaled,sums[0].credit,'ledger credit mismatch');
   assert.ok(b.items?.length>0,'ledger empty despite posted lines');
   const other=roles.find(x=>x[0]!==r[0]);
   const denied=await api(other[0],'/api/accounting/ledger?accountId='+line.account);
   assert.equal(denied.pageInfo?.total,0,'other actor sees foreign ledger account');
  }
  return 'posted GL account balances checked independently, cross-actor read empty';
 });
 await verify('BANK_RECONCILIATION_DETAIL',async()=>{
  const bank=env.CISNE_HML_RECONCILE_BANK_ID;
  if(!/^[0-9a-f-]{36}$/i.test(bank||''))throw Error('missing prior synthetic statement reference');
  const owner=await sql('SELECT actor_id FROM bank_statements WHERE id=$1',[bank]);
  assert.equal(owner.length,1);
  const role=roles.find(x=>env[x[3]]===owner[0].actor_id);
  assert.ok(role,'bank statement actor not among test identities');
  const b=await api(role[0],'/api/bank/statements/'+bank+'?state=matched');
  assert.ok(b.statement,'statement not present');
  const rows=await sql('SELECT COUNT(*)::int AS n FROM bank_statement_lines WHERE statement_id=$1',[bank]);
  assert.ok(Number(rows[0].n)>=1);
  return 'bank statement detail verified; persisted lines='+rows[0].n;
 });

 // #508 live proof: signed API pages must reconstruct the exact owner-scoped
 // PostgreSQL result in deterministic (starts_at,id) order, with no omissions.
 // Do not write fixtures to staging; disclose when its population is too small.
 const ownerA=env.CISNE_HML_OWNER_A_ACTOR_ID;
 const sample=await sql('SELECT starts_at FROM resource_allocations WHERE owner_id=$1 ORDER BY starts_at DESC LIMIT 1',[ownerA]);
 if(!sample.length){
  step('ALLOCATION_PAGING_SIGNED_SQL','NÃO_VERIFICADO','no existing owner-A allocation; 501-row proof remains CI-only');
 }else{
  await verify('ALLOCATION_PAGING_SIGNED_SQL',async()=>{
   const stamp=new Date(sample[0].starts_at);
   assert.ok(Number.isFinite(stamp.getTime()),'invalid persisted allocation start');
   const from=stamp.toISOString().slice(0,10);
   const to=new Date(Date.parse(from+'T00:00:00.000Z')+86400000).toISOString().slice(0,10);
   const begin=from+'T00:00:00.000Z',end=to+'T00:00:00.000Z';
   const path='/api/resources/allocations?from='+from+'&to='+to+'&status=all&resourceType=all';
   const owned=await sql(
    'SELECT a.id FROM resource_allocations a JOIN service_orders o ON o.id=a.order_id AND o.owner_id=a.owner_id '+
    'WHERE a.owner_id=$1 AND a.starts_at<$2 AND a.ends_at>$3 '+
    'ORDER BY a.starts_at ASC,a.id ASC',[ownerA,end,begin]);
   assert.ok(owned.length>0,'no joined owner-A allocation available for positive proof');
   const ids=owned.map(x=>String(x.id));
   const pages=Math.max(2,Math.ceil(ids.length/500));
   assert.ok(pages<=5,'live paging exceeds five-page safety cap; use disposable PostgreSQL');
   const received=[];
   for(let page=1;page<=pages;page++){
    const body=await api('ownerA',path+'&page='+page);
    assert.equal(body.pageInfo?.page,page);
    assert.equal(body.pageInfo?.pageSize,500);
    assert.equal(body.pageInfo?.hasMore,page*500<ids.length);
    assert.equal(body.limited,body.pageInfo?.hasMore);
    assert.equal(body.source,'postgres_owner_scoped_allocations');
    assert.ok(Array.isArray(body.items),'missing allocation items');
    received.push(...body.items.map(x=>String(x.id)));
   }
   assert.deepEqual(received,ids,'owner-A SQL/API page sequence mismatch');
   assert.equal(new Set(received).size,received.length,'duplicate allocation between pages');
   for(const role of ['ownerB','employee']){
    const actor=env[roles.find(r=>r[0]===role)[3]];
    const b=await api(role,path+'&page=1');
    const expected=await sql(
     'SELECT a.id FROM resource_allocations a JOIN service_orders o ON o.id=a.order_id AND o.owner_id=a.owner_id '+
     'WHERE a.owner_id=$1 AND a.starts_at<$2 AND a.ends_at>$3 ORDER BY a.starts_at ASC,a.id ASC LIMIT 500',
     [actor,end,begin]);
    assert.deepEqual(b.items.map(x=>String(x.id)),expected.map(x=>String(x.id)));
    assert.ok(b.items.every(x=>!ids.includes(String(x.id))),'cross-owner allocation leaked');
   }
   await api('ownerA',path+'&page=0',400);
   await api('ownerA',path+'&page=10001',400);
   await api('ownerA',path+'&page=1&page=1',400);
   return 'positive PG rows='+ids.length+' pages='+pages+' exact ordering, ownership, no duplicates; 501+ live='+String(ids.length>500);
  });
 }
 await verify('REJECT_INVALID_FILTERS',async()=>{
  const who=available[0]?.[0];
  assert.ok(who);
  await api(who,'/api/procurement?status=not-a-real-status',400);
  await api(who,'/api/finance/payment-runs?page=0',400);
  await api(who,'/api/finance/collections?status=not-a-real-status',400);
  await api(who,'/api/accounting/ledger?accountId=not-uuid',400);
  return 'four rejected GET filters; no business writes';
 });
 const failed=statuses.filter(x=>x.status==='REPROVADO');
 const unverified=statuses.filter(x=>x.status==='NÃO_VERIFICADO');
 console.log('CISNE_HML_COVERAGE_VERDICT '+JSON.stringify({runId,verifiedSha,
  checks:statuses.length,approved:statuses.length-failed.length-unverified.length,failed:failed.length,unverified:unverified.length,
  result:failed.length?'REPROVADO':unverified.length?'PARCIAL':'APROVADO',readonly:true}));
 if(failed.length)process.exitCode=1;
}catch(error){
 step('PRECONDITION','BLOQUEADO',String(error?.message||error));
 console.log('CISNE_HML_COVERAGE_VERDICT '+JSON.stringify({runId,result:'BLOQUEADO',readonly:true}));
 process.exitCode=1;
}finally{
 if(db){await db.query('RESET default_transaction_read_only').catch(()=>{});db.release();}
 if(pool)await pool.end().catch(()=>{});
}
