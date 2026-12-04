import test,{after,before} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {Pool} from 'pg';
import {closeDatabase} from '../../db/raw';
import {setTestIdentity} from '../../lib/api/test-identity.mjs';
import {POST as engagement,GET as engagementList} from '../../app/api/crm/tier1/engagement/route';
import {POST as revenue,GET as revenueRead} from '../../app/api/crm/tier1/revenue/route';
import {POST as governance,GET as governanceRead} from '../../app/api/crm/tier1/governance/route';
import {GET as dossier} from '../../app/api/crm/tier1/dossier/route';

if(process.env.NODE_ENV!=='test'||!process.env.DATABASE_URL)throw Error('CRM Tier 1 test requires disposable PostgreSQL and NODE_ENV=test');
const dbUrl=new URL(process.env.DATABASE_URL);
if(!['127.0.0.1','localhost'].includes(dbUrl.hostname)||!['/cisne_test','/cisne_ci'].includes(dbUrl.pathname))
 throw Error('NO-GO: CRM Tier 1 test refuses non-disposable PostgreSQL');
const pool=new Pool({connectionString:process.env.DATABASE_URL,max:4});
const actor=randomUUID(),outsider=randomUUID(),clientId=randomUUID(),leadId=randomUUID(),opportunityId=randomUUID(),proposalId=randomUUID();
const endpoint='http://localhost/api/crm/tier1/';
function req(user:string,scope:string,body?:object){
 const options:RequestInit=body?{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)}:{};
 return setTestIdentity(new Request(endpoint+scope,options),user);
}
type CrmTestResponse = Record<string,unknown> & {activities: unknown[];offers: unknown[]};
async function json(res:Response){return await res.clone().json() as CrmTestResponse;}
async function action(scope:string,user:string,body:Record<string,unknown>){
 const runner=scope==='engagement'?engagement:scope==='revenue'?revenue:governance;
 return runner(req(user,scope,{key:randomUUID(),...body}));
}
async function clear(){
 await pool.query('DELETE FROM crm_commercial_governance_events WHERE owner_id=$1',[actor]);
 await pool.query('DELETE FROM crm_quote_approvals WHERE owner_id=$1',[actor]);
 await pool.query('DELETE FROM crm_quote_approval_policies WHERE owner_id=$1',[actor]);
 await pool.query('DELETE FROM crm_approval_delegations WHERE owner_id=$1',[actor]);
 await pool.query('DELETE FROM crm_proposal_revisions WHERE owner_id=$1',[actor]);
 await pool.query('DELETE FROM crm_quote_line_drafts WHERE owner_id=$1',[actor]);
 await pool.query('DELETE FROM crm_catalog_offers WHERE owner_id=$1',[actor]);
 await pool.query('DELETE FROM crm_revenue_events WHERE owner_id=$1',[actor]);
 await pool.query('DELETE FROM crm_opportunity_losses WHERE owner_id=$1',[actor]);
 await pool.query('DELETE FROM crm_sales_targets WHERE owner_id=$1',[actor]);
 await pool.query('DELETE FROM crm_opportunity_sales_assignment WHERE owner_id=$1',[actor]);
 await pool.query('DELETE FROM crm_sales_dimensions WHERE owner_id=$1',[actor]);
 await pool.query('DELETE FROM crm_commission_policies WHERE owner_id=$1',[actor]);
 await pool.query('DELETE FROM crm_operational_chain_evidence WHERE owner_id=$1',[actor]);
 await pool.query('DELETE FROM crm_communication_journal WHERE owner_id=$1',[actor]); // immutable: cleanup only on disposable fixture
 await pool.query('DELETE FROM crm_followup_queue WHERE owner_id=$1',[actor]);
 await pool.query('DELETE FROM crm_sales_activity_events WHERE owner_id=$1',[actor]); // immutable: cleanup only on disposable fixture
 await pool.query('DELETE FROM crm_sales_activities WHERE owner_id=$1',[actor]);
 await pool.query('DELETE FROM crm_tier1_command_receipts WHERE owner_id=ANY($1::text[])',[[actor,outsider]]);
 await pool.query('DELETE FROM crm_opportunity_proposals WHERE owner_id=$1',[actor]);
 await pool.query('DELETE FROM proposal_lines WHERE proposal_id=$1',[proposalId]);
 await pool.query('DELETE FROM proposals WHERE id=$1',[proposalId]);
 await pool.query('DELETE FROM crm_opportunities WHERE id=$1',[opportunityId]);
 await pool.query('DELETE FROM crm_leads WHERE id=$1',[leadId]);
 await pool.query('DELETE FROM clients WHERE id=$1',[clientId]);
}
before(async()=>{
 const t=new Date().toISOString();
 await clear();
 await pool.query("INSERT INTO clients(id,owner_id,legal_name,status,created_at,updated_at) VALUES($1,$2,$3,'active',$4,$4)",[clientId,actor,'Cliente Fictício CRM Tier 1',t]);
 await pool.query("INSERT INTO crm_leads(id,owner_id,contact_name,company_name,source,status,client_id,created_at,updated_at) VALUES($1,$2,$3,$4,'manual','qualified',$5,$6,$6)",[leadId,actor,'Teste Comercial','Empresa Fictícia',clientId,t]);
 await pool.query("INSERT INTO crm_opportunities(id,owner_id,lead_id,client_id,title,amount_cents,stage,created_at,updated_at) VALUES($1,$2,$3,$4,$5,$6,'proposal',$7,$7)",[opportunityId,actor,leadId,clientId,'Oportunidade CRM Tier1 sintética',125000,t]);
 await pool.query("INSERT INTO proposals(id,owner_id,client_id,title,scope,valid_until,status,total,created_at,updated_at) VALUES($1,$2,$3,$4,$5,$6,'draft',$7,$8,$8)",[proposalId,actor,clientId,'Proposta de teste','Escopo de testes integrados','2027-12-31',12500000,t]);
 await pool.query('INSERT INTO crm_opportunity_proposals(owner_id,opportunity_id,proposal_id,command_key,created_at) VALUES($1,$2,$3,$4,$5)',[actor,opportunityId,proposalId,randomUUID(),t]);
});
after(async()=>{
 // The append-only audit triggers are never bypassed outside this disposable test database.
 await pool.query('ALTER TABLE crm_communication_journal DISABLE TRIGGER crm_communication_immutable');
 await pool.query('ALTER TABLE crm_sales_activity_events DISABLE TRIGGER crm_activity_events_immutable');
 await pool.query('ALTER TABLE crm_revenue_events DISABLE TRIGGER crm_revenue_events_immutable');
 await pool.query('ALTER TABLE crm_proposal_revisions DISABLE TRIGGER crm_revision_immutable');
 await pool.query('ALTER TABLE crm_commercial_governance_events DISABLE TRIGGER crm_governance_event_immutable');
 await pool.query('ALTER TABLE crm_operational_chain_evidence DISABLE TRIGGER crm_chain_evidence_immutable');
 try{await clear();}
 finally{
  await pool.query('ALTER TABLE crm_communication_journal ENABLE TRIGGER crm_communication_immutable');
  await pool.query('ALTER TABLE crm_sales_activity_events ENABLE TRIGGER crm_activity_events_immutable');
  await pool.query('ALTER TABLE crm_revenue_events ENABLE TRIGGER crm_revenue_events_immutable');
  await pool.query('ALTER TABLE crm_proposal_revisions ENABLE TRIGGER crm_revision_immutable');
  await pool.query('ALTER TABLE crm_commercial_governance_events ENABLE TRIGGER crm_governance_event_immutable');
  await pool.query('ALTER TABLE crm_operational_chain_evidence ENABLE TRIGGER crm_chain_evidence_immutable');
  await closeDatabase();await pool.end();
 }
});

