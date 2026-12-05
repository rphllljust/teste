#!/usr/bin/env node
/**
 * CISNE HML — real signed HTTP read-only acceptance.
 * ONLY executes against the immutable Railway Staging origin.
 * No browser, SQL, business writes, credential disclosure, external redirects or database mutations.
 * POST is exclusively allowed for the existing personal staging login.
 */
export const HML_ORIGIN = 'https://cisne-web-staging-staging.up.railway.app';
export const HML_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
/** Canonical codes from the deployed 26-stage PostgreSQL service enterprise journey contract. */
export const HML_JOURNEY_STAGE_CODES=Object.freeze([
 'NEED_REGISTERED','OWNER_DECISION','PRICING_TERMS','NATIVE_SOURCE','ORDER_CONVERTED',
 'ORDER_AUTHORIZED','PLAN_REVISED','SKUS_MAPPED','PO_ALLOCATIONS','STOCK_RESERVED',
 'CAPACITY_ALLOCATED','EMPLOYEE_RECEIVED','EXECUTION_STARTED','TIMESHEETS_REVIEWED',
 'QUALITY_CLEARED','WORK_REPORT_ACCEPTED','CANONICAL_OS_COMPLETED','MEASUREMENT_VERIFIED',
 'INVOICE_RECEIVABLE','MANUAL_FISCAL_REFERENCE','REVENUE_GL','RECEIPTS_POSTED',
 'BANK_MATCH','RECEIVABLE_SETTLED','COST_ALLOCATION','REAL_UAT_SIGNOFF',
]);
const optionalStages=new Set(['SKUS_MAPPED','PO_ALLOCATIONS','STOCK_RESERVED','COST_ALLOCATION']);
const dependencies=Object.freeze([
 ['ORDER_AUTHORIZED','ORDER_CONVERTED'],
 ['EMPLOYEE_RECEIVED','ORDER_AUTHORIZED'],
 ['EXECUTION_STARTED','EMPLOYEE_RECEIVED'],
 ['CANONICAL_OS_COMPLETED','EXECUTION_STARTED'],
 ['MEASUREMENT_VERIFIED','CANONICAL_OS_COMPLETED'],
 ['INVOICE_RECEIVABLE','MEASUREMENT_VERIFIED'],
 ['REVENUE_GL','INVOICE_RECEIVABLE'],
 ['RECEIPTS_POSTED','INVOICE_RECEIVABLE'],
 ['BANK_MATCH','RECEIPTS_POSTED'],
 ['RECEIVABLE_SETTLED','RECEIPTS_POSTED'],
]);
/** Reject fabricated, shuffled or contradictory journeys, not just a set of 26 rows. */
export function validateHmlJourneyEnvelope(response,needId){
 const b=response?.body,steps=b?.steps;
 if(response?.status!==200||b?.readOnly!==true||b.needId!==needId||
  b.source!=='postgres_tenant_owner_scoped_26_stage_live_journey'||
  b.goDecision!=='PENDING_HUMAN_ACCEPTANCE'||!Array.isArray(steps)||
  steps.length!==HML_JOURNEY_STAGE_CODES.length)return false;
 for(let i=0;i<steps.length;i++){
  const s=steps[i],code=HML_JOURNEY_STAGE_CODES[i];
  if(!s||s.number!==i+1||s.code!==code||
   typeof s.domain!=='string'||!s.domain.trim()||
   typeof s.label!=='string'||!s.label.trim()||
   typeof s.detail!=='string'||!s.detail.trim()||
   !['VERIFIED','PENDING','NOT_APPLICABLE'].includes(s.state)||
   (s.state==='NOT_APPLICABLE'&&!optionalStages.has(code)))
   return false;
 }
 const states=new Map(steps.map(s=>[s.code,s.state]));
 if(states.get('REAL_UAT_SIGNOFF')!=='PENDING')return false;
 if(states.get('ORDER_CONVERTED')==='VERIFIED'&&!validId(b.orderId))return false;
 for(const [child,parent] of dependencies){
  if(states.get(child)==='VERIFIED'&&states.get(parent)!=='VERIFIED')return false;
 }
 const necessary=steps.filter(s=>s.state!=='NOT_APPLICABLE');
 const verified=necessary.filter(s=>s.state==='VERIFIED');
 return b.summary?.total===26&&b.summary.required===necessary.length&&
  b.summary.verified===verified.length&&
  b.summary.pending===necessary.length-verified.length&&
  b.summary.notApplicable===26-necessary.length&&
  Number.isSafeInteger(b.summary.pending)&&b.summary.pending>=1;
}
export const HML_ROLES = Object.freeze([
  { name: 'ownerA', role: 'owner', login: 'CISNE_HML_OWNER_A_LOGIN', password: 'CISNE_HML_OWNER_A_PASSPHRASE' },
  { name: 'ownerB', role: 'owner', login: 'CISNE_HML_OWNER_B_LOGIN', password: 'CISNE_HML_OWNER_B_PASSPHRASE' },
  { name: 'employee', role: 'operator', login: 'CISNE_HML_EMPLOYEE_LOGIN', password: 'CISNE_HML_EMPLOYEE_PASSPHRASE' },
]);

