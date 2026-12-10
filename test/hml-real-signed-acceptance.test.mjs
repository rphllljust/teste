import test from 'node:test';
import assert from 'node:assert/strict';
import {runHmlSignedReadOnly,HML_OWNER_DOMAINS,HML_ORIGIN,HML_JOURNEY_STAGE_CODES,validateHmlJourneyEnvelope,evaluateDomain} from '../scripts/hml-real-signed-acceptance.mjs';

const tenant='11111111-1111-4111-8111-111111111111';
const secondTenant='22222222-2222-4222-8222-222222222222';
const need='33333333-3333-4333-8333-333333333333';
const itemA='44444444-4444-4444-8444-444444444444';
const itemB='55555555-5555-4555-8555-555555555555';
const order='66666666-6666-4666-8666-666666666666';
const sha='e509552086f4d546c90f649f97fee2e9fab59d24';
const secret='x'.repeat(48);
const env=(extra={})=>({
  CI:'true',RAILWAY_ENVIRONMENT_NAME:'staging',CISNE_STAGING_AUTH_MODE:'individual',
  CISNE_HML_JOB_CONFIRM:'STAGING_ONLY_SIGNED_UAT',CISNE_HML_EXPECT_SHA:sha,
  CISNE_HML_OWNER_A_LOGIN:'owner_a',CISNE_HML_OWNER_A_PASSPHRASE:secret,
  CISNE_HML_OWNER_B_LOGIN:'owner_b',CISNE_HML_OWNER_B_PASSPHRASE:secret+'b',
  CISNE_HML_EMPLOYEE_LOGIN:'employee',CISNE_HML_EMPLOYEE_PASSPHRASE:secret+'c',
  ...extra,
});
const cookieFor=name=>{
  const sub=name==='owner_a'?'subject-owner-a':name==='owner_b'?'subject-owner-b':'subject-employee';
  return '__Host-cisne_staging='+Buffer.from(JSON.stringify({v:2,aud:'cisne-staging-personal',sub})).toString('base64url')+'.fake-signature';
};
const cookieRole=headers=>{
  const cookie=headers?.Cookie||'';
  for(const name of ['owner_a','owner_b','employee'])
    if(cookie===cookieFor(name))return name;
  return null;
};
const asJson=(data,status=200,extra={})=>Response.json(data,{status,headers:extra});
function fixture(options={}){
  const requests=[];
  const fetcher=async(url,init={})=>{
    const parsed=new URL(url);
    assert.equal(parsed.origin,HML_ORIGIN,'no external requests permitted');
    const path=parsed.pathname;
    const who=cookieRole(init.headers);
    requests.push({path,method:init.method||'GET',who});
    if(path==='/api/health/ready')
      return asJson({ready:true,deploymentSha:options.sha||sha});
    if(path==='/api/auth/staging-login'&&init.method==='POST'){
      const input=JSON.parse(init.body);
      return asJson({authenticated:true},200,{'set-cookie':cookieFor(input.login)+'; Path=/; Secure; HttpOnly; SameSite=Strict'});
    }
    if(path==='/api/auth/staging-login')
      return asJson({authenticated:!!who,configured:true,authMode:'individual'});
    if(path==='/api/enterprise/tenants')
      return asJson({items:[{id:tenant,role:who==='employee'?'operator':'owner',status:'active'},
        ...(options.ambiguous?[{id:secondTenant,role:who==='employee'?'operator':'owner',status:'active'}]:[])]});
    if(path==='/api/enterprise/tenants/'+tenant+'/employee-inbox')
      return asJson({items:[{needId:need}]});
    if(path.endsWith('/service-needs/readiness'))
      return who==='employee'?(options.brokenRbac?asJson({status:'READY_FOR_PERSONAL_UAT'}):asJson({code:'FORBIDDEN'},403))
        :asJson({status:'READY_FOR_PERSONAL_UAT'});
    if(path.endsWith('/service-needs/control-tower'))
      return who==='employee'?(options.brokenRbac?asJson({items:[]}):asJson({code:'FORBIDDEN'},403))
        :asJson({items:[]});
    if(path.endsWith('/service-needs')&&parsed.searchParams.has('page'))
      return asJson({items:[{id:need}],pageInfo:{total:1}});
    if(path.endsWith('/enterprise-journey'))
      return who==='employee'?asJson({code:'FORBIDDEN'},403)
        :asJson({needId:options.wrongJourneyNeed?secondTenant:need,orderId:order,
           steps:HML_JOURNEY_STAGE_CODES.map((code,i)=>({
             number:i+1,code:options.badStageCode&&i===8?'FORGED_STAGE':code,
             state:options.brokenStepState&&i===12?'VERIFIED':i===25?'PENDING':'VERIFIED',
             domain:'Persisted business domain',label:'Canonical stage '+(i+1),
             detail:options.mismatchedStepProof&&who==='owner_b'&&i===16?
               'Foreign-owner conflicting business evidence':'Same persisted business evidence '+(i+1),
           })),
           summary:{total:26,required:26,verified:25,pending:1,notApplicable:0},
           source:'postgres_tenant_owner_scoped_26_stage_live_journey',
           readOnly:true,goDecision:'PENDING_HUMAN_ACCEPTANCE'});
    if(path==='/api/orders/'+order)
      return who==='employee'?asJson({code:'NOT_FOUND'},404)
        :asJson({order:{id:options.wrongOrderDocument&&who==='owner_b'?secondTenant:order,status:'completed'}});
    const domain=HML_OWNER_DOMAINS.find(([,route])=>route===parsed.pathname+parsed.search);
    if(!domain)throw Error('Unexpected mocked path '+parsed.pathname);
    const [area,,shape]=domain;
    if(options.corruptDomain===area)return asJson({broken:true});
    if(shape==='crm')return asJson({leads:[],opportunities:[],clients:[]});
    if(shape==='orders')return asJson({orders:[],pageInfo:{page:1,limit:50,total:0,hasMore:false}});
    if(shape==='metrics')return asJson({metrics:['receivables.outstanding','receivables.overdue','payables.outstanding','payables.overdue']
      .map(metricId=>({metricId,status:'available',count:0,value:'0'}))});
    if(shape==='integrity')return asJson({readOnly:true,status:options.integrityWarnings?'WARNINGS_OPEN':'NO_DETECTED_MISMATCHES',
      findings:options.integrityWarnings?[{code:'WARN',affected:1}]:[]});
    if(shape==='items'){
      const scoped=['procurement','inventory','payables','collections'].includes(area);
      return asJson({items:scoped?[{id:options.sharedOwnerDocument?itemA:who==='owner_a'?itemA:itemB}]:[],total:scoped?1:0});
    }
    return asJson({ok:true,items:[]});
  };
  return {fetcher,requests};
}
async function execute(options={},environment={}){
  const logs=[],transport=fixture(options);
  const result=await runHmlSignedReadOnly({env:envFn(environment),fetcher:transport.fetcher,emit:x=>logs.push(x)});
  return {...result,logs,requests:transport.requests};
}
const envFn=extras=>env(extras);

