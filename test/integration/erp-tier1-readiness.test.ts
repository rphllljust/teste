import test,{after} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {Pool} from 'pg';
import {closeDatabase} from '../../db/raw';
import {setTestIdentity} from '../../lib/api/test-identity.mjs';
import {GET,POST} from '../../app/api/enterprise/tier1-readiness/route';

if(process.env.NODE_ENV!=='test'||!process.env.DATABASE_URL)
 throw Error('Tier1 readiness tests require disposable PostgreSQL.');
const dbUrl=new URL(process.env.DATABASE_URL);
if(!['localhost','127.0.0.1'].includes(dbUrl.hostname)||
 !['/cisne_test','/cisne_ci'].includes(dbUrl.pathname)||
 !['cisne_test','cisne_ci'].includes(dbUrl.username))
 throw Error('NO_GO_NON_DISPOSABLE_TIER1_DATABASE');
const pool=new Pool({connectionString:process.env.DATABASE_URL,max:2});
const owner=randomUUID(),outsider=randomUUID(),lead=randomUUID(),eventKey=randomUUID();
after(async()=>{await closeDatabase();await pool.end();});
function req(actor:string,body?:object){
 return setTestIdentity(new Request('http://localhost/api/enterprise/tier1-readiness',{
  method:body?'POST':'GET',headers:{'content-type':'application/json'},
  body:body?JSON.stringify(body):undefined,
 }),actor);
}
type ResponseData={canIssueProductionGo:boolean;status:string;summary:{
 integrityRules:number;criticalFindings:number;warningFindings:number;
 processSteps:number;externalProofsMissing:number};
 processEvidence:Array<{id:string;count:number}>;
 externalAcceptance:Array<{id:string;status:string}>;
 audit:{findings:Array<{code:string;affected:number}>};
 remediationEvents:Array<{ruleCode:string;action:string}>;};

test('ERP Tier 1: 51 integrity checks, 24 canonical steps and 7 explicit external NO-GO controls',async()=>{
 const response=await GET(req(owner));
 assert.equal(response.status,200,JSON.stringify(await response.clone().json()));
 const data=await response.json() as ResponseData;
 assert.equal(data.summary.integrityRules,51);
 assert.equal(data.summary.processSteps,24);
 assert.equal(data.summary.externalProofsMissing,6);
 assert.equal(data.canIssueProductionGo,false);
 assert.equal(data.status,'NOT_APPROVED_TIER1');
 assert.equal(data.externalAcceptance.find(x=>x.id==='SEFAZ_EXTERNAL')?.status,'OUT_OF_SCOPE');
 assert.equal(data.externalAcceptance.filter(x=>x.status==='NOT_VERIFIED').length,6);
 assert.ok(data.audit.findings.some(x=>x.code==='CRM_DOCUMENT_STAGE_DIVERGENCE'));
 assert.ok(data.audit.findings.some(x=>x.code==='INVOICE_LINKED_TO_REVERSED_JOURNAL'));
 assert.ok(data.audit.findings.some(x=>x.code==='SERVICE_MEASUREMENT_SELF_APPROVAL'));
 const foreign=await GET(req(outsider));
 assert.equal(foreign.status,200);
 assert.ok(!(await foreign.json() as ResponseData).remediationEvents.some(x=>x.ruleCode==='CRM_LEAD_SLA_OVERDUE'));
});

test('ERP Tier 1: overdue qualified lead is found from real PostgreSQL, with owner isolation',async()=>{
 const now=new Date().toISOString();
 await pool.query(
  "INSERT INTO crm_leads(id,owner_id,contact_name,company_name,source,status,created_at,updated_at) VALUES($1,$2,'Lead de teste isolado','Empresa sintética','manual','qualified',$3,$3)",
  [lead,owner,now]);
 try{
  await pool.query("INSERT INTO crm_lead_profiles(lead_id,owner_id,updated_by,sla_due_at) VALUES($1,$2,$2,$3)",
   [lead,owner,'2020-01-01T00:00:00Z']);
  const r=await GET(req(owner));assert.equal(r.status,200,JSON.stringify(await r.clone().json()));
  const d=await r.json() as ResponseData;
  const problem=d.audit.findings.find(x=>x.code==='CRM_LEAD_SLA_OVERDUE');
  assert.equal(problem?.affected,1);
  assert.equal(d.processEvidence.find(x=>x.id==='crm_leads')?.count,1);
  const other=await GET(req(outsider));assert.equal(other.status,200);
  const outside=await other.json() as ResponseData;
  assert.equal(outside.audit.findings.find(x=>x.code==='CRM_LEAD_SLA_OVERDUE')?.affected,0);
 }finally{
  await pool.query('DELETE FROM crm_lead_profiles WHERE lead_id=$1',[lead]);
  await pool.query('DELETE FROM crm_leads WHERE id=$1',[lead]);
 }
});

test('ERP Tier 1: remediation events are immutable, idempotent, authorization-scoped and never issue a GO',async()=>{
 const command={action:'acknowledge',key:eventKey,ruleCode:'CRM_LEAD_SLA_OVERDUE',
  reason:'Ação de homologação cadastrada com justificativa auditável'};
 try{
  const created=await POST(req(owner,command));assert.equal(created.status,201,JSON.stringify(await created.clone().json()));
  const saved=await created.json() as {result:{id:string;replayed:boolean;certified:boolean}};
  assert.equal(saved.result.certified,false);
  const replay=await POST(req(owner,command));assert.equal(replay.status,200);
  assert.equal((await replay.json() as typeof saved).result.replayed,true);
  const tamper=await POST(req(owner,{...command,reason:'Outra justificativa com a mesma chave de idempotência'}));
  assert.equal(tamper.status,409);
  const invalid=await POST(req(owner,{...command,key:randomUUID(),ruleCode:'RULE_DOES_NOT_EXIST'}));
  assert.equal(invalid.status,400);
  const untrustedEvidence=await POST(req(owner,{...command,key:randomUUID(),action:'evidence_submitted',evidenceReference:'ci-branch-unknown'}));
  assert.equal(untrustedEvidence.status,201);
  const check=await GET(req(owner));assert.equal(check.status,200);
  const data=await check.json() as ResponseData;
  assert.equal(data.canIssueProductionGo,false);
  assert.ok(data.remediationEvents.some(e=>e.ruleCode==='CRM_LEAD_SLA_OVERDUE'&&e.action==='evidence_submitted'));
  const outside=await GET(req(outsider));assert.equal(outside.status,200);
  assert.equal((await outside.json() as ResponseData).remediationEvents.length,0);
  await assert.rejects(()=>pool.query('DELETE FROM erp_readiness_actions WHERE owner_id=$1',[owner]),/CISNE_ERP_READINESS_APPEND_ONLY/);
 }finally{
  const client=await pool.connect();
  try{
   await client.query('BEGIN');
   await client.query("SET LOCAL session_replication_role='replica'");
   await client.query('DELETE FROM erp_readiness_actions WHERE owner_id=$1',[owner]);
   await client.query('COMMIT');
  }catch(e){await client.query('ROLLBACK').catch(()=>{});throw e;}
  finally{client.release();}
 }
});
