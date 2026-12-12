/* eslint-disable @typescript-eslint/no-explicit-any -- dynamic SQL rows and JSON test payloads */
import test,{after} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID,createHash} from 'node:crypto';
import {Pool} from 'pg';
import {closeDatabase,database} from '../../db/raw';
import {hashPersonalPassword,verifyPersonalLogin} from '../../lib/api/personal-login.mjs';
import {issuePersonalStagingSession,validateStagingSession,issueStagingSession,CISNE_STAGING_COOKIE} from '../../lib/api/staging-session.mjs';
import {setTestIdentity} from '../../lib/api/test-identity.mjs';
import {GET as listNeeds,POST as postNeed} from '../../app/api/enterprise/tenants/[id]/service-needs/route';
import {GET as needDetail} from '../../app/api/enterprise/tenants/[id]/service-needs/[needId]/route';
import {POST as command,GET as fieldPreflight} from '../../app/api/enterprise/tenants/[id]/service-needs/[needId]/commands/route';
import {POST as linkEmployee} from '../../app/api/enterprise/tenants/[id]/employee-links/route';
import {GET as inboxGet} from '../../app/api/enterprise/tenants/[id]/employee-inbox/route';
import {GET as ownerMonitorGet} from '../../app/api/enterprise/tenants/[id]/assignment-monitor/route';
import {POST as orderCommand} from '../../app/api/commands/route';
import {GET as orderDetail} from '../../app/api/orders/[id]/route';
import {GET as orderAudit} from '../../app/api/orders/[id]/audit/route';
import {GET as orderList} from '../../app/api/orders/route';
import {serviceGoReadiness} from '../../lib/application/service-go-readiness';
import {getPeriodCloseReadiness} from '../../lib/application/finance';
import {POST as evidencePost,GET as evidenceList} from '../../app/api/enterprise/tenants/[id]/service-needs/[needId]/attachments/route';
import {GET as evidenceFile} from '../../app/api/enterprise/tenants/[id]/service-needs/[needId]/attachments/[fileId]/route';
import {GET as measurementGet,POST as measurementPost} from '../../app/api/enterprise/tenants/[id]/service-needs/[needId]/measurements/route';
import {GET as controlTowerGet} from '../../app/api/enterprise/tenants/[id]/service-needs/control-tower/route';
import {POST as recordReceipt} from '../../app/api/finance/receivables/settlements/route';
import {GET as cashAssurance} from '../../app/api/enterprise/tenants/[id]/service-needs/[needId]/finance-assurance/route';
import {POST as reconcileBatch} from '../../app/api/bank/reconciliation-batches/route';
import {GET as logisticsGet} from '../../app/api/enterprise/tenants/[id]/service-needs/[needId]/logistics/route';
import {GET as commercialOriginsGet,POST as commercialOriginsPost} from '../../app/api/enterprise/tenants/[id]/service-needs/[needId]/commercial-origins/route';
import {GET as supplyDemandGet,POST as supplyDemandPost} from '../../app/api/enterprise/tenants/[id]/service-needs/[needId]/supply-demand/route';
import {GET as employeeTimeGet,POST as employeeTimePost} from '../../app/api/enterprise/tenants/[id]/service-needs/[needId]/field-time/route';
import {GET as qualityGet,POST as qualityPost} from '../../app/api/enterprise/tenants/[id]/service-needs/[needId]/quality-holds/route';
import {GET as costGet} from '../../app/api/enterprise/tenants/[id]/service-needs/[needId]/cost-to-serve/route';
import {GET as journeyGet} from '../../app/api/enterprise/tenants/[id]/service-needs/[needId]/enterprise-journey/route';
import {GET as materialDossier,POST as bindMaterial} from '../../app/api/enterprise/tenants/[id]/service-needs/[needId]/material-plan/route';
import {GET as fulfillment} from '../../app/api/enterprise/tenants/[id]/service-needs/[needId]/fulfillment-readiness/route';
import {POST as inventoryPost} from '../../app/api/inventory/route';
import {POST as procurementCommandWave12} from '../../app/api/procurement/[id]/commands/route';
import {POST as allocateResource} from '../../app/api/resources/allocations/route';
import {validateEmployeeInbox} from '../../app/ServiceNeedsWorkspace';

if(process.env.NODE_ENV!=='test'||!process.env.DATABASE_URL)throw new Error('Service need integration requires disposable PostgreSQL');
const u=new URL(process.env.DATABASE_URL);
if(!['127.0.0.1','localhost'].includes(u.hostname)||!['/cisne_test','/cisne_ci'].includes(u.pathname))throw new Error('NO-GO: refuses non-disposable database');
const pool=new Pool({connectionString:process.env.DATABASE_URL,max:4});
// Synthetic fictional identities only.
const abrahim=randomUUID(),rafael=randomUUID(),admin=randomUUID(),employee=randomUUID(),employee2=randomUUID(),outsider=randomUUID(),otherOwner=randomUUID();
const tenantA=randomUUID(),tenantB=randomUUID(),professional=randomUUID(),professional2=randomUUID();
const now=new Date().toISOString();
const tp=(t:string)=>({params:Promise.resolve({id:t})});
const np=(t:string,n:string)=>({params:Promise.resolve({id:t,needId:n})});
const post=(who:string,body:unknown)=>setTestIdentity(new Request('http://localhost/x',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)}),who);
const get=(who:string)=>setTestIdentity(new Request('http://localhost/x'),who);
const pdfEvidence=Buffer.from('%PDF-1.4\n1 0 obj<</Type/Catalog>>endobj\n%%EOF\n');
const putEvidence=(who:string,tenant:string,need:string,category:'field'|'commercial',bytes:Buffer=pdfEvidence,mime='application/pdf')=>
 evidencePost(setTestIdentity(new Request('http://localhost/upload',{
  method:'POST',
  headers:{'content-type':mime,'x-cisne-evidence-category':category,'x-cisne-filename':encodeURIComponent('evidence.pdf')},
  body:new Uint8Array(bytes)
 }),who),np(tenant,need));
const evidenceParams=(tenant:string,need:string,fileId:string)=>({params:Promise.resolve({id:tenant,needId:need,fileId})});
const measurePost=(who:string,t:string,n:string,body:Record<string,unknown>)=>measurementPost(post(who,body),np(t,n));
const cmd=async(who:string,t:string,n:string,body:Record<string,unknown>)=>{const r=await command(post(who,{commandKey:randomUUID(),...body}),np(t,n));return {status:r.status,body:await r.json() as Record<string,any>};};
const needBody=(id:string)=>({id,commandKey:randomUUID(),channel:'whatsapp',originRef:'ficticio-0001',clientName:'Cliente Ficticio Ltda',contactName:'Contato Ficticio',
 contactEmail:'contato@exemplo.invalid',serviceDescription:'Manutenção preventiva fictícia',location:'Local ficticio A',requestedDate:'2026-12-10',priority:'high',
 proposalRef:'PROP-F-1',contractRef:'CT-F-1',poRef:'PO-F-1',rcRef:'RC-F-1',commercialTerms:'30 dias fictícios',commercialLimitCents:500000});

async function seed(){
 for(const [t,s] of [[tenantA,'a'],[tenantB,'b']])await pool.query("INSERT INTO enterprise_tenants(id,slug,name,created_by,created_at) VALUES($1,$2,$3,$4,$5)",[t,'svc-'+s+'-'+t.slice(0,8),'Empresa Ficticia '+s,abrahim,now]);
 const m=(t:string,a:string,r:string)=>pool.query("INSERT INTO enterprise_tenant_memberships(tenant_id,actor_id,role,created_at) VALUES($1,$2,$3,$4)",[t,a,r,now]);
 await m(tenantA,abrahim,'owner');await m(tenantA,rafael,'owner');await m(tenantA,admin,'admin');await m(tenantA,employee,'operator');await m(tenantA,employee2,'operator');
 await m(tenantB,otherOwner,'owner');
 await pool.query("UPDATE cisne_erp_owner_declarations SET identity_actor_id=$1,identity_state='verified' WHERE owner_key='abrahim'",[abrahim]);
 await pool.query("UPDATE cisne_erp_owner_declarations SET identity_actor_id=$1,identity_state='verified' WHERE owner_key='rafael'",[rafael]);
 for(const [p,reg] of [[professional,'F-1'],[professional2,'F-2']])
  await pool.query("INSERT INTO professionals(id,owner_id,name,registration,specialty,department,status,created_at,updated_at) VALUES($1,$2,'Profissional Ficticio',$3,'Field','Ops','active',$4,$4)",[p,abrahim,reg+p.slice(0,6),now]);
 // Completely synthetic but fully posted AR/revenue chart rules for both controllers.
 for(const actor of [abrahim,rafael]){
  const debit=randomUUID(),credit=randomUUID();
  await pool.query("INSERT INTO chart_accounts(id,code,name,type,active,created_at,actor_id,request_hash) VALUES($1,$2,'Accounts receivable','asset',1,$3,$4,$5)",
   [debit,'AR-'+actor.slice(0,8),now,actor,'synthetic-gl-ar']);
  await pool.query("INSERT INTO chart_accounts(id,code,name,type,active,created_at,actor_id,request_hash) VALUES($1,$2,'Service revenue','revenue',1,$3,$4,$5)",
   [credit,'RV-'+actor.slice(0,8),now,actor,'synthetic-gl-revenue']);
  await pool.query("INSERT INTO accounting_posting_rules(id,actor_id,source_type,debit_account_id,credit_account_id,active,row_version,created_at,updated_at) VALUES($1,$2,'invoice_billing',$3,$4,1,1,$5,$5)",
   [randomUUID(),actor,debit,credit,now]);
  const bank=randomUUID();
  await pool.query("INSERT INTO chart_accounts(id,code,name,type,active,created_at,actor_id,request_hash) VALUES($1,$2,'Operating bank','asset',1,$3,$4,$5)",
   [bank,'BANK-'+actor.slice(0,8),now,actor,'synthetic-gl-bank']);
  await pool.query("INSERT INTO accounting_posting_rules(id,actor_id,source_type,debit_account_id,credit_account_id,active,row_version,created_at,updated_at) VALUES($1,$2,'receivable_receipt',$3,$4,1,1,$5,$5)",
   [randomUUID(),actor,bank,debit,now]);
 }

}
after(async()=>{
 await pool.query("UPDATE cisne_erp_owner_declarations SET identity_actor_id=NULL,identity_state='unlinked'");
 await closeDatabase();await pool.end();
});

test('migration 0034 is registered and recorded',async()=>{
 const r=await pool.query("SELECT id FROM _cisne_schema_migrations WHERE id IN ('0034_service_need_to_execution','0035_service_ops_enterprise_commercial_field','0036_cisne_individual_auth_and_evidence','0037_service_plan_revision_and_acceptance','0038_service_measurement_finance_bridge') ORDER BY id");
 assert.deepEqual(r.rows.map(x=>x.id),['0034_service_need_to_execution','0035_service_ops_enterprise_commercial_field','0036_cisne_individual_auth_and_evidence','0037_service_plan_revision_and_acceptance','0038_service_measurement_finance_bridge']);
});