test('precondition fails closed without credentials and makes no HTTP requests',async()=>{
  const t=fixture(),logs=[];
  const result=await runHmlSignedReadOnly({
    env:env({CISNE_HML_OWNER_A_PASSPHRASE:''}),fetcher:t.fetcher,emit:x=>logs.push(x),
  });
  assert.equal(result.summary.result,'BLOQUEADO');
  assert.equal(t.requests.length,0);
  assert.equal(result.summary.code,'PROTECTED_PERSONAL_CREDENTIALS_MISSING');
  assert.ok(!logs.some(line=>line.includes(secret)));
});

test('three signed personas and journey preserve unresolved actor ownership evidence',async()=>{
  const x=await execute();
  assert.equal(x.summary.result,'BLOQUEADO');
  assert.equal(x.summary.authenticatedRoles,3);
  assert.ok(x.summary.approved>=75,'must provide broad code-only actual domain evidence');
  assert.equal(x.summary.businessMutations,0);
  assert.equal(x.requests.filter(x=>x.method==='POST').length,3,'only personal sign-ins may POST');
  assert.ok(x.requests.filter(x=>x.method==='POST').every(x=>x.path==='/api/auth/staging-login'));
  assert.equal(x.reports.filter(x=>x.area==='two-owners/persisted-26-stage-journey'&&x.result==='APROVADO').length,1);
  assert.equal(x.reports.find(x=>x.area==='two-owners/persisted-order-link').result,'APROVADO');
  assert.equal(x.reports.find(x=>x.area==='employee/owner-only-order-denial').result,'APROVADO');
  assert.equal(x.reports.find(x=>x.area==='two-owners/complete-journey').result,'BLOQUEADO');
  assert.equal(x.reports.find(x=>x.area==='actor-isolation/procurement').result,'BLOQUEADO');
  for(const value of [secret,tenant,need,itemA,itemB,'subject-owner-a'])
    assert.ok(x.logs.every(line=>!line.includes(value)),'sensitive evidence must never be logged');
});

