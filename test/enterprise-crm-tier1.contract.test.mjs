import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const read=(path)=>readFileSync(new URL('../'+path,import.meta.url),'utf8');

test('CRM Tier 1 migrations are additive, ordered and bound to Postgres',()=>{
 const migrator=read('scripts/migrate-postgres.mjs');
 const ids=['0042_crm_engagement_tier1','0043_crm_revenue_tier1','0044_crm_commercial_tier1','0045_crm_integration_evidence'];
 for(const id of ids)assert.ok(migrator.includes(id),'migration manifest missing '+id);
 for(let i=1;i<ids.length;i++)assert.ok(migrator.indexOf(ids[i])>migrator.indexOf(ids[i-1]),'migration order');
 const engagement=read('drizzle-pg/0042_crm_engagement_tier1.sql');
 const revenue=read('drizzle-pg/0043_crm_revenue_tier1.sql');
 const governance=read('drizzle-pg/0044_crm_commercial_tier1.sql');
 const dossier=read('drizzle-pg/0045_crm_integration_evidence.sql');
 for(const [schema,entities] of [
  [engagement,['crm_sales_activities','crm_communication_journal','crm_followup_queue','crm_sales_activity_events','crm_communication_immutable']],
  [revenue,['crm_lost_reason_codes','crm_opportunity_losses','crm_sales_targets','crm_commission_policies','crm_loss_reason_gate']],
  [governance,['crm_catalog_offers','crm_quote_line_drafts','crm_proposal_revisions','crm_quote_approvals','crm_revision_immutable']],
  [dossier,['crm_operational_chain_evidence','crm_chain_evidence_immutable']],
 ])for(const entity of entities)assert.ok(schema.includes(entity),entity+' must be persisted');
 assert.ok(revenue.includes('CISNE_CRM_LOSS_REASON_REQUIRED'));
 assert.ok(engagement.includes('CREATE TRIGGER crm_communication_immutable'));
 assert.ok(governance.includes('reviewer_actor_id'));
 assert.ok(dossier.includes('CREATE TRIGGER crm_chain_evidence_immutable'));
});

test('All 4 Tier 1 route commands are server owned and idempotent; sensitive data rejects shared HML',()=>{
 const routes=['engagement','revenue','governance','dossier'];
 for(const name of routes){
  const route=read('app/api/crm/tier1/'+name+'/route.ts');
  for(const marker of ['requestContext(request','fingerprint({actorId:ctx.actorId,command:c})','crm_tier1_command_receipts','ctx!.actorId','ON CONFLICT(id) DO NOTHING','export async function GET','export async function POST'])
   assert.ok(route.includes(marker),name+' lacks '+marker);
  assert.ok(!route.includes('process.env.DATABASE_URL='),'route may not redirect databases');
 }
 const sensitive=read('app/api/crm/tier1/governance/route.ts');
 assert.ok(sensitive.includes("CISNE_STAGING_AUTH_MODE!=='individual'"));
 assert.ok(sensitive.includes('requester')||sensitive.includes('SEGREGATION_REQUIRED'));
 const dossier=read('app/api/crm/tier1/dossier/route.ts');
 for(const k of ['nextcrm','contracts','service_orders','measurements','invoices','CRM','read_only_evidence']){
  if(k==='CRM')continue;
  assert.ok(dossier.includes(k),'dossier source '+k);
 }
 assert.ok(!dossier.includes("INSERT INTO invoices"),'dossier must never create invoices');
 assert.ok(!dossier.includes("INSERT INTO service_orders"),'dossier must never create OS');
});

test('CRM Tier 1 UI is actually embedded within native CRM workspace',()=>{
 const crm=read('app/CRMWorkspace.tsx');
 const panel=read('app/CRMTier1Enterprise.tsx');
 assert.ok(crm.includes("import CRMTier1Enterprise from './CRMTier1Enterprise'"));
 assert.ok(crm.includes('<CRMTier1Enterprise opportunities={snapshot.opportunities} leads={snapshot.leads}/>'));
 for(const title of ['Atividades e agenda','Forecast e metas','Catálogo e aprovações','Integração operacional'])
  assert.ok(panel.includes(title));
 assert.ok(panel.includes('reminderDelivery')===false,'should not fake backend notification capabilities');
 assert.ok(panel.includes("Concluída pelo operador"));
 assert.ok(panel.includes('Atestar dossiê com sessão individual'));
 assert.ok(panel.includes('Nenhuma atividade registrada.'));
});

test('CRM delegated approvals fail closed after reviewer or tenant revocation',()=>{
 const route=read('app/api/crm/tier1/governance/route.ts');
 for(const code of ['REVIEWER_TENANT_MISMATCH','REVIEWER_REVOKED','REVIEWER_UNAVAILABLE',
  'SEGREGATION_REQUIRED'])assert.ok(route.includes(code),code);
 assert.ok(route.includes("JOIN enterprise_tenants t ON t.id=mine.tenant_id AND t.status='active'"));
 assert.ok(route.includes("mine.status='active'"));
 assert.ok(route.includes("peer.actor_id=$2 AND peer.status='active'"));
 assert.ok(route.includes("enabled=true"));
 assert.ok(route.includes('await assertReviewerEligible(ctx!.actorId,c.reviewerActorId)'));
 assert.ok(route.includes('await assertReviewerEligible(ctx!.actorId,String(policy.reviewer_actor_id))'));
 assert.ok(route.includes('await assertReviewerEligible(String(row.owner_id),ctx!.actorId)'));
 assert.ok(route.includes("WHERE owner_id=$1 AND reviewer_actor_id=$2 AND active=true"));
});