test('full journey: intake, owner decision, draft OS, plan, release, assignment, receipt, execution, additionals',async()=>{
 await seed();
 // Three distinct personal credentials in disposable PostgreSQL; never provision real actors.
 const secret='Test-Only-Highly-Random-Session-Key-For-Full-Journey'.repeat(2);
 const personalEnv={...process.env,RAILWAY_ENVIRONMENT_NAME:'staging',CISNE_STAGING_AUTH_MODE:'individual',
  CISNE_STAGING_SESSION_SECRET:secret,CISNE_STAGING_ACTOR_ID:'shared-disabled-actor'};
 for(const [actor,handle] of [[abrahim,'test-owner-one'],[rafael,'test-owner-two'],[employee,'test-employee']] as const){
  const phrase='Synthetic-Only-Private-Password-2026-'+handle;
  const encoded=await hashPersonalPassword(phrase);
  await pool.query('INSERT INTO cisne_login_accounts(actor_id,login_handle,salt,password_hash) VALUES($1,$2,$3,$4)',[actor,handle,encoded.salt,encoded.hash]);
  const identified=await database().transaction(q=>verifyPersonalLogin(q,handle,phrase));
  assert.equal(identified.ok,true,'verified individual must authenticate');
  assert.equal(identified.actorId,actor,'password must never swap actor identities');
  const personal=issuePersonalStagingSession(actor,secret);
  const cookieRequest=new Request('https://cisne-web-staging-staging.up.railway.app/api/crm',{headers:{cookie:CISNE_STAGING_COOKIE+'='+personal}});
  assert.equal(validateStagingSession(cookieRequest,personalEnv),actor);
 }
 const shared=issueStagingSession('shared-disabled-actor',secret);
 assert.equal(validateStagingSession(new Request('https://cisne-web-staging-staging.up.railway.app',{headers:{cookie:CISNE_STAGING_COOKIE+'='+shared}}),personalEnv),null);
 assert.equal((await database().transaction(q=>verifyPersonalLogin(q,'test-owner-one','Invalid-But-Long-Password-For-Access-0000'))).ok,false);
 for(let i=0;i<5;i++)assert.equal((await database().transaction(q=>verifyPersonalLogin(q,'unknown-account','Invalid-But-Long-Password-For-Access-0000'))).ok,false);
 const fp=createHash('sha256').update('cisne-login/v1:unknown-account').digest('hex');
 const locked=await pool.query('SELECT failures,locked_until FROM cisne_login_attempts WHERE login_fingerprint=$1',[fp]);
 assert.equal(locked.rows[0].failures,5);
 assert.ok(new Date(locked.rows[0].locked_until).getTime()>Date.now(),'persistent lockout prevents guessing');

 const needId=randomUUID();
 // (1) intake with channel/refs/terms
 assert.equal((await postNeed(post(admin,needBody(randomUUID())),tp(tenantA))).status,403,'only verified controllers may register needs');
 const r=await postNeed(post(abrahim,needBody(needId)),tp(tenantA));assert.equal(r.status,201,JSON.stringify(await r.clone().json()));
 const body=needBody(needId);
 const replayed=await postNeed(post(abrahim,{...body,commandKey:(await pool.query('SELECT command_key FROM svc_need_events WHERE need_id=$1',[needId])).rows[0].command_key}),tp(tenantA));
 assert.equal(replayed.status,201);assert.equal((await replayed.json() as any).replayed,true);
 const q=await listNeeds(get(abrahim),tp(tenantA));const items=(await q.json() as any).items;
 assert.equal(items.length,1);assert.equal(items[0].channel,'whatsapp');assert.equal(items[0].poRef,'PO-F-1');assert.equal(items[0].commercialLimitCents,500000);
 // (2) analysis and decision: admin may analyze but never approve; employee/outsider cannot
 assert.equal((await cmd(admin,tenantA,needId,{command:'start_analysis'})).status,403);
 assert.equal((await cmd(abrahim,tenantA,needId,{command:'start_analysis'})).status,200);
 assert.equal((await cmd(admin,tenantA,needId,{command:'approve',reason:'tentativa de admin'})).status,403);
 assert.equal((await cmd(employee,tenantA,needId,{command:'approve',reason:'tentativa de empregado'})).status,403);
 assert.equal((await cmd(outsider,tenantA,needId,{command:'approve',reason:'fora do tenant'})).status,404);
 assert.equal((await cmd(otherOwner,tenantA,needId,{command:'approve',reason:'owner de outro tenant'})).status,404);
 assert.equal((await cmd(abrahim,tenantA,needId,{command:'convert',orderId:randomUUID()})).status,409,'cannot convert before approval');
 const approvalKey=randomUUID();
 const approval={command:'approve',commandKey:approvalKey,reason:'Escopo e limite conferidos',financials:{estimatedCostCents:120000,marginBps:2500}};
 assert.equal((await cmd(rafael,tenantA,needId,approval)).status,200);
 const approvalReplay=await cmd(rafael,tenantA,needId,approval);
 assert.equal(approvalReplay.status,200,'same command key must replay without executing again');
 assert.equal(approvalReplay.body.replayed,true);
 assert.equal((await cmd(rafael,tenantA,needId,{command:'reject',commandKey:approvalKey,reason:'outra operacao'})).status,409,'same key cannot authorize a different command');
 assert.equal((await pool.query('SELECT count(*)::int AS n FROM svc_need_events WHERE tenant_id=$1 AND command_key=$2',[tenantA,approvalKey])).rows[0].n,1,'replay cannot duplicate audit');
 // Commercial snapshot: global sale, identifiable PO/RC, detailed operational inputs
 // Durable commercial upload; a field employee cannot read prices or these files.
 const commercialUpload=await putEvidence(abrahim,tenantA,needId,'commercial');
 assert.equal(commercialUpload.status,201,JSON.stringify(await commercialUpload.clone().json()));
 const commercialRef=(await commercialUpload.json() as any).file.evidenceRef as string;
 assert.match(commercialRef,/^cisne-file:[a-f0-9-]{36}$/);
 const commercialId=commercialRef.slice('cisne-file:'.length);
 assert.equal((await evidenceFile(get(rafael),evidenceParams(tenantA,needId,commercialId))).status,200,'verified co-owner download');
 assert.equal((await evidenceFile(get(employee),evidenceParams(tenantA,needId,commercialId))).status,404,'employee cannot download commercial file');
 assert.equal((await evidenceFile(get(otherOwner),evidenceParams(tenantA,needId,commercialId))).status,404,'cross-tenant commercial file denied');
 const docs=(await evidenceList(get(rafael),np(tenantA,needId))).status;
 assert.equal(docs,400,'evidence listing requires explicit category');
 assert.equal((await putEvidence(abrahim,tenantA,needId,'commercial',Buffer.from('not-a-pdf'))).status,415,'reject MIME spoofing');
 await assert.rejects(()=>pool.query('DELETE FROM svc_evidence_files WHERE id=$1',[commercialId]),/APPEND_ONLY/);
 const termsId=randomUUID();
 const commercial={command:'set_commercial_terms',id:termsId,pricingMode:'global',globalSaleCents:495000,paymentMethod:'transferencia',paymentTerms:'30 dias',maxFinancialCents:700000,maxQuantityMilli:280000,customerRules:'Escopo global com transporte e material'};
 assert.equal((await cmd(abrahim,tenantA,needId,commercial)).status,200);
 assert.equal((await cmd(rafael,tenantA,needId,{command:'register_commercial_document',id:randomUUID(),documentType:'po',reference:'PO-EX-001',description:'Pedido de compra de exemplo',evidenceRef:'arquivo-po-ficticio'})).status,200);
 assert.equal((await cmd(rafael,tenantA,needId,{command:'register_commercial_document',id:randomUUID(),documentType:'rc',reference:'RC-EX-001',description:'Requisição vinculada de exemplo'})).status,200);
 const priceId=randomUUID();
 assert.equal((await cmd(abrahim,tenantA,needId,{command:'register_price_line',id:priceId,kind:'material',itemRef:'Cascalho fictício',quantityMilli:280000,unit:'m3',internalUnitCostCents:1500,saleUnitPriceCents:null})).status,200);
 const commercialDetail=await (await needDetail(get(abrahim),np(tenantA,needId))).json() as any;
 assert.equal(commercialDetail.commercial.terms.pricingMode,'global');
 assert.equal(commercialDetail.commercial.documents.length,2);
 assert.equal(commercialDetail.commercial.totals.estimatedInternalCostCents,'420000');
 assert.equal(commercialDetail.commercial.priceLines[0].quantityMilli,'280000');

 // (3) conversion creates only a DRAFT order
 const orderId=randomUUID();
 assert.equal((await cmd(admin,tenantA,needId,{command:'convert',orderId})).status,403,'admin cannot become owner of OS');
 const conv=await cmd(abrahim,tenantA,needId,{command:'convert',orderId});assert.equal(conv.status,200);assert.equal(conv.body.orderStatus,'draft');
 assert.equal((await pool.query('SELECT status FROM service_orders WHERE id=$1',[orderId])).rows[0].status,'draft');
 // W12: commercial source links must resolve approved NATIVE client/proposal/contract/PO.
 // Free-text references captured at intake do not count as a signed native origin.
 const legalClient=randomUUID(),acceptedProposal=randomUUID(),customerPO=randomUUID(),activeContract=randomUUID();
 await pool.query("INSERT INTO clients(id,owner_id,legal_name,status,created_at,updated_at) VALUES($1,$2,'Cliente Ficticio Ltda','active',$3,$3)",[legalClient,abrahim,now]);
 await pool.query("INSERT INTO proposals(id,owner_id,client_id,title,scope,valid_until,status,total,evidence_reference,created_at,updated_at) VALUES($1,$2,$3,'Proposta aceite sintetico','Escopo operacional sintetico','2027-12-31','accepted',550000,'ACEITE-CI-01',$4,$4)",[acceptedProposal,abrahim,legalClient,now]);
 await pool.query("INSERT INTO purchase_orders(id,owner_id,client_id,proposal_id,reference,received_date,status,created_at,updated_at) VALUES($1,$2,$3,$4,'CLIENT-PO-CI-001','2026-11-28','registered',$5,$5)",[customerPO,abrahim,legalClient,acceptedProposal,now]);
 await pool.query("INSERT INTO contracts(id,owner_id,client_id,proposal_id,purchase_order_id,reference,scope,starts_on,status,signed_reference,created_at,updated_at) VALUES($1,$2,$3,$4,$5,'CT-CI-001','Synthetic active service','2026-11-28','active','SIGN-CI-001',$6,$6)",[activeContract,abrahim,legalClient,acceptedProposal,customerPO,now]);
 const origin=(who:string,body:Record<string,unknown>)=>commercialOriginsPost(post(who,body),np(tenantA,needId));
 const originLink={commandKey:randomUUID(),sourceType:'proposal',sourceId:acceptedProposal};
 assert.equal((await origin(employee,originLink)).status,403,'employee cannot bind native proposal');
 assert.equal((await origin(otherOwner,originLink)).status,404,'other tenant cannot bind a source');
 assert.equal((await origin(rafael,originLink)).status,403,'co-owner cannot post in the ledger principal of the OS');
 assert.equal((await origin(abrahim,{...originLink,sourceId:randomUUID()})).status,409,'forged proposal identity rejected');
 assert.equal((await origin(abrahim,originLink)).status,201,'native accepted proposal linked');
 assert.equal((await origin(abrahim,originLink)).status,200,'identical commercial source command idempotent');
 assert.equal((await origin(abrahim,{commandKey:randomUUID(),sourceType:'contract',sourceId:activeContract})).status,201,'active contract linked to accepted proposal');
 assert.equal((await origin(abrahim,{commandKey:randomUUID(),sourceType:'customer_po',sourceId:customerPO})).status,201,'customer PO linked to same native client/proposal');
 const origins=await commercialOriginsGet(get(rafael),np(tenantA,needId));
 assert.equal(origins.status,200);
 const commerce=await origins.json() as any;
 assert.equal(commerce.status,'CANONICAL_SOURCES_LINKED');
 assert.equal(commerce.sources.length,3);
 assert.ok(commerce.sources.every((x:any)=>x.verified),'canonical chain remains verifiable');
 assert.equal((await commercialOriginsGet(get(employee),np(tenantA,needId))).status,403,'employee cannot inspect native business contracts');

 // (4) planning separate from actuals; (5) explicit release before assignment
 assert.equal((await cmd(abrahim,tenantA,needId,{command:'assign',employeeActorId:employee})).status,409,'no assignment before release');
 assert.equal((await cmd(abrahim,tenantA,needId,{command:'release'})).status,409,'release needs a plan');
 const plan=await cmd(abrahim,tenantA,needId,{command:'set_plan',lines:[
  {kind:'team',resourceRef:'Equipe A',quantityMilli:2000,unit:'pessoa'},{kind:'vehicle',resourceRef:'Veículo ficticio V1',quantityMilli:1000,unit:'un'},
  {kind:'material',resourceRef:'Material M1',quantityMilli:5500,unit:'kg'},{kind:'hours',resourceRef:'Horas campo',quantityMilli:16000,unit:'h'}]});
 assert.equal(plan.status,200);
 assert.equal((await cmd(abrahim,tenantA,needId,{command:'release'})).status,409,'release requires canonical OS authorization');
 const auth=await orderCommand(post(rafael,{id:orderId,version:1,key:randomUUID(),command:'authorize'}));
 assert.equal(auth.status,201,JSON.stringify(await auth.clone().json()));
 assert.equal((await orderDetail(get(rafael),{params:Promise.resolve({id:orderId})})).status,200,'co-owner sees order');
 assert.equal((await orderDetail(get(admin),{params:Promise.resolve({id:orderId})})).status,404,'admin not owner of linked OS');
 const auditRequest=(who:string)=>setTestIdentity(new Request('http://localhost/api/orders/'+orderId+'/audit'),who);
 assert.equal((await orderAudit(auditRequest(rafael),{params:Promise.resolve({id:orderId})})).status,200,
  'verified active tenant co-owner can inspect the linked OS append-only audit trace');
 assert.equal((await orderAudit(auditRequest(admin),{params:Promise.resolve({id:orderId})})).status,404,
  'unverified admin remains unable to inspect the linked OS audit trace');
 assert.equal((await orderAudit(auditRequest(otherOwner),{params:Promise.resolve({id:orderId})})).status,404,
  'owner from another tenant remains unable to inspect the linked OS audit trace');
 const otherOwnerWorklist=await (await orderList(get(rafael))).json() as any;
 assert.ok(otherOwnerWorklist.items.some((x:any)=>x.id===orderId),'verified co-owner sees linked order in canonical worklist');
 assert.equal((await cmd(admin,tenantA,needId,{command:'release'})).status,403,'admin cannot release');
 assert.equal((await cmd(abrahim,tenantA,needId,{command:'release'})).status,200);
 const pendingMonitorResponse=await ownerMonitorGet(get(abrahim),tp(tenantA));
 assert.equal(pendingMonitorResponse.status,200,'owner sees unassigned released need in their tenant');
 const pendingMonitor=await pendingMonitorResponse.json() as any;
 assert.equal(pendingMonitor.summary.unassigned,1);
 assert.ok(pendingMonitor.items.some((x:any)=>x.needId===needId&&x.assignmentId===null));
 assert.equal((await ownerMonitorGet(get(employee),tp(tenantA))).status,403,
  'operator never sees the owner monitor');
 assert.equal((await ownerMonitorGet(get(otherOwner),tp(tenantA))).status,404,
  'foreign tenant cannot access monitoring');
 // Concrete supply chain and workforce transactions before the assignment.
 // Neither a draft OS nor a tenant outsider can reserve this stock.
 const materialId=randomUUID(),materialReservationId=randomUUID();
 assert.equal((await logisticsGet(get(employee),np(tenantA,needId))).status,403);
 assert.equal((await logisticsGet(get(otherOwner),np(tenantA,needId))).status,404);
 const initialLogistics=await (await logisticsGet(get(abrahim),np(tenantA,needId))).json() as any;
 assert.equal(initialLogistics.status,'ATTENTION_REQUIRED','planned materials and staff cannot invent reservations or bookings');
 assert.equal(initialLogistics.summary.plannedMaterialLines,1);
 assert.equal(initialLogistics.summary.plannedResourceLines,2);
 assert.equal(initialLogistics.canMutate,true);
 const ownerView=await (await logisticsGet(get(rafael),np(tenantA,needId))).json() as any;
 assert.equal(ownerView.canMutate,false,'co-owner can inspect but cannot post into other financial/stock principal');
 const inv=(who:string,data:Record<string,unknown>)=>inventoryPost(post(who,data));
 assert.equal((await inv(abrahim,{type:'create',id:materialId,sku:'CI-'+materialId.slice(0,8),name:'Material Ficticio',unit:'kg',minimum:'0'})).status,201);
 const mapLine={commandKey:randomUUID(),resourceRef:'Material M1',unit:'kg',itemId:materialId};
 assert.equal((await bindMaterial(post(employee,mapLine),np(tenantA,needId))).status,403);
 assert.equal((await bindMaterial(post(otherOwner,mapLine),np(tenantA,needId))).status,404);
 assert.equal((await bindMaterial(post(rafael,mapLine),np(tenantA,needId))).status,403,
  'second controller cannot bind a SKU in the financial/stock principal of the OS creator');
 assert.equal((await bindMaterial(post(abrahim,{...mapLine,unit:'m³'}),np(tenantA,needId))).status,409,
  'source line must match the approved plan exactly, no implicit unit conversion');
 const mapped=await bindMaterial(post(abrahim,mapLine),np(tenantA,needId));
 assert.equal(mapped.status,201,JSON.stringify(await mapped.clone().json()));
 const firstLink=await mapped.json() as any;
 assert.equal(firstLink.state,'CATALOG_LINKED');
 assert.equal(firstLink.summary.linked,1);
 assert.equal(firstLink.materials[0].itemId,materialId);
 assert.equal((await bindMaterial(post(abrahim,mapLine),np(tenantA,needId))).status,200,
  'a second submission of the same commandKey is idempotent');
 assert.equal((await bindMaterial(post(abrahim,{...mapLine,commandKey:randomUUID()}),np(tenantA,needId))).status,409,
  'the same planned material cannot silently change its immutable SKU');
 const secondOwnerView=await materialDossier(get(rafael),np(tenantA,needId));
 assert.equal(secondOwnerView.status,200);
 assert.equal((await secondOwnerView.json() as any).ownerCanBind,false);
 // W12: a real supplier PO line can fund material demand exactly once across services.
 const purchaseSupplier=randomUUID(),purchaseId=randomUUID(),purchaseLineId=randomUUID();
 await pool.query("INSERT INTO suppliers(id,owner_id,legal_name,document,created_at,updated_at,request_hash) VALUES($1,$2,'Fornecedor ficticio de material',$3,$4,$4,'ci-supply')",[purchaseSupplier,abrahim,'CI-'+purchaseSupplier,now]);
 await pool.query("INSERT INTO supplier_purchase_orders(id,owner_id,supplier_id,item_id,reference,quantity,unit_price,total,expected_on,status,created_at,updated_at,request_hash) VALUES($1,$2,$3,$4,$5,5500,10000,55000,'2027-01-01','approved',$6,$6,'ci-supply-po')",[purchaseId,abrahim,purchaseSupplier,materialId,'PO-CI-'+purchaseId.slice(0,8),now]);
 await pool.query("INSERT INTO supplier_purchase_order_lines(id,order_id,owner_id,item_id,position,quantity,unit_price,subtotal,created_at) VALUES($1,$2,$3,$4,1,5500,10000,55000,$5)",[purchaseLineId,purchaseId,abrahim,materialId,now]);
 const bindingId=(await pool.query('SELECT id FROM svc_material_plan_bindings WHERE need_id=$1',[needId])).rows[0].id as string;
 const allocateSupply=(who:string,input:Record<string,unknown>)=>supplyDemandPost(post(who,input),np(tenantA,needId));
 const supplyAllocation={commandKey:randomUUID(),materialBindingId:bindingId,purchaseOrderLineId:purchaseLineId,quantityMilli:5500};
 const beforePurchaseJourney=await journeyGet(get(rafael),np(tenantA,needId));
 assert.equal(beforePurchaseJourney.status,200,'journey must be readable before purchase allocation');
 assert.equal(((await beforePurchaseJourney.json() as any).steps.find((x:any)=>x.code==='PO_ALLOCATIONS'))?.state,
  'PENDING','canonical OS cannot claim supply coverage before an approved quantity allocation');
 assert.equal((await allocateSupply(employee,supplyAllocation)).status,403);
 assert.equal((await allocateSupply(otherOwner,supplyAllocation)).status,404);
 assert.equal((await allocateSupply(rafael,supplyAllocation)).status,403);
 assert.equal((await allocateSupply(abrahim,supplyAllocation)).status,201,'approved PO allocated to the planned SKU');
 assert.equal((await allocateSupply(abrahim,supplyAllocation)).status,200,'purchase allocation idempotent');
 assert.equal((await allocateSupply(abrahim,{...supplyAllocation,commandKey:randomUUID(),quantityMilli:1})).status,409,'PO cannot be overallocated across needs');
 const supplierDemand=await supplyDemandGet(get(rafael),np(tenantA,needId));
 assert.equal(supplierDemand.status,200);
 const demand=await supplierDemand.json() as any;
 assert.equal(demand.summary.covered,1);
 assert.equal(demand.materials[0].linkedPurchaseMilli,'5500');
 assert.equal(demand.materials[0].itemId,materialId);
 assert.equal(demand.materials[0].physicallyProvenUpperBoundMilli,'0',
  'approved purchase commitments must not masquerade as physically received material');
 const purchaseCancel=await procurementCommandWave12(post(abrahim,{
  key:randomUUID(),version:1,command:'cancel'
 }),{params:Promise.resolve({id:purchaseId})});
 assert.equal(purchaseCancel.status,409,'PO cannot abandon quantity committed to service order before receiving goods');
 assert.equal((await purchaseCancel.json() as {code:string}).code,'SUPPLY_DEMAND_COMMITTED');
 assert.equal((await pool.query('SELECT status FROM supplier_purchase_orders WHERE id=$1',[purchaseId])).rows[0].status,'approved');
 assert.equal((await supplyDemandGet(get(employee),np(tenantA,needId))).status,403);

 const foreignSku=randomUUID();
 assert.equal((await inv(abrahim,{type:'create',id:foreignSku,sku:'CI-'+foreignSku.slice(0,8),
  name:'Material estranho ao plano',unit:'kg',minimum:'0'})).status,201);
 assert.equal((await inv(abrahim,{type:'move',id:randomUUID(),itemId:foreignSku,
  direction:'in',quantity:'4',reference:'Synthetic other inventory item',orderId:null})).status,201);
 const diverted=await inv(abrahim,{type:'reserve',id:randomUUID(),itemId:foreignSku,
  sourceDocumentType:'service-order',sourceDocumentId:orderId,
  quantity:'1',reference:'Attempt substitute other SKU with physical available stock'});
 assert.equal(diverted.status,409,'stock availability cannot bypass approved plan SKU');
 assert.equal((await diverted.clone().json() as {code:string}).code,'MATERIAL_SKU_NOT_PLANNED');
 const excessive=await inv(abrahim,{type:'reserve',id:randomUUID(),itemId:materialId,
  sourceDocumentType:'service-order',sourceDocumentId:orderId,
  quantity:'6',reference:'Attempt allocate more than approved planned material'});
 assert.equal(excessive.status,409,'binding limits stock reservations to approved quantity');
 assert.equal((await inv(abrahim,{type:'move',id:randomUUID(),itemId:materialId,direction:'in',quantity:'10',reference:'Synthetic receipt into inventory',orderId:null})).status,201);
 const reserve={type:'reserve',id:materialReservationId,itemId:materialId,sourceDocumentType:'service-order',
  sourceDocumentId:orderId,quantity:'5.5',reference:'Material for synthetic service order'};
 assert.equal((await inv(abrahim,reserve)).status,201);
 const allocationId=randomUUID();
 const allocation={id:allocationId,orderId,resourceType:'professional',resourceId:professional,
  startsAt:'2026-12-10T08:00:00.000Z',endsAt:'2026-12-10T17:00:00.000Z'};
 assert.equal((await allocateResource(post(abrahim,allocation))).status,201,'booked staff capacity must persist in canonical resource calendar');
 const linkedLogistics=await (await logisticsGet(get(rafael),np(tenantA,needId))).json() as any;
 assert.equal(linkedLogistics.status,'EVIDENCE_RECORDED','stock reservation and staff booking have persisted evidence');
 assert.equal(linkedLogistics.summary.reservationCount,1);
 assert.equal(linkedLogistics.summary.activeAllocationCount,1);
 const canProceed=await fulfillment(get(abrahim),np(tenantA,needId));
 assert.equal(canProceed.status,200);
 const gate=await canProceed.json() as any;
 assert.equal(gate.status,'GAPS_OPEN','unmatched free text vehicle is not verified just because one staff member was booked');
 assert.equal(gate.findings.find((x:any)=>x.code==='PLAN_RESOURCE_COVERAGE').ok,false);
 assert.equal(gate.findings.find((x:any)=>x.code==='PLAN_MATERIAL_COVERAGE').ok,true,
  'explicit immutable SKU binding plus 5.5kg reserved must satisfy material coverage');
 assert.equal((await fulfillment(get(employee),np(tenantA,needId))).status,403);
 assert.equal((await fulfillment(get(otherOwner),np(tenantA,needId))).status,404);
 assert.equal((await fulfillment(get(rafael),np(tenantA,needId))).status,200);
 const bypass=await orderCommand(post(abrahim,{id:orderId,version:2,key:randomUUID(),command:'start'}));
 assert.equal(bypass.status,409,'canonical start cannot bypass employee receipt');
 assert.equal((await cmd(abrahim,tenantA,needId,{command:'set_plan',lines:[{kind:'team',resourceRef:'x',quantityMilli:1,unit:'p'}]})).status,409,'plan frozen');
 assert.equal((await cmd(abrahim,tenantA,needId,{...commercial,id:randomUUID()})).status,409,'commercial terms frozen after release');
 assert.equal((await cmd(abrahim,tenantA,needId,{command:'register_price_line',id:randomUUID(),kind:'material',itemRef:'Outro material',quantityMilli:1000,unit:'kg',internalUnitCostCents:1000})).status,409,'price revision forbidden after release');
 await assert.rejects(()=>pool.query('DELETE FROM svc_plan_lines WHERE need_id=$1',[needId]),/APPEND_ONLY/);
 // (6) authenticated link, assignment, inbox events
 assert.equal((await cmd(abrahim,tenantA,needId,{command:'assign',employeeActorId:employee})).status,409,'unlinked employee');
 const lk=(who:string,actorId:string,prof:string)=>linkEmployee(post(who,{commandKey:randomUUID(),employeeActorId:actorId,professionalId:prof}),tp(tenantA));
 assert.equal((await lk(admin,employee,professional)).status,403);
 assert.equal((await lk(abrahim,outsider,professional)).status,404,'link target must be tenant member');
 assert.equal((await lk(abrahim,admin,professional)).status,404,'non-operator cannot be linked');
 assert.equal((await lk(abrahim,employee2,professional2)).status,404,'operator without personal login cannot be linked');
 const employeeLink={commandKey:randomUUID(),employeeActorId:employee,professionalId:professional};
 assert.equal((await linkEmployee(post(rafael,employeeLink),tp(tenantA))).status,201);
 assert.equal((await linkEmployee(post(rafael,employeeLink),tp(tenantA))).status,200,'same command replays safely');
 const auditLink=await pool.query(
  "SELECT count(*)::int AS n FROM enterprise_permission_events WHERE tenant_id=$1 AND action='employee.professional.linked' AND resource_id=$2",
  [tenantA,employee]);
 assert.equal(Number(auditLink.rows[0]?.n),1,'replay must not duplicate audit evidence');
 const readiness=await database().transaction(q=>serviceGoReadiness(q,tenantA,abrahim,'individual'));
 assert.equal(readiness.status,'READY_FOR_PERSONAL_UAT','all three synthetic actors are configured and linked');
 assert.equal(readiness.findings.every(x=>x.ok),true);
 // GO must use the same accounting invariants as the posting handlers. Legacy
 // or manually corrupted rules must never make the readiness check say READY.
 const billingRule=(await pool.query(
  "SELECT id,debit_account_id,credit_account_id FROM accounting_posting_rules WHERE actor_id=$1 AND source_type='invoice_billing'",
  [abrahim])).rows[0];
 const receiptRule=(await pool.query(
  "SELECT id,debit_account_id,credit_account_id FROM accounting_posting_rules WHERE actor_id=$1 AND source_type='receivable_receipt'",
  [abrahim])).rows[0];
 const unrelatedAsset=randomUUID();
 await pool.query("INSERT INTO chart_accounts(id,code,name,type,active,created_at,actor_id,request_hash) VALUES($1,$2,'Unrelated asset','asset',1,$3,$4,$5)",
  [unrelatedAsset,'OTHER-'+abrahim.slice(0,8),now,abrahim,'synthetic-go-invariant']);
 const expectFinancialNoGo=async(label:string)=>{
  const result=await database().transaction(q=>serviceGoReadiness(q,tenantA,abrahim,'individual'));
  assert.equal(result.status,'NO_GO',`${label}: invalid ledger rules must not be certified as READY`);
  assert.equal(result.findings.find(x=>x.code==='dual_owner_financial_posting')?.ok,false,
   `${label}: financial posting finding must identify the incomplete owner configuration`);
 };
 await pool.query("UPDATE chart_accounts SET type='liability' WHERE id=$1",[billingRule.debit_account_id]);
 try{await expectFinancialNoGo('invoice debit must be asset/receivables');}
 finally{await pool.query("UPDATE chart_accounts SET type='asset' WHERE id=$1",[billingRule.debit_account_id]);}
 await pool.query("UPDATE chart_accounts SET type='asset' WHERE id=$1",[billingRule.credit_account_id]);
 try{await expectFinancialNoGo('invoice credit must be revenue');}
 finally{await pool.query("UPDATE chart_accounts SET type='revenue' WHERE id=$1",[billingRule.credit_account_id]);}
 await pool.query("UPDATE chart_accounts SET type='liability' WHERE id=$1",[receiptRule.debit_account_id]);
 try{await expectFinancialNoGo('receipt debit must be cash/bank asset');}
 finally{await pool.query("UPDATE chart_accounts SET type='asset' WHERE id=$1",[receiptRule.debit_account_id]);}
 await pool.query('UPDATE accounting_posting_rules SET credit_account_id=$2 WHERE id=$1',[receiptRule.id,unrelatedAsset]);
 try{await expectFinancialNoGo('receipt credit must match invoice receivables debit');}
 finally{await pool.query('UPDATE accounting_posting_rules SET credit_account_id=$2 WHERE id=$1',[receiptRule.id,receiptRule.credit_account_id]);}
 assert.equal((await database().transaction(q=>serviceGoReadiness(q,tenantA,abrahim,'individual'))).status,
  'READY_FOR_PERSONAL_UAT','restoring valid same-owner AR/revenue and cash/AR rules restores GO');
 await assert.rejects(
  ()=>database().transaction(q=>serviceGoReadiness(q,tenantA,otherOwner,'individual')),
  (error:any)=>error?.status===404,
  'an owner belonging only to another tenant must not probe tenant A readiness or learn its ledger state',
 );
 await pool.query("UPDATE professionals SET status='inactive' WHERE id=$1",[professional]);
 const professionalInactive=await database().transaction(q=>serviceGoReadiness(q,tenantA,abrahim,'individual'));
 assert.equal(professionalInactive.status,'NO_GO','inactive professionals cannot certify field readiness');
 assert.equal((await cmd(rafael,tenantA,needId,{command:'assign',employeeActorId:employee})).status,409,
  'released OS must reject inactive professional assignment');
 await pool.query("UPDATE professionals SET status='active' WHERE id=$1",[professional]);
 const disabledMode=await database().transaction(q=>serviceGoReadiness(q,tenantA,abrahim,'shared'));
 assert.equal(disabledMode.status,'NO_GO','shared actor mode must fail an integral GO');
 assert.equal((await database().transaction(q=>serviceGoReadiness(q,tenantA,admin,'individual')).catch(()=>null)),null,'admins cannot self-approve GO');
 assert.equal((await lk(rafael,employee,professional2)).status,409);
 const asg=await cmd(rafael,tenantA,needId,{command:'assign',employeeActorId:employee});assert.equal(asg.status,200);
 const assignmentId=asg.body.assignmentId as string;
 const assignedMonitor=await (await ownerMonitorGet(get(abrahim),tp(tenantA))).json() as any;
 const monitored=assignedMonitor.items.find((x:any)=>x.assignmentId===assignmentId);
 assert.equal(assignedMonitor.summary.unassigned,0);
 assert.equal(assignedMonitor.summary.awaitingReceipt,1);
 assert.equal(monitored?.operatorLogin,'test-employee');
 assert.equal(monitored?.operatorEligible,true);
 assert.equal(monitored?.received,false);
 assert.equal(monitored?.viewed,false);
 assert.ok(!('commercialLimitCents' in monitored)&&!('commercialTerms' in monitored),
  'manager monitor excludes restricted financials');
 let inbox=await (await inboxGet(get(employee),tp(tenantA))).json() as any;
 assert.deepEqual(inbox.items[0].events,['assigned']);
 assert.deepEqual(validateEmployeeInbox(inbox)[0].events,['assigned'],
  'UI must preserve newly assigned work without ever inventing received or viewed events');
 assert.equal((await inboxGet(get(otherOwner),tp(tenantA))).status,404,
  'owner of another company cannot enumerate field work in this company');
 const controllerInbox=await inboxGet(get(abrahim),tp(tenantA));
 assert.equal(controllerInbox.status,200);
 assert.equal(validateEmployeeInbox(await controllerInbox.json()).length,0,
  'controller access cannot impersonate the individual worker inbox');
 assert.ok(!('commercialLimitCents' in inbox.items[0])&&!('commercialTerms' in inbox.items[0]));
 assert.equal((await (await inboxGet(get(employee2),tp(tenantA))).json() as any).items.length,0,'other employee sees nothing');
 // (7) execution only after receipt, only by the assigned employee
 assert.equal((await cmd(employee,tenantA,needId,{command:'start_execution',assignmentId})).status,409,'not received yet');
 assert.equal((await cmd(employee,tenantA,needId,{command:'mark_received',assignmentId})).status,409,'must view first');
 assert.equal((await cmd(employee2,tenantA,needId,{command:'mark_viewed',assignmentId})).status,404,'not own assignment');
 assert.equal((await cmd(abrahim,tenantA,needId,{command:'mark_received',assignmentId})).status,404,'owner cannot fake receipt');
 assert.equal((await cmd(employee,tenantA,needId,{command:'mark_viewed',assignmentId})).status,200);
 assert.equal((await cmd(employee,tenantA,needId,{command:'mark_received',assignmentId})).status,200);
 const receiptMonitor=await (await ownerMonitorGet(get(rafael),tp(tenantA))).json() as any;
 assert.equal(receiptMonitor.summary.awaitingReceipt,0);
 const confirmed=receiptMonitor.items.find((x:any)=>x.assignmentId===assignmentId);
 assert.equal(confirmed?.viewed,true);
 assert.equal(confirmed?.received,true);
 assert.equal((await cmd(employee2,tenantA,needId,{command:'start_execution',assignmentId})).status,404);
 const started=await cmd(employee,tenantA,needId,{command:'start_execution',assignmentId});
 assert.equal(started.status,200);
 assert.equal(started.body.orderStatus,'executing');
 // W12: authenticated clock events and distinct owner review are real persisted time evidence.
 const timeCommand=(who:string,data:Record<string,unknown>)=>employeeTimePost(post(who,data),np(tenantA,needId));
 const startTime={action:'start',commandKey:randomUUID(),assignmentId};
 assert.equal((await timeCommand(employee2,startTime)).status,404,'other employee may not start someone else session');
 assert.equal((await timeCommand(employee,startTime)).status,201);
 assert.equal((await timeCommand(employee,startTime)).status,200,'clock-in idempotency');
 assert.equal((await timeCommand(employee,{...startTime,commandKey:randomUUID()})).status,409,'one employee cannot clock into two active shifts');
 const timeStarted=await employeeTimeGet(get(employee),np(tenantA,needId));
 assert.equal(timeStarted.status,200);
 const running=(await timeStarted.json() as any).events.find((x:any)=>x.kind==='start');
 assert.ok(running?.id,'server-generated time start is persisted');
 assert.equal((await timeCommand(employee,{action:'stop',commandKey:randomUUID(),assignmentId,startEventId:randomUUID()})).status,409,'cannot stop a foreign session');
 assert.equal((await timeCommand(employee,{action:'stop',commandKey:randomUUID(),assignmentId,startEventId:running.id})).status,201,'real session stopped');
 const timeEvents=(await (await employeeTimeGet(get(rafael),np(tenantA,needId))).json() as any).events;
 const stopped=timeEvents.find((x:any)=>x.kind==='stop');
 assert.ok(stopped,'stop event has persisted provenance');
 assert.equal((await timeCommand(employee,{action:'review',commandKey:randomUUID(),stopEventId:stopped.id,decision:'accepted',reason:'Conferido na OS'})).status,403,'worker cannot review own time');
 assert.equal((await timeCommand(rafael,{action:'review',commandKey:randomUUID(),stopEventId:stopped.id,decision:'accepted',reason:'Jornada confirmada por controlador'})).status,201,'controller accepts independent employee time');
 const reviewed=(await (await employeeTimeGet(get(rafael),np(tenantA,needId))).json() as any);
 assert.equal(reviewed.summary.pendingReviews,0);
 assert.equal((await employeeTimeGet(get(otherOwner),np(tenantA,needId))).status,404);
 // W12 quality: critical issue blocks real work and has immutable independent resolution.
 const holdCommand=(who:string,data:Record<string,unknown>)=>qualityPost(post(who,data),np(tenantA,needId));
 const opened=await holdCommand(employee,{action:'open',commandKey:randomUUID(),assignmentId,
  kind:'safety',severity:'critical',description:'Ponto perigoso identificado durante a OS ficticia'});
 assert.equal(opened.status,201,'worker records real safety blocker');
 const issue=(await opened.json() as any).items[0];
 assert.ok(issue?.id);
 const blocked=await cmd(employee,tenantA,needId,{command:'record_actual',id:randomUUID(),assignmentId,
  line:{kind:'hours',resourceRef:'Horas campo',quantityMilli:1000,unit:'h'}});
 assert.equal(blocked.status,409,'critical quality event prevents production posting');
 assert.equal((await holdCommand(employee,{action:'decide',commandKey:randomUUID(),holdId:issue.id,
  decision:'resolved',reason:'Tentativa do próprio empregado de resolver o desvio'})).status,403);
 assert.equal((await holdCommand(rafael,{action:'decide',commandKey:randomUUID(),holdId:issue.id,
  decision:'resolved',reason:'Inspeção independente comprova segurança na execução'})).status,201);
 assert.equal((await qualityGet(get(rafael),np(tenantA,needId))).status,200);
 assert.equal((await qualityGet(get(otherOwner),np(tenantA,needId))).status,404);

 assert.equal((await bindMaterial(post(abrahim,{...mapLine,commandKey:randomUUID()}),np(tenantA,needId))).status,409,
  'SKU master-data cannot be changed after execution started');
 // Actual warehouse debit uses the exact reservation/source document, not an
 // unreserved direct movement; it remains observable from the OS dossier.
 const invConsume=await inventoryPost(post(abrahim,{
  type:'consume',id:randomUUID(),itemId:materialId,orderId,
  reservationId:materialReservationId,quantity:'2',reference:'Synthetic field material issued'
 }));
 assert.equal(invConsume.status,201,JSON.stringify(await invConsume.clone().json()));
 // W12: owner-only cost-to-serve does not invent a purchase receipt or material valuation.
 assert.equal((await costGet(get(employee),np(tenantA,needId))).status,403);
 assert.equal((await costGet(get(otherOwner),np(tenantA,needId))).status,404);
 const costView=await costGet(get(rafael),np(tenantA,needId));
 assert.equal(costView.status,200);
 const costEvidence=await costView.json() as any;
 assert.equal(costEvidence.actual.unvaluedEventCount,1,'manual stock inflow cannot be valued from a PO not received');
 assert.equal(costEvidence.actual.materialsEstimatedScaled,'0');
 assert.ok(costEvidence.warnings.some((w:string)=>w.includes('NÃO SOMAR')));

 // Regression across #391 + #392: a managed service may not forge a direct
 // warehouse exit after reserving materials, even when unreserved stock remains.
 const unmanagedOut=await inventoryPost(post(abrahim,{
  type:'move',id:randomUUID(),itemId:materialId,direction:'out',
  quantity:'1',reference:'Attempted bypass of governed service reservation',
  orderId,
 }));
 assert.equal(unmanagedOut.status,409,'enterprise OS cannot bypass reservation/consumption audit through generic stock move');
 const afterMaterial=await (await logisticsGet(get(abrahim),np(tenantA,needId))).json() as any;
 assert.equal(afterMaterial.summary.consumptionEvents,1);
 assert.equal(afterMaterial.summary.brokenConsumptionEvidence,0);
 assert.equal(afterMaterial.consumption[0].sourceVerified,true);
 assert.equal(afterMaterial.reservations[0].consumedMilli,'2000');
 const fieldUpload=await putEvidence(employee,tenantA,needId,'field');
 assert.equal(fieldUpload.status,201,JSON.stringify(await fieldUpload.clone().json()));
 const fieldId=((await fieldUpload.json() as any).file.evidenceRef as string).slice('cisne-file:'.length);
 const secondAssignmentId=randomUUID();
 await pool.query('INSERT INTO svc_employee_links(tenant_id,employee_actor_id,professional_id,linked_by_actor_id) VALUES($1,$2,$3,$4)',
  [tenantA,employee2,professional2,abrahim]);
 await pool.query('INSERT INTO svc_assignments(id,tenant_id,need_id,employee_actor_id,assigned_by_actor_id,created_at) VALUES($1,$2,$3,$4,$5,$6)',
  [secondAssignmentId,tenantA,needId,employee2,abrahim,now]);
 // Real PostgreSQL array_agg returns NULL before any inbox event. Prove that the
 // authorized worker sees the new assignment and the frontend normalizes only events.
 const colleagueCredentials=await hashPersonalPassword('CI-Synthetic-Second-Worker-Personal-Login');
 await pool.query('INSERT INTO cisne_login_accounts(actor_id,login_handle,salt,password_hash) VALUES($1,$2,$3,$4)',
  [employee2,'ci-second-'+employee2.slice(0,8),colleagueCredentials.salt,colleagueCredentials.hash]);
 const untouched=await inboxGet(get(employee2),tp(tenantA));
 assert.equal(untouched.status,200);
 const rawInbox=await untouched.json() as {items:Array<{assignmentId:string;needId:string;events:string[]|null}>};
 const untouchedAssignment=rawInbox.items.find(item=>item.assignmentId===secondAssignmentId);
 assert.ok(untouchedAssignment,'a newly assigned individual must find their own persisted work');
 assert.equal(untouchedAssignment.events,null,'an untouched assignment has no activity rows in PostgreSQL');
 const normalized=validateEmployeeInbox(rawInbox);
 assert.deepEqual(normalized.find(item=>item.assignmentId===secondAssignmentId)?.events,[],
  'no-event assignments must display without pretending they were viewed or accepted');
 assert.equal((await inboxGet(get(otherOwner),tp(tenantA))).status,404);
 assert.equal((await inboxGet(get(employee),tp(tenantB))).status,404);
 await pool.query("INSERT INTO svc_evidence_files(id,tenant_id,need_id,assignment_id,category,filename,mime_type,byte_size,sha256,contents,uploaded_by_actor_id) VALUES($1,$2,$3,$4,'field','colleague.pdf','application/pdf',$5,$6,$7,$8)",
  [randomUUID(),tenantA,needId,secondAssignmentId,pdfEvidence.length,createHash('sha256').update(pdfEvidence).digest('hex'),pdfEvidence,employee2]);
 const secondFieldId=(await pool.query("SELECT id FROM svc_evidence_files WHERE tenant_id=$1 AND need_id=$2 AND assignment_id=$3",[tenantA,needId,secondAssignmentId])).rows[0].id as string;
 const bytes=await evidenceFile(get(employee),evidenceParams(tenantA,needId,fieldId));
 assert.equal(bytes.status,200);
 assert.deepEqual(Buffer.from(await bytes.arrayBuffer()),pdfEvidence);
 assert.equal((await evidenceFile(get(employee2),evidenceParams(tenantA,needId,fieldId))).status,404,'unassigned employee cannot access evidence');
 assert.equal((await evidenceFile(get(employee),evidenceParams(tenantA,needId,secondFieldId))).status,404,'assigned employee cannot download another assignment evidence');
 const ownFieldList=await evidenceList(setTestIdentity(new Request('http://localhost/list?category=field'),employee),np(tenantA,needId));
 assert.equal(ownFieldList.status,200);
 assert.deepEqual(((await ownFieldList.json() as any).items as any[]).map(x=>x.id),[fieldId],'employee listing includes only own assignment evidence');
 const colleagueFieldList=await evidenceList(setTestIdentity(new Request('http://localhost/list?category=field'),employee2),np(tenantA,needId));
 assert.equal(colleagueFieldList.status,200);
 assert.deepEqual(((await colleagueFieldList.json() as any).items as any[]).map(x=>x.id),[secondFieldId]);
 const ownerListing=await evidenceList(setTestIdentity(new Request('http://localhost/list?category=field'),abrahim),np(tenantA,needId));
 assert.equal(ownerListing.status,200);
 assert.equal((await ownerListing.json() as any).items.length,2,'verified owner can list both assignments');
 assert.deepEqual((await pool.query('SELECT status,version FROM service_orders WHERE id=$1',[orderId])).rows[0],{status:'executing',version:3});
 assert.equal((await pool.query("SELECT count(*)::int AS n FROM order_events WHERE order_id=$1 AND command='start'",[orderId])).rows[0].n,1);
 inbox=await (await inboxGet(get(employee),tp(tenantA))).json();
 assert.deepEqual(inbox.items[0].events,['assigned','viewed','received']);assert.equal(inbox.items[0].status,'executing');
 // Field events cannot rewrite the plan; pausing prohibits new production quantities.
 const field=(eventType:string,more:Record<string,unknown>={})=>cmd(employee,tenantA,needId,{command:'record_field_event',id:randomUUID(),assignmentId,eventType,description:'Observação de campo auditada',...more});
 const fieldState=(who:string,assignment:string)=>fieldPreflight(setTestIdentity(new Request(
  'http://localhost/api/enterprise/tenants/'+tenantA+'/service-needs/'+needId+
  '/commands?assignmentId='+assignment),who),np(tenantA,needId));
 assert.equal((await fieldState(outsider,assignmentId)).status,404,'outsider cannot inspect assigned field state');
 assert.equal((await fieldState(employee2,assignmentId)).status,404,'colleague cannot see another assignment');
 assert.equal((await fieldState(employee,'bogus')).status,400);
 assert.equal((await fieldState(employee,assignmentId)).status,200);
 assert.equal((await field('pause')).status,200);
 const paused=await fieldState(employee,assignmentId);
 const pausedStatus=await paused.json() as {paused:boolean;canRecordProduction:boolean};
 assert.equal(pausedStatus.paused,true);
 assert.equal(pausedStatus.canRecordProduction,false);
 assert.equal((await field('odometer',{quantityMilli:18500200,unit:'km'})).status,409,'meter cannot accrue during pause');
 assert.equal((await field('occurrence')).status,200,'safety incidents can be captured while paused');
 assert.equal((await cmd(employee,tenantA,needId,{command:'submit_work_report',id:randomUUID(),assignmentId,summary:'Relatório indevido em paralisação'})).status,409);
 assert.equal((await cmd(employee,tenantA,needId,{command:'record_actual',assignmentId,id:randomUUID(),line:{kind:'hours',resourceRef:'Horas campo',quantityMilli:1000,unit:'h'}})).status,409,'no work during pause');
 assert.equal((await field('pause')).status,409,'cannot pause twice');
 assert.equal((await field('resume')).status,200);
 assert.equal((await (await fieldState(employee,assignmentId)).json() as {canRecordProduction:boolean}).canRecordProduction,true);
 assert.equal((await field('odometer',{quantityMilli:18500200,unit:'km'})).status,200);
 assert.equal((await field('odometer',{quantityMilli:18500000,unit:'km'})).status,409,'odometer cannot decrease');
 assert.equal((await field('photo',{evidenceRef:'foto-operacao-ficticia'})).status,200);
 // actuals stay separate from plan
 const act=await cmd(employee,tenantA,needId,{command:'record_actual',assignmentId,id:randomUUID(),line:{kind:'hours',resourceRef:'Horas campo',quantityMilli:17500,unit:'h'}});
 assert.equal(act.status,200);
 // Employee requests an additional without authorizing itself or viewing pricing.
 const requestId=randomUUID();
 assert.equal((await cmd(employee,tenantA,needId,{command:'request_additional',id:requestId,assignmentId,kind:'hour',description:'Duas horas extras',reason:'Espera técnica',quantityMilli:2000,unit:'h',evidenceRef:'boletim-ficticio-002'})).status,200);
 assert.equal((await cmd(admin,tenantA,needId,{command:'decide_additional',requestId,decision:'approved',reason:'Sem poderes'})).status,403);
 assert.equal((await cmd(rafael,tenantA,needId,{command:'decide_additional',requestId,decision:'approved',reason:'Preço não foi definido',approvedInternalCostCents:2800})).status,400,'a priced operational addition cannot be approved with NULL sale price');
 assert.equal((await pool.query('SELECT count(*)::int AS n FROM svc_additional_decisions WHERE request_id=$1',[requestId])).rows[0].n,0,'rejected unpriced decision must not persist an approval or audit side effect');
 assert.equal((await cmd(rafael,tenantA,needId,{command:'decide_additional',requestId,decision:'approved',reason:'Autorizado após evidência',approvedInternalCostCents:2800,approvedSalePriceCents:4900})).status,200);
 assert.equal((await cmd(rafael,tenantA,needId,{command:'decide_additional',requestId,decision:'approved',reason:'Duplica decisão'})).status,409);
 const decision=await pool.query('SELECT decision,approved_internal_cost_cents,approved_sale_price_cents FROM svc_additional_decisions WHERE request_id=$1',[requestId]);
 assert.equal(decision.rows[0].decision,'approved');
 assert.equal(Number(decision.rows[0].approved_internal_cost_cents),2800);
 // Financial ceiling includes all approved additions; a rejected request has no price.
 const overLimitId=randomUUID();
 assert.equal((await cmd(employee,tenantA,needId,{command:'request_additional',id:overLimitId,assignmentId,kind:'hour',description:'Horas extras acima do limite',reason:'Tempo não previsto no escopo',quantityMilli:3000,unit:'h',evidenceRef:'boletim-teto-ficticio'})).status,200);
 assert.equal((await cmd(rafael,tenantA,needId,{command:'decide_additional',requestId:overLimitId,decision:'approved',reason:'Tenta exceder orçamento',approvedInternalCostCents:0,approvedSalePriceCents:100000})).status,409,'commercial ceiling includes base global price and past accepted extras');
 assert.equal((await cmd(abrahim,tenantA,needId,{command:'decide_additional',requestId:overLimitId,decision:'rejected',reason:'Custo comercial ultrapassaria o limite',approvedSalePriceCents:100000})).status,400,'rejected additions cannot record approved values');
 assert.equal((await cmd(abrahim,tenantA,needId,{command:'decide_additional',requestId:overLimitId,decision:'rejected',reason:'Limite comercial impede a aprovação'})).status,200);

 // (8) additionals: append-only, owner-authorized, reason and evidence, history preserved
 const add1=randomUUID(),add2=randomUUID();
 const mk=(who:string,id:string,sup:string|null)=>cmd(who,tenantA,needId,{command:'add_additional',id,supersedesId:sup,description:'Escavação extra fictícia',reason:'Obstrução não prevista',evidenceRef:'foto-ficticia-001'});
 assert.equal((await mk(employee,add1,null)).status,403,'employee cannot self-authorize');
 assert.equal((await mk(abrahim,add1,null)).status,200);
 assert.equal((await mk(rafael,add2,add1)).status,200);
 await assert.rejects(()=>pool.query("UPDATE svc_additionals SET reason='x' WHERE id=$1",[add1]),/APPEND_ONLY/);
 await assert.rejects(()=>pool.query('DELETE FROM svc_additionals WHERE id=$1',[add1]),/APPEND_ONLY/);
 await assert.rejects(()=>pool.query('UPDATE svc_actual_lines SET quantity_milli=1'),/APPEND_ONLY/);
 await assert.rejects(()=>pool.query('DELETE FROM svc_inbox_events'),/APPEND_ONLY/);
 await assert.rejects(()=>pool.query('UPDATE svc_need_events SET actor_id=$1 WHERE need_id=$2',['forged',needId]),/APPEND_ONLY/);

 // (9) Real field closure: employee request, owner return, correction, owner approval.
 // Generic complete/cancel cannot bypass the independently audited service-need flow.
 assert.equal((await orderCommand(post(abrahim,{id:orderId,version:3,key:randomUUID(),command:'complete'}))).status,409);
 assert.equal((await orderCommand(post(rafael,{id:orderId,version:3,key:randomUUID(),command:'cancel'}))).status,409);
 assert.equal((await cmd(rafael,tenantA,needId,{command:'review_work_report',reportId:randomUUID(),decision:'accepted',reason:'Sem relatório'})).status,409);
 assert.equal((await cmd(employee2,tenantA,needId,{command:'submit_work_report',id:randomUUID(),assignmentId,summary:'Tentativa de terceiro sem atribuição'})).status,404);
 const report1=randomUUID(),report2=randomUUID();
 assert.equal((await cmd(employee,tenantA,needId,{command:'submit_work_report',id:randomUUID(),assignmentId,summary:'Evidência de outra categoria',evidenceRef:commercialRef})).status,409);
 assert.equal((await cmd(employee,tenantA,needId,{command:'submit_work_report',id:report1,assignmentId,summary:'Atividades concluídas, sujeito à conferência do plano e evidências.',evidenceRef:'cisne-file:'+fieldId})).status,200);
 assert.equal((await cmd(employee,tenantA,needId,{command:'record_actual',id:randomUUID(),assignmentId,line:{kind:'hours',resourceRef:'Horas campo',quantityMilli:1000,unit:'h'}})).status,409,'new actual locked during owner review');
 assert.equal((await cmd(admin,tenantA,needId,{command:'review_work_report',reportId:report1,decision:'accepted',reason:'Sem permissão'})).status,403);
 const duringReview=await (await inboxGet(get(employee),tp(tenantA))).json() as any;
 assert.equal(duringReview.items[0].status,'review_pending');
 assert.equal(duringReview.items[0].workReview.status,'pending');
 assert.equal((await cmd(abrahim,tenantA,needId,{command:'review_work_report',reportId:report1,decision:'returned',reason:'Conferir duas horas de deslocamento'})).status,200);
 assert.equal((await pool.query('SELECT status FROM service_orders WHERE id=$1',[orderId])).rows[0].status,'executing');
 assert.equal((await cmd(rafael,tenantA,needId,{command:'review_work_report',reportId:report1,decision:'accepted',reason:'Tentar aceitar devolvido'})).status,409);
 assert.equal((await cmd(employee,tenantA,needId,{command:'record_actual',id:randomUUID(),assignmentId,line:{kind:'hours',resourceRef:'Horas campo',quantityMilli:2000,unit:'h'}})).status,200);
 assert.equal((await cmd(employee,tenantA,needId,{command:'submit_work_report',id:report2,assignmentId,summary:'Relatório corrigido com duas horas adicionais de deslocamento.',evidenceRef:'cisne-file:'+fieldId})).status,200);
 assert.equal((await cmd(rafael,tenantA,needId,{command:'review_work_report',reportId:report1,decision:'accepted',reason:'Relatório antigo'})).status,409,'cannot review an outdated report');
 assert.equal((await cmd(employee,tenantA,needId,{command:'review_work_report',reportId:report2,decision:'accepted',reason:'Tentativa indevida'})).status,403);
 const finish=await cmd(rafael,tenantA,needId,{command:'review_work_report',reportId:report2,decision:'accepted',reason:'Conferido e aceito mediante evidência operacional'});
 assert.equal(finish.status,200);assert.equal(finish.body.status,'completed');assert.equal(finish.body.readyForMeasurement,true);
 assert.deepEqual((await pool.query('SELECT status,version FROM service_orders WHERE id=$1',[orderId])).rows[0],{status:'completed',version:4});
 const closedAllocation=await pool.query(`SELECT a.status,a.row_version,e.command,e.version,e.actor_id,e.result->'source' AS source
  FROM resource_allocations a JOIN resource_allocation_events e ON e.allocation_id=a.id
  WHERE a.id=$1 AND e.command='release'`,[allocationId]);
 assert.equal(closedAllocation.rows.length,1,'accepted field report must release the linked OS booking');
 assert.equal(closedAllocation.rows[0].status,'released');
 assert.equal(Number(closedAllocation.rows[0].row_version),2);
 assert.equal(closedAllocation.rows[0].command,'release');
 assert.equal(Number(closedAllocation.rows[0].version),2);
 assert.equal(closedAllocation.rows[0].actor_id,rafael,'the independent owner reviewer is the auditable release actor');
 assert.deepEqual(closedAllocation.rows[0].source,{type:'serviceOrder',id:orderId,command:'complete'});
 assert.equal((await pool.query("SELECT count(*)::int AS n FROM resource_allocations WHERE owner_id=$1 AND resource_type='professional' AND resource_id=$2 AND status='active' AND starts_at<'2026-12-10T17:00:00Z' AND ends_at>'2026-12-10T08:00:00Z'",[abrahim,professional])).rows[0].n,0,'released capacity can be booked again');
 // W12: cross-domain journey observes actual facts and MUST NEVER declare human GO.
 assert.equal((await journeyGet(get(employee),np(tenantA,needId))).status,403);
 assert.equal((await journeyGet(get(otherOwner),np(tenantA,needId))).status,404);
 const journey=await journeyGet(get(rafael),np(tenantA,needId));
 assert.equal(journey.status,200,JSON.stringify(await journey.clone().json()));
 const journeyProof=await journey.json() as any;
 assert.equal(journeyProof.steps.length,26);
 assert.equal(journeyProof.goDecision,'PENDING_HUMAN_ACCEPTANCE');
 assert.equal(journeyProof.steps.find((x:any)=>x.code==='NATIVE_SOURCE')?.state,'VERIFIED');
 assert.equal(journeyProof.steps.find((x:any)=>x.code==='PO_ALLOCATIONS')?.state,'VERIFIED');
 assert.equal(journeyProof.steps.find((x:any)=>x.code==='QUALITY_CLEARED')?.state,'VERIFIED');
 assert.equal(journeyProof.steps.find((x:any)=>x.code==='TIMESHEETS_REVIEWED')?.state,'VERIFIED');
 assert.equal(journeyProof.steps.find((x:any)=>x.code==='REAL_UAT_SIGNOFF')?.state,'PENDING');
 assert.ok(journeyProof.summary.pending>=1,'technical CI must not sign-off the human UAT stage');


 // Tier 1 vertical slice: accepted report -> linked measurement -> independent approval -> billing -> A/R.
 assert.equal((await orderCommand(post(abrahim,{id:orderId,version:4,key:randomUUID(),command:'measure',description:'Medição genérica sem relatório',amount:'4500,00'}))).status,409,'generic endpoint cannot bypass accepted field report');
 const measureId=randomUUID(),measureKey=randomUUID();
 const prepare={action:'prepare',id:measureId,commandKey:measureKey,description:'Medição das horas e materiais conferidos na OS fictícia',amountCents:450000};
 assert.equal((await measurePost(admin,tenantA,needId,prepare)).status,403,'admin without verified dual ownership cannot measure');
 assert.equal((await measurePost(otherOwner,tenantA,needId,prepare)).status,404,'different tenant denied');
 assert.equal((await measurePost(abrahim,tenantA,needId,{...prepare,id:randomUUID(),commandKey:randomUUID(),amountCents:510000})).status,409,'commercial limit from original need is enforced');
 const measured=await measurePost(abrahim,tenantA,needId,prepare);
 assert.equal(measured.status,201,JSON.stringify(await measured.clone().json()));
 assert.equal((await measurePost(abrahim,tenantA,needId,prepare)).status,200,'same measurement command idempotent');
 assert.equal((await measurePost(abrahim,tenantA,needId,{...prepare,id:randomUUID(),commandKey:randomUUID()})).status,409,'one accepted report never gets duplicate measurement');
 assert.equal((await measurementGet(get(employee),np(tenantA,needId))).status,403,'commercial dossier inaccessible to employee');
 const draftMeas=await (await measurementGet(get(rafael),np(tenantA,needId))).json() as any;
 assert.equal(draftMeas.measurements[0].status,'draft');
 assert.equal(draftMeas.measurements[0].commercialSnapshot.authorizedCeilingCents,'499900');
 assert.equal(draftMeas.measurements[0].commercialSnapshot.reportId,report2);
 assert.equal(draftMeas.measurements[0].executedSnapshot.length,2);
 assert.equal((await orderCommand(post(abrahim,{id:measureId,version:1,key:randomUUID(),command:'approve_measurement'}))).status,409,'generic approval never bypasses four eyes');
 const approve={action:'approve',measurementId:measureId,commandKey:randomUUID(),reason:'Valores e relatório operacional conferidos pelo segundo controlador',expectedVersion:1};
 assert.equal((await measurePost(abrahim,tenantA,needId,approve)).status,403,'maker cannot authorize their measurement');
 assert.equal((await measurePost(admin,tenantA,needId,approve)).status,403,'non-owner cannot approve');
 const measurementApproval=await measurePost(rafael,tenantA,needId,approve);
 assert.equal(measurementApproval.status,201,JSON.stringify(await measurementApproval.clone().json()));
 assert.equal((await measurePost(rafael,tenantA,needId,approve)).status,200,'approval idempotency');
 await assert.rejects(()=>pool.query('DELETE FROM svc_measurement_approvals WHERE measurement_id=$1',[measureId]),/APPEND_ONLY/);
 const billingKey=randomUUID();
 const invoiceCommand={id:measureId,version:2,key:billingKey,command:'invoice',dueDate:'2026-12-20'};
 await pool.query("UPDATE accounting_posting_rules SET active=0 WHERE actor_id=$1 AND source_type='invoice_billing'",[abrahim]);
 assert.equal((await orderCommand(post(rafael,invoiceCommand))).status,409,'linked service cannot create unposted invoice with no configured AR/revenue rule');
 assert.equal((await pool.query('SELECT count(*)::int AS n FROM invoices WHERE measurement_id=$1',[measureId])).rows[0].n,0,'rejected invoice leaves no financial side effects');
 await pool.query("UPDATE accounting_posting_rules SET active=1 WHERE actor_id=$1 AND source_type='invoice_billing'",[abrahim]);
 const billed=await orderCommand(post(rafael,invoiceCommand));
 assert.equal(billed.status,201,JSON.stringify(await billed.clone().json()));
 const billingBody=await billed.json() as any;
 assert.ok(billingBody.resource?.invoiceId,'invoice identity must exist');
 assert.ok(billingBody.resource?.receivableId,'receivable identity must exist');
 assert.equal(billingBody.resource.amount,'45000000','native financial book stores R$ 4.500,00 as units of 1/10,000');
 assert.equal(billingBody.resource.accounting.status,'auto_posted','real configured dual-control AR/revenue rule must post the journal atomically');
 assert.ok(billingBody.resource.accounting.journalId,'journal must be linked in billing transaction');
 const journal=await pool.query('SELECT actor_id,status FROM journal_entries WHERE id=$1',[billingBody.resource.accounting.journalId]);
 assert.equal(journal.rows[0].actor_id,abrahim,'canonical OS financial ledger owns posted accounting, not the personal clicking identity');
 assert.equal(journal.rows[0].status,'posted');
 const invoiceLink=await pool.query('SELECT actor_id FROM accounting_invoice_links WHERE invoice_id=$1',[billingBody.resource.invoiceId]);
 assert.equal(invoiceLink.rows[0].actor_id,abrahim,'invoice origin links preserve canonical ledger ownership');
 const billAudit=await pool.query("SELECT actor_id,metadata FROM finance_audit_events WHERE entity_type='invoice' AND entity_id=$1 AND action='invoice_auto_posted'",[billingBody.resource.invoiceId]);
 assert.equal(billAudit.rows[0].actor_id,rafael,'audit preserves who actually initiated the invoice');
 assert.equal(JSON.parse(String(billAudit.rows[0].metadata)).ledgerOwnerId,abrahim,'ledger ownership must be retained in the immutable JSON audit payload');
 const postingToday=new Date().toISOString().slice(0,10);
 const currentMonthStart=postingToday.slice(0,8)+'01';
 const nextMonthStart=new Date(Date.UTC(Number(postingToday.slice(0,4)),Number(postingToday.slice(5,7)),1)).toISOString().slice(0,10);
 const closing=await database().transaction(q=>getPeriodCloseReadiness(q,abrahim,currentMonthStart,nextMonthStart));
 assert.equal(closing.blockingInvoices,0,'financial closure must recognize a verified co-owner posting into the canonical GL');

 assert.equal((await orderCommand(post(rafael,invoiceCommand))).status,200,'same controller invoice replay');
 const dossier=await (await measurementGet(get(abrahim),np(tenantA,needId))).json() as any;
 assert.equal(dossier.measurements[0].status,'billed');
 assert.equal(dossier.measurements[0].invoiceId,billingBody.resource.invoiceId);
 assert.equal(dossier.measurements[0].receivableId,billingBody.resource.receivableId);
 assert.equal(dossier.measurements[0].amountCents,450000);
 assert.equal(dossier.measurements[0].settledCents,'0');
 assert.equal((await controlTowerGet(get(employee),tp(tenantA))).status,403,'employees cannot access enterprise KPIs');
 assert.equal((await controlTowerGet(get(admin),tp(tenantA))).status,403,'admins without declaration cannot access owner financial indicators');
 assert.equal((await controlTowerGet(get(otherOwner),tp(tenantA))).status,404,'tenants must be invisible to outsiders');
 const tower=await (await controlTowerGet(get(abrahim),tp(tenantA))).json() as any;
 assert.equal(tower.kpis.completed,1);
 assert.equal(tower.finance.not_measured,0);
 assert.equal(tower.finance.awaiting_invoice,0);
 assert.equal(tower.finance.billed,1);
 assert.equal(tower.finance.billed_cents,'450000');
 // The canonical financial owner receives the cash in the same originating GL.
 const cashKey=randomUUID();
 const receiptCommand={receivableId:billingBody.resource.receivableId,amount:'10000000',
  effectiveDate:postingToday,reference:'Synthetic transfer - first installment',commandKey:cashKey};
 const payment=await recordReceipt(post(abrahim,receiptCommand));
 assert.equal(payment.status,201,JSON.stringify(await payment.clone().json()));
 const paymentResult=await payment.json() as any;
 assert.equal(paymentResult.resource.accounting.status,'auto_posted');
 assert.ok(paymentResult.resource.accounting.journalId);
 assert.equal((await recordReceipt(post(abrahim,receiptCommand))).status,200,'receipt retry cannot double-post cash');
 assert.equal((await recordReceipt(post(rafael,{...receiptCommand,commandKey:randomUUID()}))).status,404,'secondary administrator cannot post cash into the canonical financial ledger');
 assert.equal((await recordReceipt(post(abrahim,{...receiptCommand,commandKey:randomUUID(),amount:'40000000'}))).status,409,'cannot settle more than remaining balance');
 const afterCash=await (await measurementGet(get(abrahim),np(tenantA,needId))).json() as any;
 assert.equal(afterCash.measurements[0].settledCents,'100000','native settlement converts back to cents exactly');
 // The new read model proves real linked documents, native GL posting,
 // partial payment and the ABSENCE of bank reconciliation; it never grants GO.
 assert.equal((await cashAssurance(get(employee),np(tenantA,needId))).status,403,'employee cannot read cash or pricing evidence');
 assert.equal((await cashAssurance(get(otherOwner),np(tenantA,needId))).status,404,'unrelated tenant cannot read the process');
 const sourceResponse=await cashAssurance(get(abrahim),np(tenantA,needId));
 assert.equal(sourceResponse.status,200,JSON.stringify(await sourceResponse.clone().json()));
 const auditProof=await sourceResponse.json() as {status:string;readOnly:boolean;steps:Array<{code:string;done:boolean}>;
  summary:{invoiceAmountScaled:string;settledScaled:string;outstandingScaled:string;cashEvents:number;unpostedCashEvents:number;activeReceipts:number;bankMatchedReceipts:number}};
 const verified=(code:string)=>auditProof.steps.find(x=>x.code===code)?.done;
 assert.equal(verified('OPERATION_ACCEPTED'),true);
 assert.equal(verified('FOUR_EYES_MEASUREMENT'),true);
 assert.equal(verified('INVOICE_PERSISTED'),true);
 assert.equal(verified('INVOICE_GL_VERIFIED'),true);
 assert.equal(verified('RECEIVABLE_VERIFIED'),true);
 assert.equal(verified('RECEIPTS_GL_VERIFIED'),true);
 assert.equal(verified('BANK_RECONCILED'),false,'a bank match cannot be manufactured from AR settlement');
 assert.equal(verified('RECEIVABLE_PAID'),false,'partial settlement cannot be marked fully paid');
 assert.equal(auditProof.summary.invoiceAmountScaled,'45000000');
 assert.equal(auditProof.summary.settledScaled,'10000000');
 assert.equal(auditProof.summary.outstandingScaled,'35000000');
 assert.equal(auditProof.summary.cashEvents,1);
 assert.equal(auditProof.summary.unpostedCashEvents,0);
 assert.equal(auditProof.summary.activeReceipts,1);
 assert.equal(auditProof.summary.bankMatchedReceipts,0);
 assert.equal(auditProof.status,'PENDING');
 assert.equal(auditProof.readOnly,true);
 const coOwnerProof=await cashAssurance(get(rafael),np(tenantA,needId));
 assert.equal(coOwnerProof.status,200,'other verified owner can inspect GL and cash provenance without posting');
 assert.equal(afterCash.canSettleReceivable,true);
 assert.equal(afterCash.settlements.length,1);
 assert.equal(afterCash.settlements[0].kind,'receipt');
 assert.equal(afterCash.settlements[0].amountCents,100000);
 const secondaryDossier=await (await measurementGet(get(rafael),np(tenantA,needId))).json() as any;
 assert.equal(secondaryDossier.canSettleReceivable,false,'secondary controller sees amounts but cannot book cash in wrong ledger');
 assert.equal(secondaryDossier.settlements.length,0);
 // The already existing un-reconciled bank receipt now falls outside the first
 // 200 prioritized needs. Only the global financial total must still flag it.
 await pool.query(`INSERT INTO svc_needs
   (id,tenant_id,channel,origin_ref,client_name,contact_name,service_description,
    location,requested_date,priority,created_by_actor_id)
   SELECT gen_random_uuid(),$1,'email','CI-OVER-200','Synthetic enterprise client',
    'Synthetic contact','Large tenant enterprise control test',
    'Test address','2026-01-01','urgent',$2
   FROM generate_series(1,205)`,[tenantA,abrahim]);
 const afterCashTower=await (await controlTowerGet(get(rafael),tp(tenantA))).json() as any;
 assert.equal(afterCashTower.financialIntegrity.sampleLimited,true);
 assert.equal(afterCashTower.financialIntegrity.scope,'tenant_owned_service_needs_full_scope');
 assert.equal(afterCashTower.finance.billed_cents,'450000','cash settlement does not rewrite original revenue');
 assert.equal(afterCashTower.finance.received_cents,'100000');
 assert.equal(afterCashTower.financialIntegrity.invoiceJournalGaps,0,
  'posted invoice with validated GL must not appear as accounting exception');
 assert.equal(afterCashTower.financialIntegrity.receiptJournalGaps,0,
  'posted receipt with matching journal must not be flagged');
 assert.equal(afterCashTower.financialIntegrity.bankUnmatchedReceipts,1,
  'a receipt without an imported statement remains visible in the operational control tower');
 assert.ok(!afterCashTower.exceptions.some((x:any)=>x.code==='BANK_RECONCILIATION_PENDING'),
  'visual 200-row sample must not claim coverage of this lower-priority receipt');
 assert.equal(afterCashTower.financialIntegrity.bankUnmatchedReceipts,1,
  'full-scope bank integrity must keep the real missing match after row 200');
 assert.equal(afterCashTower.finance.open_receivables,1);
 assert.equal(afterCashTower.finance.overdue_receivables,0);
 const closeAfterCash=await database().transaction(q=>getPeriodCloseReadiness(q,abrahim,currentMonthStart,nextMonthStart));
 assert.equal(closeAfterCash.blockingInvoices,0,'invoice and receipt remain auditable during financial period close');
 assert.equal(closeAfterCash.invalidCashLinks,0,'receipt GL must link to the originating AR ledger');

 // Complete the SAME synthetic, verified service-to-cash journey, including a
 // second actual receipt, matching imported statement and double-entry GL.
 // This is disposable CI PostgreSQL, never a real bank, transfer or customer.
 const cashTwoKey=randomUUID();
 const paidRemaining=await recordReceipt(post(abrahim,{
  receivableId:billingBody.resource.receivableId,amount:'35000000',
  effectiveDate:postingToday,reference:'Synthetic transfer - final installment',
  commandKey:cashTwoKey,
 }));
 assert.equal(paidRemaining.status,201,JSON.stringify(await paidRemaining.clone().json()));
 assert.equal((await recordReceipt(post(abrahim,{
  receivableId:billingBody.resource.receivableId,amount:'1',
  effectiveDate:postingToday,reference:'Synthetic over-settlement',
  commandKey:randomUUID(),
 }))).status,409,'no overpayment of fully settled receivable');
 const statementId=randomUUID(),bankLineIds=[randomUUID(),randomUUID()];
 const lastDay=new Date(Date.UTC(Number(postingToday.slice(0,4)),
  Number(postingToday.slice(5,7)),0)).toISOString().slice(0,10);
 await pool.query(`INSERT INTO bank_statements(id,account_reference,source_reference,
  period_start,period_end,opening_balance,closing_balance,expected_count,status,
  created_at,actor_id,request_hash,correlation_id)
  VALUES($1,$2,$3,$4,$5,0,45000000,2,'imported',$6,$7,'synthetic','synthetic')`,
  [statementId,'CI-OTC-'+randomUUID(),randomUUID(),currentMonthStart,lastDay,now,abrahim]);
 for(const [i,amount] of ['10000000','35000000'].entries()){
  await pool.query(`INSERT INTO bank_statement_lines(id,statement_id,external_key,
   booked_date,description,amount) VALUES($1,$2,$3,$4,$5,$6)`,
   [bankLineIds[i],statementId,randomUUID(),postingToday,'Synthetic bank evidence',
    amount]);
 }
 const batchKey=randomUUID(),matches=[
  {lineId:bankLineIds[0],targetType:'receipt',targetId:cashKey},
  {lineId:bankLineIds[1],targetType:'receipt',targetId:cashTwoKey},
 ];
 const bankPreview=await reconcileBatch(post(abrahim,{
  key:batchKey,statementId,mode:'preview',items:matches,
 }));
 assert.equal(bankPreview.status,200,JSON.stringify(await bankPreview.clone().json()));
 const beforeBank=await (await cashAssurance(get(abrahim),np(tenantA,needId))).json() as any;
 assert.equal(beforeBank.summary.outstandingScaled,'0','cash can be paid without the bank statement being reconciled');
 assert.equal(beforeBank.steps.find((x:any)=>x.code==='BANK_RECONCILED').done,false,
  'no inference of bank match from a paid receivable');
 const bankCommit=await reconcileBatch(post(abrahim,{
  key:batchKey,statementId,mode:'commit',items:matches,
 }));
 assert.equal(bankCommit.status,201,JSON.stringify(await bankCommit.clone().json()));
 const bankReplay=await reconcileBatch(post(abrahim,{
  key:batchKey,statementId,mode:'commit',items:matches,
 }));
 assert.equal(bankReplay.status,200,'bank match must be idempotent');
 const finished=await cashAssurance(get(abrahim),np(tenantA,needId));
 assert.equal(finished.status,200);
 const closedProof=await finished.json() as any;
 assert.equal(closedProof.status,'EVIDENCE_COMPLETE',
  'all nine independently authenticated evidence stages must pass');
 assert.equal(closedProof.steps.every((x:any)=>x.done),true);
 assert.equal(closedProof.summary.settledScaled,'45000000');
 assert.equal(closedProof.summary.outstandingScaled,'0');
 assert.equal(closedProof.summary.bankMatchedReceipts,2);
 assert.equal(closedProof.summary.activeReceipts,2);
 assert.equal(closedProof.summary.unpostedCashEvents,0);
 const finalTower=await (await controlTowerGet(get(rafael),tp(tenantA))).json() as any;
 assert.equal(finalTower.financialIntegrity.invoiceJournalGaps,0);
 assert.equal(finalTower.financialIntegrity.receiptJournalGaps,0);
 assert.equal(finalTower.financialIntegrity.bankUnmatchedReceipts,0,
  'after two distinct bank matches no stale service-need cash exception remains');
 assert.equal(finalTower.exceptions.some((x:any)=>x.code==='BANK_RECONCILIATION_PENDING'),false,
  'operational control-tower must close a bank exception after real reconciliation');

 assert.equal(tower.pendingAdditionals,0);

 assert.equal((await pool.query('SELECT count(*)::int AS n FROM invoices WHERE measurement_id=$1',[measureId])).rows[0].n,1);
 assert.equal((await pool.query('SELECT count(*)::int AS n FROM receivables WHERE invoice_id=$1',[billingBody.resource.invoiceId])).rows[0].n,1);
 await assert.rejects(()=>pool.query('UPDATE svc_measurement_links SET proposed_amount_cents=1 WHERE measurement_id=$1',[measureId]),/APPEND_ONLY/);

 assert.equal((await pool.query("SELECT count(*)::int AS n FROM order_events WHERE order_id=$1 AND command='complete'",[orderId])).rows[0].n,1);
 assert.equal((await cmd(rafael,tenantA,needId,{command:'review_work_report',reportId:report2,decision:'accepted',reason:'Duplicar aceite'})).status,409);
 assert.equal((await cmd(employee,tenantA,needId,{command:'record_actual',id:randomUUID(),assignmentId,line:{kind:'hours',resourceRef:'Horas campo',quantityMilli:1000,unit:'h'}})).status,409);
 assert.equal((await cmd(employee,tenantA,needId,{command:'mark_viewed',assignmentId})).status,409);
 const reportSnapshots=await pool.query('SELECT id,plan_revision,jsonb_array_length(actual_snapshot)::int AS actual_count FROM svc_work_reports WHERE need_id=$1 ORDER BY submitted_at,id',[needId]);
 assert.deepEqual(reportSnapshots.rows.map(x=>x.actual_count),[1,2],'each submitted report freezes its own execution snapshot');
 assert.ok(reportSnapshots.rows.every(x=>x.plan_revision===1));
 await assert.rejects(()=>pool.query('DELETE FROM svc_work_reports WHERE id=$1',[report1]),/APPEND_ONLY/);
 await assert.rejects(()=>pool.query('UPDATE svc_work_report_reviews SET decision=$1 WHERE report_id=$2',['accepted',report1]),/APPEND_ONLY/);

 // audit trail records the real actors, kept separate from tenant
 const detail=await (await needDetail(get(rafael),np(tenantA,needId))).json() as any;
 const eventKinds=detail.events.map((e:any)=>e.event);
 for(const event of ['received','analysis_started','approved','commercial_terms_recorded','commercial_document_registered','price_line_registered','converted_to_draft_order','plan_set','released','assigned','viewed','execution_started','field_event_recorded','actual_recorded','additional_requested','additional_decided','additional_recorded','work_report_submitted','work_report_reviewed'])assert.ok(eventKinds.includes(event),event+' must be audited');
 assert.equal(detail.fieldEvents.length,5,'the safety occurrence recorded during pause must remain in the immutable field audit');
 assert.equal(detail.additionalRequests.length,2);
 assert.deepEqual(new Set(detail.additionalRequests.map((x:any)=>x.status)),new Set(['approved','rejected']));
 assert.equal(detail.events.find((e:any)=>e.event==='approved').actorId,rafael);
 assert.equal(detail.additionals.length,3,'reviewed request becomes authorized operational additional');assert.equal(detail.planned.length,4);assert.equal(detail.actual.length,2);
 assert.equal(detail.workReports.length,2);assert.equal(detail.workReports[0].decision,'accepted');
 const hoursVariance=detail.executionVariance.find((v:any)=>v.kind==='hours'&&v.resourceRef==='Horas campo'&&v.unit==='h');
 assert.deepEqual(hoursVariance,{kind:'hours',resourceRef:'Horas campo',unit:'h',plannedMilli:'16000',actualMilli:'19500',varianceMilli:'3500'},'variance is computed by PostgreSQL from immutable planned and real quantities');
 const vehicleVariance=detail.executionVariance.find((v:any)=>v.kind==='vehicle'&&v.resourceRef==='Veículo ficticio V1');
 assert.equal(vehicleVariance.plannedMilli,'1000');assert.equal(vehicleVariance.actualMilli,'0');assert.equal(vehicleVariance.varianceMilli,'-1000');

 assert.equal(detail.planHistory[0].revision,1);assert.equal(detail.need.status,'completed');
 assert.deepEqual(detail.financials,{estimatedCostCents:120000,marginBps:2500});
 // costs/margins hidden from non-owners
 const adminView=await (await needDetail(get(admin),np(tenantA,needId))).json() as any;
 assert.ok(!('financials' in adminView));
 assert.equal((await needDetail(get(employee),np(tenantA,needId))).status,403);
 assert.ok(!('commercial' in adminView));
 assert.equal((await needDetail(get(outsider),np(tenantA,needId))).status,404);
 // no fiscal side effects
 const fiscal=await pool.query("SELECT to_regclass('public.fiscal_documents') IS NOT NULL AS has");
 if(fiscal.rows[0].has)assert.equal((await pool.query('SELECT count(*)::int AS n FROM fiscal_documents')).rows[0].n,0);
});