test('CRM Tier 1: activities, journal, forecast, lost reason, quote revisions, governance and ACL',async()=>{
 const activityId=randomUUID();
 const first={action:'createActivity',key:randomUUID(),id:activityId,origin:{opportunityId,leadId:null},kind:'followup',title:'Retornar ao cliente',description:'Contato de oportunidade',priority:'high',dueAt:'2027-01-02T15:00:00.000Z',startsAt:null,endsAt:null,timezone:'America/Sao_Paulo'};
 const created=await engagement(req(actor,'engagement',first));
 assert.equal(created.status,201,JSON.stringify(await json(created)));
 assert.equal((await engagement(req(actor,'engagement',first))).status,201,'idempotent replay');
 const outsiderAttempt=await action('engagement',outsider,{action:'finishActivity',id:activityId,expectedVersion:1,outcome:'completed',note:'n/a'});
 assert.equal(outsiderAttempt.status,404,'owner isolation');
 const staleAttempt=await action('engagement',actor,{action:'finishActivity',id:activityId,expectedVersion:8,outcome:'completed',note:'n/a'});
 assert.equal(staleAttempt.status,409,'optimistic lock');
 const finished=await action('engagement',actor,{action:'finishActivity',id:activityId,expectedVersion:1,outcome:'completed',note:'Concluída'});
 assert.equal(finished.status,201,JSON.stringify(await json(finished)));
 const journalId=randomUUID();
 const noted=await action('engagement',actor,{action:'recordCommunication',id:journalId,origin:{opportunityId,leadId:null},activityId,channel:'phone',direction:'outgoing',subject:'Contato registrado',body:'Conversa de homologação sem envio automático',occurredAt:'2026-11-28T23:00:00Z'});
 assert.equal(noted.status,201,JSON.stringify(await json(noted)));
 await assert.rejects(()=>pool.query('UPDATE crm_communication_journal SET subject=$1 WHERE id=$2',['Falsificado',journalId]),/CISNE_COMMUNICATION_IMMUTABLE/);
 const engagementView=await engagementList(req(actor,'engagement'));
 assert.equal(engagementView.status,200,JSON.stringify(await json(engagementView)));
 assert.equal((await json(engagementView)).communicationMode,'record_only');
 const otherView=await engagementList(req(outsider,'engagement'));
 assert.equal((await json(otherView)).activities.length,0,'other actor must not see activity');

 const forecast=await action('revenue',actor,{action:'setForecast',opportunityId,expectedVersion:1,probabilityBp:3750,expectedCloseOn:'2027-02-15'});
 assert.equal(forecast.status,201,JSON.stringify(await json(forecast)));
 const projected=await revenueRead(req(actor,'revenue'));
 assert.equal(projected.status,200,JSON.stringify(await json(projected)));
 const pipeline=(await json(projected)).pipeline as Array<{weightedCents:string}>;
 assert.equal(pipeline[0].weightedCents,'46875','125000 cents x 37.5% must produce exact 46875 cents');
 const unmotivated=await assert.rejects(()=>pool.query("UPDATE crm_opportunities SET stage='lost' WHERE id=$1 AND owner_id=$2",[opportunityId,actor]),/CISNE_CRM_LOSS_REASON_REQUIRED/);
 assert.equal(unmotivated,undefined);

 const offerId=randomUUID(),lineId=randomUUID(),revisionId=randomUUID();
 const offer=await action('governance',actor,{action:'createOffer',id:offerId,kind:'service',inventoryItemId:null,sku:'CRM-T1-SRV',label:'Serviço técnico fictício',unit:'hora',priceCents:2500,costCents:1000,validFrom:'2026-01-01',validUntil:null});
 assert.equal(offer.status,201,JSON.stringify(await json(offer)));
 const line=await action('governance',actor,{action:'addQuoteLine',id:lineId,opportunityId,offerId,quantityMilli:2000});
 assert.equal(line.status,201,JSON.stringify(await json(line)));
 const snapshot=await action('governance',actor,{action:'snapshotProposalRevision',id:revisionId,opportunityId,proposalId});
 assert.equal(snapshot.status,201,JSON.stringify(await json(snapshot)));
 const record=(await governanceRead(req(actor,'governance')));
 const rev=(await json(record)).revisions as Array<{grossCents:string;costCents:string;marginBp:number}>;
 assert.equal(rev[0].grossCents,'5000');
 assert.equal(rev[0].costCents,'2000');
 assert.equal(rev[0].marginBp,6000);
 const alien=await governanceRead(req(outsider,'governance'));
 assert.equal((await json(alien)).offers.length,0,'commercial costs must be tenant scoped');

 const ledger=await dossier(req(actor,'dossier?opportunityId='+opportunityId));
 assert.equal(ledger.status,200,JSON.stringify(await json(ledger)));
 const projection=(await json(ledger)).dossier as {complete:boolean;missing:string[]};
 assert.equal(projection.complete,false,'no fabricated OS, invoice, NextCRM verification');
 assert.ok(projection.missing.includes('service_order'));
 assert.equal((await dossier(req(outsider,'dossier?opportunityId='+opportunityId))).status,404);

 const closed=await action('revenue',actor,{action:'closeLost',opportunityId,expectedVersion:2,reasonCode:'PRICE',explanation:'Preço não aceito'});
 assert.equal(closed.status,201,JSON.stringify(await json(closed)));
 const reasons=await pool.query('SELECT reason_code FROM crm_opportunity_losses WHERE opportunity_id=$1',[opportunityId]);
 assert.equal(reasons.rows[0].reason_code,'PRICE');
});
