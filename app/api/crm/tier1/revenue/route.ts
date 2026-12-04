import { z } from 'zod';
import { database } from '../../../../../db/raw';
import { ApiError, failure, fingerprint, jsonBody, requestContext, respond, type RequestContext } from '../../../../../lib/api/http';

export const dynamic='force-dynamic';
const uuid=z.string().uuid(), date=z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const forecast=z.object({action:z.literal('setForecast'),key:uuid,opportunityId:uuid,expectedVersion:z.number().int().positive(),probabilityBp:z.number().int().min(0).max(10000),expectedCloseOn:date}).strict();
const lost=z.object({action:z.literal('closeLost'),key:uuid,opportunityId:uuid,expectedVersion:z.number().int().positive(),reasonCode:z.enum(['PRICE','COMPETITOR','TIMING','SCOPE','BUDGET','NO_DECISION','OTHER']),explanation:z.string().trim().max(2000).default('')}).strict();
const dimension=z.object({action:z.literal('createDimension'),key:uuid,id:uuid,kind:z.enum(['team','territory']),label:z.string().trim().min(2).max(120)}).strict();
const assign=z.object({action:z.literal('assignOpportunity'),key:uuid,opportunityId:uuid,teamId:uuid.nullable(),territoryId:uuid.nullable()}).strict();
const target=z.object({action:z.literal('setTarget'),key:uuid,id:uuid,scope:z.enum(['seller','team','territory']),dimensionId:uuid.nullable(),periodStart:date,targetCents:z.number().int().nonnegative().max(100000000000000)}).strict();
const commission=z.object({action:z.literal('setCommissionPolicy'),key:uuid,id:uuid,title:z.string().trim().min(3).max(120),rateBp:z.number().int().min(0).max(10000),validFrom:date,validUntil:date.nullable()}).strict();
const commands=z.discriminatedUnion('action',[forecast,lost,dimension,assign,target,commission]);
function validCalendar(s:string){return Number.isFinite(Date.parse(s+'T12:00:00Z'))&&new Date(s+'T12:00:00Z').toISOString().slice(0,10)===s;}
const stageBp="CASE o.stage WHEN 'won' THEN 10000 WHEN 'lost' THEN 0 ELSE coalesce(o.probability_bp,CASE o.stage WHEN 'discovery' THEN 1000 WHEN 'proposal' THEN 3500 WHEN 'negotiation' THEN 7000 ELSE 0 END) END";

export async function GET(request:Request) {
 let ctx:RequestContext|undefined;
 try {
  ctx=requestContext(request);
  const db=database();
  const [pipeline,monthly,opportunities,targets,dimensions,policies,lossReasons]=await Promise.all([
   db.prepare("SELECT o.stage,count(*)::int AS deals,coalesce(sum(o.amount_cents),0)::text AS \"amountCents\",coalesce(sum(floor((o.amount_cents::numeric*("+stageBp+")+5000)/10000)),0)::bigint::text AS \"weightedCents\" FROM crm_opportunities o WHERE o.owner_id=? GROUP BY o.stage ORDER BY o.stage").bind(ctx.actorId).all(),
   db.prepare("SELECT to_char(o.expected_close_on,'YYYY-MM') AS month,count(*)::int AS deals,coalesce(sum(floor((o.amount_cents::numeric*("+stageBp+")+5000)/10000)),0)::bigint::text AS \"weightedCents\",coalesce(sum(o.amount_cents),0)::text AS \"grossCents\" FROM crm_opportunities o WHERE o.owner_id=? AND o.expected_close_on IS NOT NULL AND o.stage NOT IN ('lost','won') GROUP BY to_char(o.expected_close_on,'YYYY-MM') ORDER BY month LIMIT 18").bind(ctx.actorId).all(),
   db.prepare("SELECT o.id,o.title,o.stage,o.amount_cents::text AS \"amountCents\",("+stageBp+") AS \"probabilityBp\",o.expected_close_on AS \"expectedCloseOn\",o.row_version AS \"rowVersion\",a.team_id AS \"teamId\",a.territory_id AS \"territoryId\",a.seller_actor_id AS \"sellerId\",l.reason_code AS \"lostReason\", l.explanation AS \"lostExplanation\" FROM crm_opportunities o LEFT JOIN crm_opportunity_sales_assignment a ON a.opportunity_id=o.id AND a.owner_id=o.owner_id LEFT JOIN crm_opportunity_losses l ON l.opportunity_id=o.id AND l.owner_id=o.owner_id WHERE o.owner_id=? ORDER BY o.created_at DESC LIMIT 100").bind(ctx.actorId).all(),
   db.prepare('SELECT id,scope,seller_actor_id AS "sellerId",dimension_id AS "dimensionId",period_start AS "periodStart",target_cents::text AS "targetCents" FROM crm_sales_targets WHERE owner_id=? ORDER BY period_start DESC LIMIT 100').bind(ctx.actorId).all(),
   db.prepare('SELECT id,kind,label FROM crm_sales_dimensions WHERE owner_id=? AND active=true ORDER BY kind,label LIMIT 100').bind(ctx.actorId).all(),
   db.prepare('SELECT id,title,rate_bp AS "rateBp",valid_from AS "validFrom",valid_until AS "validUntil",active FROM crm_commission_policies WHERE owner_id=? ORDER BY created_at DESC LIMIT 50').bind(ctx.actorId).all(),
   db.prepare('SELECT code,label FROM crm_lost_reason_codes WHERE active=true ORDER BY label').bind().all(),
  ]);
  // Commission is PROJECTION only. Actual accrued/payable requires verified billing/settlement evidence.
  const commissions=await db.prepare("SELECT o.id AS \"opportunityId\",o.title,o.amount_cents::text AS \"amountCents\",p.id AS \"policyId\",p.rate_bp AS \"rateBp\",floor((o.amount_cents::numeric*p.rate_bp+5000)/10000)::bigint::text AS \"projectedCents\",o.stage FROM crm_opportunities o JOIN LATERAL (SELECT id,rate_bp FROM crm_commission_policies p WHERE p.owner_id=o.owner_id AND p.active=true AND p.valid_from<=current_date AND (p.valid_until IS NULL OR p.valid_until>=current_date) ORDER BY p.valid_from DESC,p.id DESC LIMIT 1) p ON true WHERE o.owner_id=? AND o.stage IN ('negotiation','won') ORDER BY o.created_at DESC LIMIT 100").bind(ctx.actorId).all();
  return respond({pipeline:pipeline.results,monthly:monthly.results,opportunities:opportunities.results,targets:targets.results,dimensions:dimensions.results,policies:policies.results,lossReasons:lossReasons.results,commissions:commissions.results,commissionState:'projected_not_payable',segregation:'current_authenticated_owner_only'},ctx);
 }catch(error){return failure(error,ctx);}
}