test('each plan revision freezes the full prior set with reason, actor and distinct release gates',async()=>{
 const needId=randomUUID(),orderId=randomUUID();
 assert.equal((await postNeed(post(abrahim,needBody(needId)),tp(tenantA))).status,201);
 assert.equal((await cmd(abrahim,tenantA,needId,{command:'start_analysis'})).status,200);
 assert.equal((await cmd(rafael,tenantA,needId,{command:'approve',reason:'Recurso disponível para planejar'})).status,200);
 assert.equal((await cmd(abrahim,tenantA,needId,{command:'convert',orderId})).status,200);
 const first=[
  {kind:'vehicle',resourceRef:'CP-07',quantityMilli:1000,unit:'un'},
  {kind:'hours',resourceRef:'CP-07',quantityMilli:8000,unit:'h'},
 ];
 const revised=[
  {kind:'vehicle',resourceRef:'CP-07',quantityMilli:2000,unit:'un'},
  {kind:'hours',resourceRef:'CP-07',quantityMilli:10000,unit:'h'},
  {kind:'team',resourceRef:'Ajudantes',quantityMilli:3000,unit:'pessoa'},
 ];
 const v1=await cmd(abrahim,tenantA,needId,{command:'set_plan',lines:first});
 assert.equal(v1.status,200);assert.equal(v1.body.revision,1);
 assert.equal((await cmd(abrahim,tenantA,needId,{command:'set_plan',lines:revised})).status,400,'revision requires reason');
 const v2=await cmd(rafael,tenantA,needId,{command:'set_plan',reason:'Duas viaturas e ajudante extra para o novo horário',lines:revised});
 assert.equal(v2.status,200);assert.equal(v2.body.revision,2);
 const detail=await (await needDetail(get(abrahim),np(tenantA,needId))).json() as any;
 assert.equal(detail.planHistory.length,2);
 assert.equal(detail.planHistory[0].revision,2);
 assert.equal(detail.planHistory[0].actorId,rafael);
 assert.deepEqual(detail.planHistory[1].lines,first);
 assert.deepEqual(detail.planHistory[0].lines,revised);
 assert.equal(detail.planned.length,3,'only latest plan is the operational projection');
 assert.equal(detail.events.filter((e:any)=>e.event==='plan_set').length,2);
 await assert.rejects(()=>pool.query('UPDATE svc_plan_revisions SET reason=$1 WHERE need_id=$2',['Editar historico',needId]),/APPEND_ONLY/);
 await assert.rejects(()=>pool.query('DELETE FROM svc_plan_revisions WHERE need_id=$1',[needId]),/APPEND_ONLY/);
 assert.equal((await cmd(abrahim,tenantA,needId,{command:'release'})).status,409);
 assert.equal((await orderCommand(post(abrahim,{id:orderId,version:1,key:randomUUID(),command:'authorize'}))).status,201);
 assert.equal((await cmd(rafael,tenantA,needId,{command:'release'})).status,200);
 assert.equal((await cmd(rafael,tenantA,needId,{command:'set_plan',reason:'Alteração tardia',lines:first})).status,409);
 assert.equal((await pool.query('SELECT count(*)::int AS n FROM svc_plan_revisions WHERE need_id=$1',[needId])).rows[0].n,2,'no post-release revision');
});