test('journey for a different need cannot pass document linkage',async()=>{
  const x=await execute({wrongJourneyNeed:true});
  assert.equal(x.summary.result,'REPROVADO');
  assert.equal(x.reports.find(x=>x.area==='two-owners/persisted-26-stage-journey').result,'REPROVADO');
});

test('shared owner document does not constitute evidence of a data leak',async()=>{
  const x=await execute({sharedOwnerDocument:true});
  assert.equal(x.summary.result,'BLOQUEADO');
  assert.equal(x.reports.find(x=>x.area==='actor-isolation/procurement').result,'BLOQUEADO');
  assert.equal(x.summary.failed,0);
});

test('deployment mismatch is refused before any personal credentials are sent',async()=>{
  const x=await execute({sha:'1111111111111111111111111111111111111111'});
  assert.equal(x.summary.result,'BLOQUEADO');
  assert.equal(x.summary.code,'DEPLOYMENT_SHA_MISMATCH');
  assert.equal(x.requests.filter(x=>x.method==='POST').length,0);
});

test('ambiguous tenant requires explicit tenant input and never chooses arbitrarily',async()=>{
  const x=await execute({ambiguous:true});
  assert.equal(x.summary.result,'BLOQUEADO');
  assert.equal(x.reports.find(x=>x.area==='shared-authorized-tenant').result,'BLOQUEADO');
  assert.equal(x.requests.filter(x=>x.method==='POST').length,3);
  assert.ok(!x.requests.some(x=>x.path.endsWith('/enterprise-journey')));
});

test('employee access to owner-only readiness is a real authorization failure',async()=>{
  const x=await execute({brokenRbac:true});
  assert.equal(x.summary.result,'REPROVADO');
  assert.equal(x.reports.find(x=>x.area==='employee/owner-only-denial-0').result,'REPROVADO');
});

test('malformed domain JSON is rejected, not counted as an empty portfolio',async()=>{
  const x=await execute({corruptDomain:'procurement'});
  assert.equal(x.summary.result,'REPROVADO');
  assert.equal(x.reports.find(x=>x.area==='ownerA/procurement').result,'REPROVADO');
});