export async function POST(request:Request) {
 let ctx:RequestContext|undefined;
 try {
  ctx=requestContext(request,true);
  const parsed=commands.safeParse(await jsonBody(request));
  if(!parsed.success)throw new ApiError(400,'VALIDATION_FAILED','Revise o comando de receita.');
  const c=parsed.data;
  if('expectedCloseOn' in c && !validCalendar(c.expectedCloseOn))throw new ApiError(400,'VALIDATION_FAILED','Data inválida.');
  if('periodStart' in c && (!validCalendar(c.periodStart)||!c.periodStart.endsWith('-01')))throw new ApiError(400,'VALIDATION_FAILED','A meta começa no primeiro dia do mês.');
  if('validFrom' in c && (!validCalendar(c.validFrom)||(c.validUntil && (!validCalendar(c.validUntil)||c.validUntil<c.validFrom))))
   throw new ApiError(400,'VALIDATION_FAILED','Vigência inválida.');
  if(c.action==='setTarget' && ((c.scope==='seller')!==!c.dimensionId))throw new ApiError(400,'VALIDATION_FAILED','Dimensão da meta inválida.');
  if(c.action==='closeLost' && c.reasonCode==='OTHER' && c.explanation.length<10)throw new ApiError(400,'VALIDATION_FAILED','Justifique o motivo Outro.');
  const hash=await fingerprint({actorId:ctx.actorId,command:c});
  const out=await database().transaction(async q=>{
   const reservation=await q('INSERT INTO crm_tier1_command_receipts(id,owner_id,request_hash,action) VALUES($1,$2,$3,$4) ON CONFLICT(id) DO NOTHING RETURNING id',[c.key,ctx!.actorId,hash,c.action]);
   if(!reservation.rowCount){
    const old=await q('SELECT owner_id,request_hash,result FROM crm_tier1_command_receipts WHERE id=$1',[c.key]);
    if(!old.rowCount||old.rows[0].owner_id!==ctx!.actorId||old.rows[0].request_hash!==hash||!old.rows[0].result)throw new ApiError(409,'IDEMPOTENCY_CONFLICT','Chave já usada.');
    return old.rows[0].result;
   }
   let result:{id:string;state:string;rowVersion?:number};
   if(c.action==='setForecast'||c.action==='closeLost'){
    const old=await q('SELECT row_version,stage FROM crm_opportunities WHERE id=$1 AND owner_id=$2 FOR UPDATE',[c.opportunityId,ctx!.actorId]);
    if(!old.rowCount)throw new ApiError(404,'NOT_FOUND','Oportunidade não encontrada.');
    if(old.rows[0].row_version!==c.expectedVersion)throw new ApiError(409,'VERSION_CONFLICT','Oportunidade foi alterada.');
    if(old.rows[0].stage==='lost'||old.rows[0].stage==='won')throw new ApiError(409,'INVALID_STATE','Oportunidade encerrada.');
    if(c.action==='setForecast'){
     const saved=await q('UPDATE crm_opportunities SET probability_bp=$1,expected_close_on=$2,row_version=row_version+1,updated_at=$3 WHERE id=$4 AND owner_id=$5 RETURNING row_version',[c.probabilityBp,c.expectedCloseOn,new Date().toISOString(),c.opportunityId,ctx!.actorId]);
     result={id:c.opportunityId,state:'forecast_updated',rowVersion:saved.rows[0].row_version};
    }else{
     await q('INSERT INTO crm_opportunity_losses(opportunity_id,owner_id,reason_code,explanation,actor_id) VALUES($1,$2,$3,$4,$5)',[c.opportunityId,ctx!.actorId,c.reasonCode,c.explanation,ctx!.actorId]);
     const saved=await q("UPDATE crm_opportunities SET stage='lost',probability_bp=0,row_version=row_version+1,updated_at=now() WHERE id=$1 AND owner_id=$2 RETURNING row_version",[c.opportunityId,ctx!.actorId]);
     result={id:c.opportunityId,state:'lost',rowVersion:saved.rows[0].row_version};
    }
   } else if(c.action==='createDimension'){
    const saved=await q('INSERT INTO crm_sales_dimensions(id,owner_id,kind,label) VALUES($1,$2,$3,$4) ON CONFLICT(id) DO NOTHING RETURNING id',[c.id,ctx!.actorId,c.kind,c.label]);
    if(!saved.rowCount)throw new ApiError(409,'ALREADY_EXISTS','Dimensão já cadastrada.');
    result={id:c.id,state:'created'};
   } else if(c.action==='assignOpportunity'){
    const owned=await q("SELECT id FROM crm_opportunities WHERE id=$1 AND owner_id=$2 AND stage NOT IN ('won','lost') FOR UPDATE",[c.opportunityId,ctx!.actorId]);
    if(!owned.rowCount)throw new ApiError(404,'NOT_FOUND','Oportunidade aberta não encontrada.');
    for(const [id,kind] of [[c.teamId,'team'],[c.territoryId,'territory']] as const){
     if(id){
      const ok=await q('SELECT id FROM crm_sales_dimensions WHERE id=$1 AND owner_id=$2 AND kind=$3 AND active=true',[id,ctx!.actorId,kind]);
      if(!ok.rowCount)throw new ApiError(409,'INVALID_DIMENSION','Equipe ou território não autorizado.');
     }
    }
    await q('INSERT INTO crm_opportunity_sales_assignment(opportunity_id,owner_id,seller_actor_id,team_id,territory_id) VALUES($1,$2,$3,$4,$5) ON CONFLICT(opportunity_id) DO UPDATE SET team_id=EXCLUDED.team_id,territory_id=EXCLUDED.territory_id,updated_at=now() WHERE crm_opportunity_sales_assignment.owner_id=EXCLUDED.owner_id',[c.opportunityId,ctx!.actorId,ctx!.actorId,c.teamId,c.territoryId]);
    result={id:c.opportunityId,state:'assigned'};
   } else if(c.action==='setTarget'){
    if(c.dimensionId){
     const expected=c.scope==='team'?'team':'territory';
     const owned=await q('SELECT id FROM crm_sales_dimensions WHERE id=$1 AND owner_id=$2 AND kind=$3 AND active=true',[c.dimensionId,ctx!.actorId,expected]);
     if(!owned.rowCount)throw new ApiError(409,'INVALID_DIMENSION','Dimensão não cadastrada.');
    }
    const old=await q('SELECT id FROM crm_sales_targets WHERE owner_id=$1 AND scope=$2 AND period_start=$3 AND (seller_actor_id=$4 OR dimension_id=$5) FOR UPDATE',[ctx!.actorId,c.scope,c.periodStart,ctx!.actorId,c.dimensionId]);
    if(old.rowCount)throw new ApiError(409,'TARGET_EXISTS','Meta já definida para período e dimensão.');
    const saved=await q('INSERT INTO crm_sales_targets(id,owner_id,scope,seller_actor_id,dimension_id,period_start,target_cents) VALUES($1,$2,$3,$4,$5,$6,$7) ON CONFLICT(id) DO NOTHING RETURNING id',[c.id,ctx!.actorId,c.scope,c.scope==='seller'?ctx!.actorId:null,c.dimensionId,c.periodStart,c.targetCents]);
    if(!saved.rowCount)throw new ApiError(409,'ALREADY_EXISTS','Meta já cadastrada.');
    result={id:c.id,state:'created'};
   } else {
    const saved=await q('INSERT INTO crm_commission_policies(id,owner_id,title,rate_bp,valid_from,valid_until) VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT(id) DO NOTHING RETURNING id',[c.id,ctx!.actorId,c.title,c.rateBp,c.validFrom,c.validUntil]);
    if(!saved.rowCount)throw new ApiError(409,'ALREADY_EXISTS','Política já cadastrada.');
    result={id:c.id,state:'created'};
   }
   if('opportunityId' in c)await q('INSERT INTO crm_revenue_events(id,owner_id,opportunity_id,action,actor_id,detail) VALUES($1,$2,$3,$4,$5,$6)',[crypto.randomUUID(),ctx!.actorId,c.opportunityId,c.action,ctx!.actorId,JSON.stringify(c)]);
   await q('UPDATE crm_tier1_command_receipts SET result=$1 WHERE id=$2 AND owner_id=$3',[JSON.stringify(result),c.key,ctx!.actorId]);
   return result;
  });
  return respond({result:out},ctx,201);
 }catch(error){return failure(error,ctx);}
}