test('global release cannot exceed registered customer budget even when a contract version allows more',async()=>{
 const needId=randomUUID(),orderId=randomUUID();
 assert.equal((await postNeed(post(abrahim,needBody(needId)),tp(tenantA))).status,201);
 assert.equal((await cmd(abrahim,tenantA,needId,{command:'start_analysis'})).status,200);
 assert.equal((await cmd(rafael,tenantA,needId,{command:'approve',reason:'Análise prévia concluída'})).status,200);
 assert.equal((await cmd(abrahim,tenantA,needId,{command:'convert',orderId})).status,200);
 assert.equal((await cmd(abrahim,tenantA,needId,{command:'set_plan',lines:[{kind:'hours',resourceRef:'Teste teto cliente',quantityMilli:8000,unit:'h'}]})).status,200);
 assert.equal((await orderCommand(post(abrahim,{id:orderId,version:1,key:randomUUID(),command:'authorize'}))).status,201);
 const terms=(sale:number)=>({command:'set_commercial_terms',id:randomUUID(),pricingMode:'global',globalSaleCents:sale,paymentMethod:'transferencia',paymentTerms:'30 dias',maxFinancialCents:700000,maxQuantityMilli:200000});
 assert.equal((await cmd(abrahim,tenantA,needId,terms(600000))).status,200);
 assert.equal((await cmd(rafael,tenantA,needId,{command:'release'})).status,409,'higher contract ceiling cannot bypass lower customer limit');
 assert.equal((await pool.query("SELECT count(*)::int AS n FROM svc_releases WHERE need_id=$1",[needId])).rows[0].n,0,'failed release must not persist any approval');
 assert.equal((await cmd(rafael,tenantA,needId,terms(495000))).status,200);
 assert.equal((await cmd(abrahim,tenantA,needId,{command:'release'})).status,200);
 assert.equal((await pool.query("SELECT count(*)::int AS n FROM svc_releases WHERE need_id=$1",[needId])).rows[0].n,1);
});