// Explicit, read-only endpoints. Do NOT dynamically derive paths from response values
// except UUID-validated enterprise and service need IDs.
const allocationFrom=new Date().toISOString().slice(0,10);
const allocationTo=new Date(Date.now()+7*86400000).toISOString().slice(0,10);
export const HML_OWNER_DOMAINS = Object.freeze([
  ['crm', '/api/crm', 'crm'],
  ['clients', '/api/clients', 'items'],
  ['proposals', '/api/proposals', 'items'],
  ['contracts', '/api/contracts', 'items'],
  ['orders', '/api/orders', 'orders'],
  ['enterprise-operations', '/api/enterprise/operations', 'json'],
  ['measurements', '/api/operation?kind=measurements', 'json'],
  ['inventory', '/api/inventory', 'items'],
  ['procurement', '/api/procurement', 'items'],
  ['purchase-orders', '/api/purchase-orders', 'json'],
  ['payables', '/api/payables', 'items'],
  ['payment-runs', '/api/finance/payment-runs', 'items'],
  ['collections', '/api/finance/collections', 'items'],
  ['finance-workspace', '/api/finance/workspace', 'metrics'],
  ['finance-billing', '/api/finance/billing', 'json'],
  ['receivables-aging', '/api/finance/aging', 'json'],
  ['bank-statements', '/api/bank/statements', 'json'],
  ['accounting-accounts', '/api/accounting/accounts', 'items'],
  ['accounting-ledger', '/api/accounting/ledger', 'json'],
  ['accounting-journals', '/api/accounting/journals', 'json'],
  ['accounting-reconciliation', '/api/accounting/reconciliation', 'json'],
  ['fiscal-manual', '/api/fiscal/documents', 'json'],
  ['resource-allocations', `/api/resources/allocations?from=${allocationFrom}&to=${allocationTo}`, 'items'],
  ['professionals', '/api/professionals', 'json'],
  ['assets', '/api/assets', 'json'],
  ['treasury', '/api/treasury', 'json'],
  ['mrp', '/api/mrp', 'json'],
  ['integrity', '/api/enterprise/transaction-integrity', 'integrity'],
  ['procure-to-pay', '/api/enterprise/procure-to-pay/portfolio', 'json'],
  ['workflow-approvals', '/api/workflow/approvals', 'json'],
]);

class GateError extends Error {
  constructor(code) { super(code); this.name='GateError'; this.code=code; }
}
function requireGate(condition,code) { if(!condition)throw new GateError(code); }
const validId=v=>typeof v==='string'&&HML_UUID.test(v);
const requiredSecret=(env,key,n)=>typeof env[key]==='string'&&env[key].length>=n;
const getItems=b=>Array.isArray(b?.items)?b.items:null;
const safeNumber=x=>typeof x==='number'&&Number.isSafeInteger(x)&&x>=0?x:null;
const unique=xs=>[...new Set(xs)];
const ids=xs=>new Set(xs.map(x=>x?.id).filter(validId));
const intersection=(a,b)=>[...a].filter(x=>b.has(x));
const asNeedId=x=>validId(x?.needId)?x.needId:validId(x?.id)?x.id:null;

