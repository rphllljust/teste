import { z } from 'zod';
import { database } from '../../../../../db/raw';
import { ApiError, failure, fingerprint, jsonBody, requestContext, respond, type RequestContext } from '../../../../../lib/api/http';

export const dynamic='force-dynamic';
function requireIndividualForSensitiveCommercialData(){
 if(process.env.RAILWAY_ENVIRONMENT_NAME==='staging'&&process.env.CISNE_STAGING_AUTH_MODE!=='individual')
  throw new ApiError(403,'INDIVIDUAL_AUTH_REQUIRED','Custos, margens, versões e aprovações empresariais exigem sessão individual.');
}

const uuid=z.string().uuid(), date=z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const createOffer=z.object({action:z.literal('createOffer'),key:uuid,id:uuid,kind:z.enum(['service','inventory']),inventoryItemId:uuid.nullable(),sku:z.string().trim().min(2).max(80),label:z.string().trim().min(3).max(180),unit:z.string().trim().min(1).max(24),priceCents:z.number().int().positive().max(1000000000000),costCents:z.number().int().nonnegative().max(1000000000000),validFrom:date,validUntil:date.nullable()}).strict();
const addLine=z.object({action:z.literal('addQuoteLine'),key:uuid,id:uuid,opportunityId:uuid,offerId:uuid,quantityMilli:z.number().int().positive().max(1000000000)}).strict();
const revision=z.object({action:z.literal('snapshotProposalRevision'),key:uuid,id:uuid,opportunityId:uuid,proposalId:uuid}).strict();
const reviewer=z.object({action:z.literal('delegateReviewer'),key:uuid,id:uuid,reviewerActorId:z.string().min(8).max(200)}).strict();
const policy=z.object({action:z.literal('setApprovalPolicy'),key:uuid,reviewerActorId:z.string().min(8).max(200),thresholdCents:z.number().int().nonnegative().max(1000000000000),minimumMarginBp:z.number().int().min(0).max(10000)}).strict();
const requestApproval=z.object({action:z.literal('requestApproval'),key:uuid,id:uuid,revisionId:uuid}).strict();
const decide=z.object({action:z.literal('decideApproval'),key:uuid,approvalId:uuid,expectedVersion:z.number().int().positive(),decision:z.enum(['approved','rejected']),note:z.string().trim().min(5).max(2000)}).strict();
const commands=z.discriminatedUnion('action',[createOffer,addLine,revision,reviewer,policy,requestApproval,decide]);
function parseDate(s:string){return Number.isFinite(Date.parse(s+'T12:00:00Z'))&&new Date(s+'T12:00:00Z').toISOString().slice(0,10)===s;}
function asInt(v:string|number){return BigInt(v);}
function halfUp(unit:number,qty:number){return (BigInt(unit)*BigInt(qty)+500n)/1000n;}
function cents(value:bigint){if(value<0n||value>100000000000000n)throw new ApiError(409,'AMOUNT_LIMIT','Valor fora do limite permitido.');return value.toString();}