test('itemized contract limits reject excess totals, preserve superseded prices and allow corrected release',async()=>{
 const needId=randomUUID(),orderId=randomUUID();
 assert.equal((await postNeed(post(abrahim,needBody(needId)),tp(tenantA))).status,201);
 assert.equal((await cmd(abrahim,tenantA,needId,{command:'start_analysis'})).status,200);
 assert.equal((await cmd(rafael,tenantA,needId,{command:'approve',reason:'Operação itemizada aprovada'})).status,200);
 assert.equal((await cmd(abrahim,tenantA,needId,{command:'set_commercial_terms',id:randomUUID(),pricingMode:'itemized',globalSaleCents:null,paymentMethod:'boleto',paymentTerms:'15 dias',maxFinancialCents:100000,maxQuantityMilli:280000,customerRules:'Referência obrigatória'})).status,200);
 const oversized=randomUUID(),corrected=randomUUID();
 assert.equal((await cmd(abrahim,tenantA,needId,{command:'register_price_line',id:oversized,kind:'material',itemRef:'Brita fictícia',quantityMilli:280000,unit:'m3',internalUnitCostCents:100,saleUnitPriceCents:500})).status,200);
 assert.equal((await cmd(abrahim,tenantA,needId,{command:'convert',orderId})).status,200);
 assert.equal((await cmd(rafael,tenantA,needId,{command:'set_plan',lines:[{kind:'material',resourceRef:'Brita fictícia',quantityMilli:280000,unit:'m3'}]})).status,200);
 assert.equal((await orderCommand(post(rafael,{id:orderId,version:1,key:randomUUID(),command:'authorize'}))).status,201);
 assert.equal((await cmd(rafael,tenantA,needId,{command:'release'})).status,409,'sale of 140000 cents exceeds 100000 cents limit');
 assert.equal((await cmd(abrahim,tenantA,needId,{command:'register_price_line',id:corrected,supersedesId:oversized,kind:'material',itemRef:'Brita fictícia',quantityMilli:280000,unit:'m3',internalUnitCostCents:100,saleUnitPriceCents:300})).status,200);
 assert.equal((await cmd(rafael,tenantA,needId,{command:'release'})).status,200,'corrected total 84000 cents meets limit');
 const detail=await (await needDetail(get(rafael),np(tenantA,needId))).json() as any;
 assert.equal(detail.commercial.totals.itemizedSaleCents,'84000');
 assert.equal(detail.commercial.priceLines.length,2);
 assert.equal(detail.commercial.priceLines.find((x:any)=>x.id===oversized).superseded,true);
 await assert.rejects(()=>pool.query("DELETE FROM svc_commercial_price_lines WHERE id=$1",[corrected]),/APPEND_ONLY/);
});