// Information exported from this module is deliberately restricted to status, domain and counts.
function evaluateDomain(shape,body){
  if(!body||typeof body!=='object'||Array.isArray(body))return {result:'REPROVADO',count:null,why:'NON_OBJECT_JSON'};
  if(shape==='json')return {result:'APROVADO',count:null};
  if(shape==='orders'){
    const rows=body.orders,paging=body.pageInfo;
    const valid=Array.isArray(rows)&&!!paging&&Number.isSafeInteger(paging.total)&&
      paging.total>=rows.length&&paging.page===1&&
      Number.isSafeInteger(paging.limit)&&paging.limit>0&&
      typeof paging.hasMore==='boolean'&&
      rows.every(row=>validId(row?.id)&&typeof row.status==='string'&&!!row.status);
    return {result:valid?'APROVADO':'REPROVADO',count:valid?rows.length:null,why:valid?undefined:'ORDER_PAGE_INVALID'};
  }
  if(shape==='crm'){
    const leads=body.leads;
    const opportunities=body.opportunities;
    const items=body.items;
    if(!Array.isArray(leads)&&!Array.isArray(opportunities)&&!Array.isArray(items))
      return {result:'REPROVADO',count:null,why:'CRM_COLLECTION_MISSING'};
    return {result:'APROVADO',count:[leads,opportunities,items].filter(Array.isArray).reduce((n,a)=>n+a.length,0)};
  }
  if(shape==='metrics'){
    const expected=['receivables.outstanding','receivables.overdue','payables.outstanding','payables.overdue'];
    const ok=Array.isArray(body.metrics)&&body.metrics.length===4&&
      expected.every(id=>body.metrics.some(m=>m.metricId===id&&m.status==='available'&&
        Number.isSafeInteger(m.count)&&m.count>=0&&typeof m.value==='string'&&/^-?\d+(?:\.\d+)?$/.test(m.value)));
    return {result:ok?'APROVADO':'REPROVADO',count:ok?4:null,why:'METRICS_SHAPE'};
  }
  if(shape==='integrity'){
    const valid=body.readOnly===true&&Array.isArray(body.findings)&&
      ['CRITICAL_GAPS','WARNINGS_OPEN','NO_DETECTED_MISMATCHES'].includes(body.status);
    return {result:!valid?'REPROVADO':body.status==='NO_DETECTED_MISMATCHES'?'APROVADO':'BLOQUEADO',
      count:Array.isArray(body.findings)?body.findings.length:null,why:'INTEGRITY_FINDINGS'};
  }
  const items=getItems(body);
  if(!items)return {result:'REPROVADO',count:null,why:'ITEMS_SHAPE'};
  const total=safeNumber(body.total??body.pageInfo?.total??body.pageInfo?.sourceTotal);
  if(total!==null&&total<items.length)return {result:'REPROVADO',count:items.length,why:'INCONSISTENT_PAGINATION'};
  return {result:'APROVADO',count:items.length};
}
export { evaluateDomain };