test('financial, integrity, pagination and CRM projections reject wrong shapes',()=>{
  assert.equal(evaluateDomain('orders',{orders:[],pageInfo:{page:1,limit:50,total:0,hasMore:false}}).result,'APROVADO');
  assert.equal(evaluateDomain('orders',{items:[],pageInfo:{page:1,limit:50,total:0,hasMore:false}}).result,'REPROVADO');
  assert.equal(evaluateDomain('orders',{orders:[{id:order,status:'DRAFT'}],pageInfo:{page:1,limit:50,total:1,hasMore:false}}).result,'APROVADO');
  assert.equal(evaluateDomain('orders',{orders:[{id:order,status:'DRAFT'}],pageInfo:{page:1,limit:50,total:0,hasMore:false}}).result,'REPROVADO');
  assert.equal(evaluateDomain('items',{items:[{}],total:0}).result,'REPROVADO');
  assert.equal(evaluateDomain('items',{items:[],total:0}).result,'APROVADO');
  assert.equal(evaluateDomain('integrity',{readOnly:false,findings:[]}).result,'REPROVADO');
  assert.equal(evaluateDomain('integrity',{readOnly:true,status:'CRITICAL_GAPS',findings:[{}]}).result,'BLOQUEADO');
  assert.equal(evaluateDomain('metrics',{metrics:{}}).result,'REPROVADO');
  assert.equal(evaluateDomain('metrics',{metrics:[]}).result,'REPROVADO');
  assert.equal(evaluateDomain('crm',{unknown:true}).result,'REPROVADO');
  assert.equal(evaluateDomain('json','not-object').result,'REPROVADO');
});

test('integrity warnings cannot be counted as a clean financial acceptance',async()=>{
  const x=await execute({integrityWarnings:true});
  assert.equal(x.reports.find(r=>r.area==='ownerA/integrity').result,'BLOQUEADO');
  assert.equal(x.summary.result,'BLOQUEADO');
});

test('wrong environment is rejected before authentication',async()=>{
  const x=await execute({}, {RAILWAY_ENVIRONMENT_NAME:'production'});
  assert.equal(x.summary.result,'BLOQUEADO');
  assert.equal(x.summary.code,'NOT_RAILWAY_STAGING');
  assert.equal(x.requests.length,0);
});

test('26-stage verifier rejects a forged code, missing details and contradictory summaries',()=>{
 const mock={status:200,body:{readOnly:true,needId:need,orderId:order,
  source:'postgres_tenant_owner_scoped_26_stage_live_journey',goDecision:'PENDING_HUMAN_ACCEPTANCE',
  steps:HML_JOURNEY_STAGE_CODES.map((code,i)=>({number:i+1,code,domain:'Business',
   label:'Documented fact',detail:'Persisted evidence',state:i===25?'PENDING':'VERIFIED'})),
  summary:{total:26,required:26,verified:25,pending:1,notApplicable:0}}};
 assert.equal(validateHmlJourneyEnvelope(mock,need),true);
 const mutated=JSON.parse(JSON.stringify(mock));
 mutated.body.steps[8].code='ANOTHER_CODE';
 assert.equal(validateHmlJourneyEnvelope(mutated,need),false);
 mutated.body.steps[8].code=HML_JOURNEY_STAGE_CODES[8];
 mutated.body.steps[14].detail='';
 assert.equal(validateHmlJourneyEnvelope(mutated,need),false);
 mutated.body.steps[14].detail='Persisted evidence';
 mutated.body.steps[13].state='NOT_APPLICABLE';
 assert.equal(validateHmlJourneyEnvelope(mutated,need),false);
 mutated.body.steps[13].state='VERIFIED';
 mutated.body.summary.verified=26;
 assert.equal(validateHmlJourneyEnvelope(mutated,need),false);
 mutated.body.summary.verified=25;
 mutated.body.steps[25].state='VERIFIED';
 assert.equal(validateHmlJourneyEnvelope(mutated,need),false,
  'the human sign-off cannot be fabricated by a technical runner');
});

test('signed UAT must reject contradictory process stages even with exactly 26 records',async()=>{
 for(const options of [{badStageCode:true},{mismatchedStepProof:true}]){
  const x=await execute(options);
  assert.equal(x.reports.find(x=>x.area==='two-owners/persisted-26-stage-journey').result,'REPROVADO');
  assert.equal(x.summary.result,'REPROVADO');
 }
});

test('signed UAT independently rejects a linked order with a different document identity',async()=>{
 const x=await execute({wrongOrderDocument:true});
 assert.equal(x.reports.find(x=>x.area==='two-owners/persisted-26-stage-journey').result,'APROVADO');
 assert.equal(x.reports.find(x=>x.area==='two-owners/persisted-order-link').result,'REPROVADO');
 assert.equal(x.summary.result,'REPROVADO');
});