test('tenant isolation: tenant B cannot read, list, or command tenant A needs; orphan rows are impossible',async()=>{
 const needId=randomUUID();
 assert.equal((await postNeed(post(abrahim,needBody(needId)),tp(tenantA))).status,201);
 assert.equal((await needDetail(get(otherOwner),np(tenantB,needId))).status,404,'cross-tenant id probe');
 assert.equal((await needDetail(get(otherOwner),np(tenantA,needId))).status,404);
 assert.equal((await (await listNeeds(get(otherOwner),tp(tenantB))).json() as any).items.length,0);
 assert.equal((await cmd(otherOwner,tenantB,needId,{command:'start_analysis'})).status,404);
 assert.equal((await postNeed(post(otherOwner,needBody(randomUUID())),tp(tenantA))).status,404);
 assert.equal((await postNeed(setTestIdentity(new Request('http://localhost/x',{method:'POST',body:'{}'}),outsider),tp(tenantA))).status,400);
 await assert.rejects(()=>pool.query("INSERT INTO svc_needs(id,tenant_id,channel,origin_ref,client_name,contact_name,service_description,location,requested_date,priority,created_by_actor_id) VALUES(gen_random_uuid(),NULL,'phone','x','Cli','Con','desc','loc','2026-12-01','low','a')"),/null value/);
 await assert.rejects(()=>pool.query("INSERT INTO svc_needs(id,tenant_id,channel,origin_ref,client_name,contact_name,service_description,location,requested_date,priority,created_by_actor_id) VALUES(gen_random_uuid(),$1,'phone','x','Cli','Con','desc','loc','2026-12-01','low','')",[tenantA]),/check/);
 // unauthenticated
 assert.equal((await listNeeds(new Request('http://localhost/x'),tp(tenantA))).status,401);
});