export async function runHmlSignedReadOnly({env=process.env,fetcher=fetch,emit=console.log}={}){
  const reports=[];
  const report=(area,result,status=null,count=null)=>{
    const row={area,result,...(status===null?{}:{status}),...(count===null?{}:{count})};
    reports.push(row);
    emit('CISNE_HML_REAL_CHECK '+JSON.stringify(row));
  };
  const finish=(result,code)=>{
    const summary={result,checks:reports.length,approved:reports.filter(r=>r.result==='APROVADO').length,
      blocked:reports.filter(r=>r.result==='BLOQUEADO').length,failed:reports.filter(r=>r.result==='REPROVADO').length,
      authenticatedRoles:reports.filter(r=>r.area.endsWith('/session')&&r.result==='APROVADO').length,
      businessMutations:0,mode:'SIGNED_READ_ONLY_HTTP',
      ...(code?{code}:{})};
    emit('CISNE_HML_REAL_VERDICT '+JSON.stringify(summary));
    return {summary,reports};
  };
  const http=async(path,opts={})=>{
    requireGate(/^\/(?:api\/|staging-login)/.test(path)&&!path.includes('//'),'PATH_NOT_ALLOWED');
    const url=new URL(path,HML_ORIGIN);
    requireGate(url.origin===HML_ORIGIN&&url.protocol==='https:','ORIGIN_NOT_ALLOWED');
    const response=await fetcher(url.href,{
      method:opts.method||'GET',redirect:'manual',cache:'no-store',
      signal:AbortSignal.timeout(20000),
      headers:{Accept:'application/json',...(opts.cookie?{Cookie:opts.cookie}:{}),
        ...(opts.method==='POST'?{Origin:HML_ORIGIN,'Content-Type':'application/json'}:{})},
      ...(opts.method==='POST'?{body:opts.body}:{}),
    });
    const ctype=response.headers.get('content-type')||'';
    let body=null;
    if(ctype.includes('json'))body=await response.json().catch(()=>null);
    return {status:response.status,body,headers:response.headers};
  };
  try{
    requireGate(env.RAILWAY_ENVIRONMENT_NAME==='staging','NOT_RAILWAY_STAGING');
    requireGate(env.CISNE_STAGING_AUTH_MODE==='individual','NOT_INDIVIDUAL_STAGING');
    requireGate(env.CISNE_HML_JOB_CONFIRM==='STAGING_ONLY_SIGNED_UAT','EXPLICIT_READ_ONLY_CONFIRM_REQUIRED');
    requireGate(/^[0-9a-f]{40}$/i.test(env.CISNE_HML_EXPECT_SHA||''),'DEPLOYED_SHA_REQUIRED');
    requireGate(HML_ROLES.every(r=>requiredSecret(env,r.login,3)&&requiredSecret(env,r.password,32)),
      'PROTECTED_PERSONAL_CREDENTIALS_MISSING');
    requireGate(unique(HML_ROLES.map(r=>env[r.login])).length===3,'PERSONAL_LOGINS_NOT_DISTINCT');

    const ready=await http('/api/health/ready');
    requireGate(ready.status===200&&ready.body?.ready===true,'STAGING_NOT_READY');
    requireGate(ready.body.deploymentSha===env.CISNE_HML_EXPECT_SHA.toLowerCase(),'DEPLOYMENT_SHA_MISMATCH');
    report('deployed-release','APROVADO',200);
    const policy=await http('/api/auth/staging-login');
    requireGate(policy.status===200&&policy.body?.authMode==='individual'&&policy.body.configured===true,
      'PERSONAL_AUTH_UNAVAILABLE');
    report('personal-auth-policy','APROVADO',200);

    const sessions={};
    for(const r of HML_ROLES){
      const payload=JSON.stringify({login:env[r.login],passphrase:env[r.password]});
      const login=await http('/api/auth/staging-login',{method:'POST',body:payload});
      requireGate(login.status===200,'PERSONAL_LOGIN_DENIED_'+r.name);
      const setCookie=login.headers.get('set-cookie')||'';
      const cookie=setCookie.split(';')[0];
      requireGate(/^__Host-cisne_staging=[A-Za-z0-9_.-]+$/.test(cookie),'SIGNED_COOKIE_MISSING_'+r.name);
      requireGate(/;\s*HttpOnly\b/i.test(setCookie)&&/;\s*Secure\b/i.test(setCookie),
        'SIGNED_COOKIE_FLAGS_MISSING_'+r.name);
      const token=cookie.split('=')[1],parts=token.split('.');
      requireGate(parts.length===2,'INVALID_PERSONAL_COOKIE_'+r.name);
      let claims;
      try{claims=JSON.parse(Buffer.from(parts[0],'base64url').toString('utf8'));}
      catch{throw new GateError('INVALID_PERSONAL_CLAIMS_'+r.name);}
      requireGate(claims?.v===2&&claims?.aud==='cisne-staging-personal'&&
        typeof claims.sub==='string'&&claims.sub.length>=8,'NOT_PERSONAL_SESSION_'+r.name);
      const check=await http('/api/auth/staging-login',{cookie});
      requireGate(check.status===200&&check.body?.authenticated===true,'SIGNED_SESSION_REJECTED_'+r.name);
      sessions[r.name]={cookie,subject:claims.sub};
      report(r.name+'/session','APROVADO',200);
    }
    requireGate(unique(Object.values(sessions).map(x=>x.subject)).length===3,'SESSIONS_NOT_INDEPENDENT');
    report('distinct-actor-isolation','APROVADO',200);

    const memberships={};
    for(const r of HML_ROLES){
      const res=await http('/api/enterprise/tenants',{cookie:sessions[r.name].cookie});
      requireGate(res.status===200&&Array.isArray(res.body?.items),'TENANT_MEMBERSHIP_UNAVAILABLE_'+r.name);
      memberships[r.name]=res.body.items.filter(x=>validId(x.id)&&x.role===r.role&&x.status==='active');
      report(r.name+'/membership',memberships[r.name].length?'APROVADO':'BLOQUEADO',200,memberships[r.name].length);
    }
    const eligible=intersection(intersection(ids(memberships.ownerA),ids(memberships.ownerB)),ids(memberships.employee));
    const selected=env.CISNE_HML_UAT_TENANT_ID||'';
    const tenantId=selected?eligible.find(x=>x===selected):eligible.length===1?eligible[0]:null;
    report('shared-authorized-tenant',tenantId?'APROVADO':'BLOQUEADO',null,eligible.length);

    const ownerResponses={ownerA:{},ownerB:{}};
    for(const roleName of ['ownerA','ownerB']){
      const cookie=sessions[roleName].cookie;
      // Bounded concurrency: at most three GET requests at once.
      for(let index=0;index<HML_OWNER_DOMAINS.length;index+=3){
        const slice=HML_OWNER_DOMAINS.slice(index,index+3);
        await Promise.all(slice.map(async ([area,path,shape])=>{
          try{
            const res=await http(path,{cookie});
            if(res.status!==200){
              report(roleName+'/'+area,res.status===403?'BLOQUEADO':'REPROVADO',res.status);
              return;
            }
            const quality=evaluateDomain(shape,res.body);
            report(roleName+'/'+area,quality.result,200,quality.count);
            if(quality.result==='APROVADO')ownerResponses[roleName][area]=res.body;
          }catch{
            report(roleName+'/'+area,'REPROVADO',0);
          }
        }));
      }
    }

    // Assert owner-scoped domain objects are not leaked to another actor.
    let observedOwnObjects=0;
    for(const area of ['procurement','inventory','payables','collections']){
      const left=ownerResponses.ownerA[area]?.items;
      const right=ownerResponses.ownerB[area]?.items;
      if(!Array.isArray(left)||!Array.isArray(right))continue;
      const a=ids(left),b=ids(right);
      observedOwnObjects+=a.size+b.size;
      // Shared IDs alone do not establish a leak: both owners may legitimately
      // have access to the same company document. Nor does disjointness prove
      // that the server enforced ownership without checking document ownership.
      report('actor-isolation/'+area,'BLOQUEADO',null,a.size+b.size);
    }
    report('actor-isolation/fixture-coverage','BLOQUEADO',null,observedOwnObjects);

    if(tenantId){
      const tenantPrefix='/api/enterprise/tenants/'+tenantId;
      const ownerViews={};
      for(const roleName of ['ownerA','ownerB']){
        const cookie=sessions[roleName].cookie;
        const readiness=await http(tenantPrefix+'/service-needs/readiness',{cookie});
        const control=await http(tenantPrefix+'/service-needs/control-tower',{cookie});
        const queue=await http(tenantPrefix+'/service-needs?page=1&pageSize=100',{cookie});
        report(roleName+'/readiness',readiness.status===200&&readiness.body?'APROVADO':'REPROVADO',readiness.status);
        report(roleName+'/control-tower',control.status===200&&control.body?'APROVADO':'REPROVADO',control.status);
        report(roleName+'/service-needs',queue.status===200&&Array.isArray(queue.body?.items)?'APROVADO':'REPROVADO',queue.status,
          getItems(queue.body)?.length??null);
        ownerViews[roleName]=queue.status===200?getItems(queue.body)||[]:[];
        if(readiness.status===200&&readiness.body?.status!=='READY_FOR_PERSONAL_UAT')
          report(roleName+'/ready-for-human-uat','BLOQUEADO',200);
        else if(readiness.status===200)report(roleName+'/ready-for-human-uat','APROVADO',200);
      }
      const employeeInbox=await http(tenantPrefix+'/employee-inbox',{cookie:sessions.employee.cookie});
      report('employee/assigned-inbox',employeeInbox.status===200&&Array.isArray(employeeInbox.body?.items)?'APROVADO':'REPROVADO',employeeInbox.status,
        getItems(employeeInbox.body)?.length??null);
      const restricted=[tenantPrefix+'/service-needs/readiness',tenantPrefix+'/service-needs/control-tower'];
      for(const [index,path] of restricted.entries()){
        const res=await http(path,{cookie:sessions.employee.cookie});
        report('employee/owner-only-denial-'+index,res.status===403?'APROVADO':'REPROVADO',res.status);
      }
      const inboxIds=new Set((employeeInbox.body?.items||[]).map(asNeedId).filter(Boolean));
      const candidateIds=intersection(intersection(ids(ownerViews.ownerA),ids(ownerViews.ownerB)),inboxIds);
      const needConstraint=env.CISNE_HML_UAT_NEED_ID||'';
      const candidates=needConstraint?candidateIds.filter(x=>x===needConstraint):candidateIds.slice(0,5);
      report('persisted-shared-need',candidates.length?'APROVADO':'BLOQUEADO',null,candidateIds.length);
      let verifiedJourneys=0;
      for(const needId of candidates){
        const path=tenantPrefix+'/service-needs/'+needId+'/enterprise-journey';
        const ownerA=await http(path,{cookie:sessions.ownerA.cookie});
        const ownerB=await http(path,{cookie:sessions.ownerB.cookie});
        const completeEnvelopes=validateHmlJourneyEnvelope(ownerA,needId)&&
          validateHmlJourneyEnvelope(ownerB,needId);
        const consistent=completeEnvelopes&&
          ownerA.body.orderId===ownerB.body.orderId&&
          ownerA.body.summary.verified===ownerB.body.summary.verified&&
          ownerA.body.steps.every((s,i)=>s.code===ownerB.body.steps[i].code&&
            s.state===ownerB.body.steps[i].state&&s.detail===ownerB.body.steps[i].detail);
        report('two-owners/persisted-26-stage-journey',consistent?'APROVADO':'REPROVADO',
          consistent?200:ownerA.status,consistent?26:null);
        if(consistent){
          verifiedJourneys++;
          const orderId=ownerA.body.orderId;
          const converted=ownerA.body.steps.find(s=>s.code==='ORDER_CONVERTED')?.state==='VERIFIED';
          if(converted&&validId(orderId)){
            // Source ID originates in a verified owner-scoped PostgreSQL journey and is UUID bounded.
            const sourcePath='/api/orders/'+orderId;
            const [orderA,orderB,orderEmployee]=await Promise.all([
              http(sourcePath,{cookie:sessions.ownerA.cookie}),
              http(sourcePath,{cookie:sessions.ownerB.cookie}),
              http(sourcePath,{cookie:sessions.employee.cookie}),
            ]);
            const orderVerified=orderA.status===200&&orderB.status===200&&
              orderA.body?.order?.id===orderId&&orderB.body?.order?.id===orderId&&
              orderA.body.order.status===orderB.body.order.status&&
              (ownerA.body.steps.find(s=>s.code==='CANONICAL_OS_COMPLETED')?.state!=='VERIFIED'||
               ['completed','COMPLETED'].includes(orderA.body.order.status));
            report('two-owners/persisted-order-link',orderVerified?'APROVADO':'REPROVADO',
              orderVerified?200:orderA.status);
            report('employee/owner-only-order-denial',orderEmployee.status===404?'APROVADO':'REPROVADO',
              orderEmployee.status);
          }else{
            report('two-owners/persisted-order-link','BLOQUEADO');
          }
          report('two-owners/complete-journey',ownerA.body.summary.pending===0?'APROVADO':'BLOQUEADO',200,
            ownerA.body.summary.verified);
        }
        const employee=await http(path,{cookie:sessions.employee.cookie});
        report('employee/enterprise-journey-denial',employee.status===403?'APROVADO':'REPROVADO',employee.status);
      }
      report('26-stage-journey-coverage',verifiedJourneys?'APROVADO':'BLOQUEADO',null,verifiedJourneys);
    }
    const failed=reports.some(x=>x.result==='REPROVADO');
    const blocked=reports.some(x=>x.result==='BLOQUEADO');
    return finish(failed?'REPROVADO':blocked?'BLOQUEADO':'APROVADO');
  }catch(error){
    // Never serialize raw network errors, response bodies or secrets.
    const code=error instanceof GateError?error.code:'UNEXPECTED_HML_EXECUTION_ERROR';
    report('precondition-or-execution','BLOQUEADO');
    return finish('BLOQUEADO',code);
  }
}
if(import.meta.url===new URL('file://'+process.argv[1]).href){
 const {summary}=await runHmlSignedReadOnly();
 if(summary.result!=='APROVADO')process.exitCode=1;
}