export async function GET(request:Request){
 let ctx:RequestContext|undefined;
 try{
  ctx=requestContext(request);
  requireIndividualForSensitiveCommercialData();
  const db=database();
  const [offers,lines,revisions,policies,inbox,delegations]=await Promise.all([
   db.prepare('SELECT id,kind,inventory_item_id AS "inventoryItemId",sku,label,unit,price_cents::text AS "priceCents",cost_cents::text AS "costCents",valid_from AS "validFrom",valid_until AS "validUntil",active,version FROM crm_catalog_offers WHERE owner_id=? ORDER BY label LIMIT 100').bind(ctx.actorId).all(),
   db.prepare('SELECT l.id,l.opportunity_id AS "opportunityId",l.offer_id AS "offerId",o.label,l.quantity_milli::text AS "quantityMilli",l.price_cents::text AS "priceCents",l.cost_cents::text AS "costCents" FROM crm_quote_line_drafts l JOIN crm_catalog_offers o ON o.owner_id=l.owner_id AND o.id=l.offer_id WHERE l.owner_id=? ORDER BY l.created_at DESC LIMIT 100').bind(ctx.actorId).all(),
   db.prepare('SELECT id,opportunity_id AS "opportunityId",proposal_id AS "proposalId",revision_number AS "revisionNumber",gross_cents::text AS "grossCents",estimated_cost_cents::text AS "costCents",margin_basis_points AS "marginBp",snapshot,created_at AS "createdAt" FROM crm_proposal_revisions WHERE owner_id=? ORDER BY created_at DESC LIMIT 100').bind(ctx.actorId).all(),
   db.prepare('SELECT reviewer_actor_id AS "reviewerId",threshold_cents::text AS "thresholdCents",minimum_margin_bp AS "minimumMarginBp" FROM crm_quote_approval_policies WHERE owner_id=?').bind(ctx.actorId).all(),
   db.prepare('SELECT id,revision_id AS "revisionId",state,requested_by AS "requestedBy",reviewer_actor_id AS "reviewerId",requested_at AS "requestedAt",row_version AS "rowVersion" FROM crm_quote_approvals WHERE reviewer_actor_id=? OR owner_id=? ORDER BY requested_at DESC LIMIT 100').bind(ctx.actorId,ctx.actorId).all(),
   db.prepare('SELECT reviewer_actor_id AS "reviewerId",active FROM crm_approval_delegations WHERE owner_id=?').bind(ctx.actorId).all(),
  ]);
  return respond({offers:offers.results,lines:lines.results,revisions:revisions.results,policies:policies.results,inbox:inbox.results,delegations:delegations.results,revisionMode:'immutable_crm_snapshot',canonicalProposalWrite:false},ctx);
 }catch(error){return failure(error,ctx);}
}