test('paged service-need discovery searches the entire tenant and fails closed to cross-tenant actors',async()=>{
 const marker='HML27-'+randomUUID().slice(0,12);
 for(let i=0;i<3;i++){
  const create=await postNeed(post(abrahim,{...needBody(randomUUID()),clientName:marker+'-'+i}),tp(tenantA));
  assert.equal(create.status,201);
 }
 const search=(who:string,tenant:string,page:number,size:number,q:string)=>{
  const request=setTestIdentity(new Request('http://localhost/api/enterprise/tenants/'+tenant+'/service-needs?page='+page+
    '&pageSize='+size+'&q='+encodeURIComponent(q)),who);
  return listNeeds(request,tp(tenant));
 };
 const first=await search(abrahim,tenantA,1,2,marker);
 assert.equal(first.status,200);
 const a=await first.json() as any;
 assert.equal(a.pageInfo.total,3);
 assert.equal(a.pageInfo.hasMore,true);
 assert.equal(a.items.length,2);
 const second=await search(abrahim,tenantA,2,2,marker);
 assert.equal(second.status,200);
 const b=await second.json() as any;
 assert.equal(b.items.length,1);
 assert.equal(b.pageInfo.hasMore,false);
 const adminPage=await search(admin,tenantA,1,2,marker);
 assert.equal(adminPage.status,200);
 const adminBody=await adminPage.json() as any;
 assert.ok(!('commercialTerms' in adminBody.items[0]),'sensitive data redacted from admin');
 assert.equal((await search(otherOwner,tenantA,1,2,marker)).status,404,'other tenant cannot enumerate');
 assert.equal((await search(abrahim,tenantA,1,0,marker)).status,400,'unsafe page size rejected');
});

test('unverified owner declarations grant nothing (fail closed)',async()=>{
 await pool.query("UPDATE cisne_erp_owner_declarations SET identity_actor_id=NULL,identity_state='unlinked'");
 const needId=randomUUID();
 assert.equal((await postNeed(post(abrahim,needBody(needId)),tp(tenantA))).status,403,'unverified owners cannot register or approve needs');
});