export async function POST(request:Request){
 let ctx:RequestContext|undefined;
 try{
  ctx=requestContext(request,true);
  requireIndividualForSensitiveCommercialData();
  const parsed=commands.safeParse(await jsonBody(request));
  if(!parsed.success)throw new ApiError(400,'VALIDATION_FAILED','Dados de governança comercial inválidos.');
  const c=parsed.data;
  if(c.action==='createOffer'){
   if((c.kind==='inventory')!==!!c.inventoryItemId || c.costCents>c.priceCents || !parseDate(c.validFrom) || (c.validUntil && (!parseDate(c.validUntil)||c.validUntil<c.validFrom)))throw new ApiError(400,'VALIDATION_FAILED','Catálogo ou vigência inválida.');
  }
  const hash=await fingerprint({actorId:ctx.actorId,command:c});
  const out=await database().transaction(async q=>{
   // A reviewer may be a different individual from the proposal owner. The
   // approval itself is the only cross-owner resource this endpoint can access.
   const reservation=await q('INSERT INTO crm_tier1_command_receipts(id,owner_id,request_hash,action) VALUES($1,$2,$3,$4) ON CONFLICT(id) DO NOTHING RETURNING id',[c.key,ctx!.actorId,hash,c.action]);
   if(!reservation.rowCount){
    const prior=await q('SELECT owner_id,request_hash,result FROM crm_tier1_command_receipts WHERE id=$1',[c.key]);
    if(!prior.rowCount||prior.rows[0].owner_id!==ctx!.actorId||prior.rows[0].request_hash!==hash||!prior.rows[0].result)throw new ApiError(409,'IDEMPOTENCY_CONFLICT','Chave já usada.');
    return prior.rows[0].result;
   }
   // Approval authorization is evaluated on every sensitive transition.
   // An old delegation is NOT an entitlement after account/tenant revocation.
   const assertReviewerEligible=async(ownerId:string,reviewerId:string)=>{
    if(ownerId===reviewerId)throw new ApiError(409,'SEGREGATION_REQUIRED','Aprovação própria proibida.');
    const account=await q('SELECT actor_id FROM cisne_login_accounts WHERE actor_id=$1 AND enabled=true',[reviewerId]);
    if(!account.rowCount)throw new ApiError(409,'REVIEWER_UNAVAILABLE','Conta pessoal do aprovador indisponível.');
    const membership=await q(
     "SELECT 1 FROM enterprise_tenant_memberships mine "+
     "JOIN enterprise_tenant_memberships peer ON peer.tenant_id=mine.tenant_id "+
     "JOIN enterprise_tenants t ON t.id=mine.tenant_id AND t.status='active' "+
     "WHERE mine.actor_id=$1 AND mine.status='active' "+
     "AND peer.actor_id=$2 AND peer.status='active' LIMIT 1",
     [ownerId,reviewerId]);
    if(!membership.rowCount)throw new ApiError(403,'REVIEWER_TENANT_MISMATCH',
      'Aprovação exige dois usuários ativos da mesma empresa.');
   };
   let result:{id:string;state:string;revisionNumber?:number};
   let eventOwner=ctx!.actorId,eventId='',resourceType='';
   switch(c.action){
    case 'createOffer':{
     if(c.inventoryItemId){
      const owned=await q('SELECT id FROM inventory_items WHERE id=$1 AND owner_id=$2',[c.inventoryItemId,ctx!.actorId]);
      if(!owned.rowCount)throw new ApiError(404,'NOT_FOUND','Item do estoque não disponível.');
     }
     const saved=await q('INSERT INTO crm_catalog_offers(id,owner_id,kind,inventory_item_id,sku,label,unit,price_cents,cost_cents,valid_from,valid_until) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) ON CONFLICT(id) DO NOTHING RETURNING id',[c.id,ctx!.actorId,c.kind,c.inventoryItemId,c.sku,c.label,c.unit,c.priceCents,c.costCents,c.validFrom,c.validUntil]);
     if(!saved.rowCount)throw new ApiError(409,'ALREADY_EXISTS','Oferta já existente.');
     result={id:c.id,state:'created'};eventId=c.id;resourceType='offer';break;
    }
    case 'addQuoteLine':{
     const opportunity=await q("SELECT stage FROM crm_opportunities WHERE id=$1 AND owner_id=$2 FOR UPDATE",[c.opportunityId,ctx!.actorId]);
     if(!opportunity.rowCount || ['won','lost'].includes(opportunity.rows[0].stage))throw new ApiError(409,'INVALID_STATE','Oportunidade indisponível.');
     const offer=await q("SELECT version,price_cents,cost_cents FROM crm_catalog_offers WHERE id=$1 AND owner_id=$2 AND active=true AND valid_from<=current_date AND (valid_until IS NULL OR valid_until>=current_date)",[c.offerId,ctx!.actorId]);
     if(!offer.rowCount)throw new ApiError(404,'NOT_FOUND','Oferta vigente não encontrada.');
     const price=cents(halfUp(Number(offer.rows[0].price_cents),c.quantityMilli)),cost=cents(halfUp(Number(offer.rows[0].cost_cents),c.quantityMilli));
     if(asInt(cost)>asInt(price))throw new ApiError(409,'INVALID_MARGIN','Custo excede a receita.');
     const saved=await q('INSERT INTO crm_quote_line_drafts(id,owner_id,opportunity_id,offer_id,offer_version,quantity_milli,price_cents,cost_cents) VALUES($1,$2,$3,$4,$5,$6,$7,$8) ON CONFLICT(id) DO NOTHING RETURNING id',[c.id,ctx!.actorId,c.opportunityId,c.offerId,offer.rows[0].version,c.quantityMilli,price,cost]);
     if(!saved.rowCount)throw new ApiError(409,'ALREADY_EXISTS','Linha já registrada.');
     result={id:c.id,state:'created'};eventId=c.id;resourceType='quote_line';break;
    }
    case 'snapshotProposalRevision':{
     const link=await q('SELECT cp.proposal_id,p.status FROM crm_opportunity_proposals cp JOIN proposals p ON p.id=cp.proposal_id AND p.owner_id=cp.owner_id WHERE cp.opportunity_id=$1 AND cp.owner_id=$2 AND cp.proposal_id=$3 FOR UPDATE OF p',[c.opportunityId,ctx!.actorId,c.proposalId]);
     if(!link.rowCount)throw new ApiError(404,'NOT_FOUND','Proposta vinculada não encontrada.');
     if(!['draft','submitted'].includes(link.rows[0].status))throw new ApiError(409,'INVALID_STATE','Proposta indisponível para revisão CRM.');
     const lines=await q('SELECT l.id,l.offer_id AS "offerId",l.offer_version AS "offerVersion",l.quantity_milli::text AS "quantityMilli",l.price_cents::text AS "priceCents",l.cost_cents::text AS "costCents",o.label,o.sku,o.unit FROM crm_quote_line_drafts l JOIN crm_catalog_offers o ON o.owner_id=l.owner_id AND o.id=l.offer_id WHERE l.owner_id=$1 AND l.opportunity_id=$2 ORDER BY l.created_at,l.id',[ctx!.actorId,c.opportunityId]);
     if(!lines.rowCount)throw new ApiError(409,'QUOTE_EMPTY','Inclua itens no orçamento antes de versionar.');
     let gross=0n,cost=0n;
     for(const line of lines.rows){gross+=asInt(line.priceCents);cost+=asInt(line.costCents);}
     if(gross<=0n)throw new ApiError(409,'INVALID_AMOUNT','Valor total nulo.');
     cents(gross);cents(cost);
     const previous=await q('SELECT coalesce(max(revision_number),0)::int AS n FROM crm_proposal_revisions WHERE owner_id=$1 AND proposal_id=$2',[ctx!.actorId,c.proposalId]);
     const n=previous.rows[0].n+1;
     const marginBp=Number(((gross-cost)*10000n)/gross);
     const saved=await q('INSERT INTO crm_proposal_revisions(id,owner_id,opportunity_id,proposal_id,revision_number,snapshot,gross_cents,estimated_cost_cents,margin_basis_points,created_by) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) ON CONFLICT(id) DO NOTHING RETURNING id',[c.id,ctx!.actorId,c.opportunityId,c.proposalId,n,JSON.stringify({lines:lines.rows,source:'crm_quote_line_drafts',proposalStatus:link.rows[0].status}),gross.toString(),cost.toString(),marginBp,ctx!.actorId]);
     if(!saved.rowCount)throw new ApiError(409,'ALREADY_EXISTS','Revisão já existente.');
     result={id:c.id,state:'snapshotted',revisionNumber:n};eventId=c.id;resourceType='proposal_revision';break;
    }
    case 'delegateReviewer':{
     if(process.env.RAILWAY_ENVIRONMENT_NAME==='staging' && process.env.CISNE_STAGING_AUTH_MODE!=='individual')throw new ApiError(409,'INDIVIDUAL_AUTH_REQUIRED','Aprovação requer contas individuais.');
     if(c.reviewerActorId===ctx!.actorId)throw new ApiError(409,'SEGREGATION_REQUIRED','Solicitante não pode aprovar.');
     await assertReviewerEligible(ctx!.actorId,c.reviewerActorId);
     const saved=await q('INSERT INTO crm_approval_delegations(id,owner_id,reviewer_actor_id) VALUES($1,$2,$3) ON CONFLICT(owner_id,reviewer_actor_id) DO NOTHING RETURNING id',[c.id,ctx!.actorId,c.reviewerActorId]);
     if(!saved.rowCount)throw new ApiError(409,'ALREADY_EXISTS','Revisor já delegado.');
     result={id:c.id,state:'delegated'};eventId=c.id;resourceType='delegation';break;
    }
    case 'setApprovalPolicy':{
     const reviewer=await q('SELECT id FROM crm_approval_delegations WHERE owner_id=$1 AND reviewer_actor_id=$2 AND active=true',[ctx!.actorId,c.reviewerActorId]);
     if(!reviewer.rowCount)throw new ApiError(409,'REVIEWER_REQUIRED','Delegue um revisor individual válido.');
     await assertReviewerEligible(ctx!.actorId,c.reviewerActorId);
     await q('INSERT INTO crm_quote_approval_policies(owner_id,reviewer_actor_id,threshold_cents,minimum_margin_bp) VALUES($1,$2,$3,$4) ON CONFLICT(owner_id) DO UPDATE SET reviewer_actor_id=EXCLUDED.reviewer_actor_id,threshold_cents=EXCLUDED.threshold_cents,minimum_margin_bp=EXCLUDED.minimum_margin_bp,updated_at=now()',[ctx!.actorId,c.reviewerActorId,c.thresholdCents,c.minimumMarginBp]);
     result={id:ctx!.actorId,state:'policy_updated'};eventId=ctx!.actorId;resourceType='approval_policy';break;
    }
    case 'requestApproval':{
     if(process.env.RAILWAY_ENVIRONMENT_NAME==='staging' && process.env.CISNE_STAGING_AUTH_MODE!=='individual')throw new ApiError(409,'INDIVIDUAL_AUTH_REQUIRED','Aprovação requer contas individuais.');
     const rev=await q('SELECT id,gross_cents,margin_basis_points FROM crm_proposal_revisions WHERE id=$1 AND owner_id=$2 FOR SHARE',[c.revisionId,ctx!.actorId]);
     if(!rev.rowCount)throw new ApiError(404,'NOT_FOUND','Revisão não encontrada.');
     const conf=await q('SELECT reviewer_actor_id,threshold_cents,minimum_margin_bp FROM crm_quote_approval_policies WHERE owner_id=$1',[ctx!.actorId]);
     if(!conf.rowCount)throw new ApiError(409,'APPROVAL_POLICY_REQUIRED','Configure aprovação com revisor distinto.');
     const policy=conf.rows[0];
     if(policy.reviewer_actor_id===ctx!.actorId)throw new ApiError(409,'SEGREGATION_REQUIRED','Revisor deve ser outra pessoa.');
     const delegated=await q('SELECT 1 FROM crm_approval_delegations WHERE owner_id=$1 AND reviewer_actor_id=$2 AND active=true',
      [ctx!.actorId,policy.reviewer_actor_id]);
     if(!delegated.rowCount)throw new ApiError(409,'REVIEWER_REVOKED','A delegação de aprovação foi revogada.');
     await assertReviewerEligible(ctx!.actorId,String(policy.reviewer_actor_id));
     const required=asInt(rev.rows[0].gross_cents)>=asInt(policy.threshold_cents)||rev.rows[0].margin_basis_points<policy.minimum_margin_bp;
     const saved=await q('INSERT INTO crm_quote_approvals(id,owner_id,revision_id,requested_by,reviewer_actor_id) VALUES($1,$2,$3,$4,$5) ON CONFLICT(owner_id,revision_id) DO NOTHING RETURNING id',[c.id,ctx!.actorId,c.revisionId,ctx!.actorId,policy.reviewer_actor_id]);
     if(!saved.rowCount)throw new ApiError(409,'APPROVAL_EXISTS','Revisão já submetida.');
     result={id:c.id,state:required?'pending_required':'pending_optional'};eventId=c.id;resourceType='approval';break;
    }
    case 'decideApproval':{
     if(process.env.RAILWAY_ENVIRONMENT_NAME==='staging' && process.env.CISNE_STAGING_AUTH_MODE!=='individual')throw new ApiError(409,'INDIVIDUAL_AUTH_REQUIRED','Decisão exige identidade individual.');
     const old=await q('SELECT owner_id,requested_by,state,row_version FROM crm_quote_approvals WHERE id=$1 AND reviewer_actor_id=$2 FOR UPDATE',[c.approvalId,ctx!.actorId]);
     if(!old.rowCount)throw new ApiError(404,'NOT_FOUND','Aprovação não atribuída ao usuário.');
     const row=old.rows[0];
     if(row.state!=='pending'||row.row_version!==c.expectedVersion)throw new ApiError(409,'VERSION_CONFLICT','Solicitação já decidida ou alterada.');
     if(row.requested_by===ctx!.actorId)throw new ApiError(409,'SEGREGATION_REQUIRED','Não é permitido autoaprovar.');
     const activeDelegation=await q(
      'SELECT 1 FROM crm_approval_delegations WHERE owner_id=$1 AND reviewer_actor_id=$2 AND active=true',
      [row.owner_id,ctx!.actorId]);
     if(!activeDelegation.rowCount)throw new ApiError(403,'REVIEWER_REVOKED','Delegação do revisor foi desativada.');
     await assertReviewerEligible(String(row.owner_id),ctx!.actorId);
     await q('UPDATE crm_quote_approvals SET state=$1,decision_note=$2,decided_by=$3,decided_at=now(),row_version=row_version+1 WHERE id=$4 AND reviewer_actor_id=$3',[c.decision,c.note,ctx!.actorId,c.approvalId]);
     eventOwner=row.owner_id;eventId=c.approvalId;resourceType='approval';
     result={id:c.approvalId,state:c.decision};break;
    }
   }
   await q('INSERT INTO crm_commercial_governance_events(id,owner_id,resource_type,resource_id,action,actor_id,detail) VALUES($1,$2,$3,$4,$5,$6,$7)',[crypto.randomUUID(),eventOwner,resourceType,eventId,c.action,ctx!.actorId,JSON.stringify({commandKey:c.key,state:result.state})]);
   await q('UPDATE crm_tier1_command_receipts SET result=$1 WHERE id=$2 AND owner_id=$3',[JSON.stringify(result),c.key,ctx!.actorId]);
   return result;
  });
  return respond({result:out},ctx,201);
 }catch(error){return failure(error,ctx);}
}
