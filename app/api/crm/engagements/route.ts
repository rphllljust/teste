import {z} from 'zod';
import {database} from '../../../../db/raw';
import {ApiError,failure,fingerprint,jsonBody,requestContext,respond,validDate,type RequestContext} from '../../../../lib/api/http';

export const dynamic='force-dynamic';
const uuid=z.string().uuid(),version=z.number().int().positive();
const create=z.object({action:z.literal('createEngagement'),key:uuid,
 engagement:z.object({id:uuid,opportunityId:uuid,kind:z.enum(['call','meeting','visit','email','task']),
 subject:z.string().trim().min(3).max(200),detail:z.string().trim().max(3000).default(''),
 dueAt:z.string().datetime({offset:true}).nullable()}).strict()}).strict();
const forecast=z.object({action:z.literal('setForecast'),key:uuid,opportunityId:uuid,
 expectedVersion:z.number().int().min(0),probabilityBps:z.number().int().min(0).max(10000),
 expectedCloseOn:z.string().refine(validDate)}).strict();
const input=z.discriminatedUnion('action',[create,
 z.object({action:z.literal('completeEngagement'),key:uuid,engagementId:uuid,expectedVersion:version}).strict(),
 z.object({action:z.literal('cancelEngagement'),key:uuid,engagementId:uuid,expectedVersion:version}).strict(),forecast]);
type Command=z.infer<typeof input>;
const resultJson=(v:unknown)=>typeof v==='string'?JSON.parse(v):v;
export async function GET(request:Request){
 let ctx:RequestContext|undefined;
 try{
  ctx=requestContext(request);
  const url=new URL(request.url),p=z.object({page:z.coerce.number().int().min(1).max(10000).default(1),
   opportunityId:uuid.optional()}).strict().safeParse({
    page:url.searchParams.get('page')??'1',...(url.searchParams.has('opportunityId')?{opportunityId:url.searchParams.get('opportunityId')}:{}),
   });
  if(!p.success||Array.from(url.searchParams.keys()).some(k=>!['page','opportunityId'].includes(k)))
   throw new ApiError(400,'VALIDATION_FAILED','Filtros comerciais inválidos.');
  const where='owner_id=$1'+(p.data.opportunityId?' AND opportunity_id=$2':'');
  const bind:unknown[]=[ctx.actorId];if(p.data.opportunityId)bind.push(p.data.opportunityId);
  const result=await database().transaction(async q=>{
   await q('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');
   const activities=await q(`SELECT id,opportunity_id AS "opportunityId",kind,subject,detail,
    due_at AS "dueAt",status,row_version AS "rowVersion",created_at AS "createdAt"
    FROM crm_engagements WHERE ${where} ORDER BY created_at DESC,id DESC
    LIMIT 25 OFFSET $${bind.length+1}`,[...bind,(p.data.page-1)*25]);
   const count=await q('SELECT COUNT(*)::int AS total FROM crm_engagements WHERE '+where,bind);
   const forecastWhere='o.owner_id=$1'+(p.data.opportunityId?' AND o.id=$2':'');
   const forecasts=await q(`SELECT o.id AS "opportunityId",o.title,o.stage,
    o.amount_cents::text AS "amountCents",f.probability_bps AS "probabilityBps",
    f.expected_close_on AS "expectedCloseOn",f.row_version AS "rowVersion",
    CASE WHEN f.opportunity_id IS NULL THEN NULL ELSE
    ((o.amount_cents::numeric*f.probability_bps)/10000)::numeric(30,2)::text END AS "weightedAmountCents"
    FROM crm_opportunities o LEFT JOIN crm_forecast_settings f ON f.opportunity_id=o.id
      AND f.owner_id=o.owner_id WHERE ${forecastWhere}
    ORDER BY o.created_at DESC,o.id DESC LIMIT 100`,bind);
   return {items:activities.rows,forecasts:forecasts.rows,
    total:Number(count.rows[0]?.total??0)};
  });
  return respond({items:result.items,forecasts:result.forecasts,
   pageInfo:{page:p.data.page,pageSize:25,total:result.total,hasMore:p.data.page*25<result.total},
   forecastDisclosure:'Probabilidade não cadastrada permanece NULL, nunca presumida.'},ctx);
 }catch(e){return failure(e,ctx);}
}
export async function POST(request:Request){
 let ctx:RequestContext|undefined;
 try{
  ctx=requestContext(request,true);
  const parsed=input.safeParse(await jsonBody(request));
  if(!parsed.success)throw new ApiError(400,'VALIDATION_FAILED','Comando comercial inválido.');
  const p:Command=parsed.data;
  const hash=await fingerprint({actor:ctx.actorId,scope:'crm.pipeline',command:p});
  const output=await database().transaction(async q=>{
   // Advisory lock serializes exact key replays across different business documents.
   await q('SELECT pg_advisory_xact_lock(hashtext($1))',[p.key]);
   const old=await q('SELECT actor_id,request_hash,result FROM crm_pipeline_commands WHERE id=$1',[p.key]);
   if(old.rows.length){
    const r=old.rows[0];
    if(r.actor_id!==ctx!.actorId||r.request_hash!==hash)
     throw new ApiError(409,'IDEMPOTENCY_CONFLICT','Chave comercial utilizada em outro comando.');
    return {...resultJson(r.result),replayed:true};
   }
   let opportunityId:string,resourceId:string,receipt:Record<string,unknown>;
   const now=new Date().toISOString();
   if(p.action==='createEngagement'){
    opportunityId=p.engagement.opportunityId;resourceId=p.engagement.id;
    const row=await q('SELECT stage FROM crm_opportunities WHERE id=$1 AND owner_id=$2 FOR UPDATE',[opportunityId,ctx!.actorId]);
    if(!row.rows.length)throw new ApiError(404,'NOT_FOUND','Oportunidade não encontrada.');
    if(row.rows[0].stage==='lost')throw new ApiError(409,'INVALID_STATE','Oportunidade perdida não admite nova atividade.');
    await q(`INSERT INTO crm_engagements(id,owner_id,opportunity_id,kind,subject,detail,due_at)
      VALUES($1,$2,$3,$4,$5,$6,$7)`,[resourceId,ctx!.actorId,opportunityId,p.engagement.kind,
     p.engagement.subject,p.engagement.detail,p.engagement.dueAt]);
    receipt={ok:true,resource:{type:'crmEngagement',id:resourceId,status:'open',rowVersion:1}};
   }else if(p.action==='setForecast'){
    opportunityId=p.opportunityId;resourceId=p.opportunityId;
    const opp=await q('SELECT stage FROM crm_opportunities WHERE id=$1 AND owner_id=$2 FOR UPDATE',[opportunityId,ctx!.actorId]);
    if(!opp.rows.length)throw new ApiError(404,'NOT_FOUND','Oportunidade não encontrada.');
    if(['won','lost'].includes(String(opp.rows[0].stage)))throw new ApiError(409,'INVALID_STATE','Previsão vedada para oportunidade encerrada.');
    let changed;
    if(p.expectedVersion===0)changed=await q(`INSERT INTO crm_forecast_settings(opportunity_id,owner_id,probability_bps,expected_close_on,updated_by)
       VALUES($1,$2,$3,$4,$2) ON CONFLICT DO NOTHING RETURNING row_version`,
       [opportunityId,ctx!.actorId,p.probabilityBps,p.expectedCloseOn]);
    else changed=await q(`UPDATE crm_forecast_settings SET probability_bps=$3,expected_close_on=$4,updated_by=$2,
       updated_at=now(),row_version=row_version+1
       WHERE opportunity_id=$1 AND owner_id=$2 AND row_version=$5 RETURNING row_version`,
       [opportunityId,ctx!.actorId,p.probabilityBps,p.expectedCloseOn,p.expectedVersion]);
    if(!changed.rowCount)throw new ApiError(409,'VERSION_CONFLICT','Forecast alterado em outra sessão.');
    receipt={ok:true,resource:{type:'crmForecast',id:resourceId,
     probabilityBps:p.probabilityBps,rowVersion:Number(changed.rows[0].row_version)}};
   }else{
    resourceId=p.engagementId;
    const row=await q('SELECT opportunity_id,status,row_version FROM crm_engagements WHERE id=$1 AND owner_id=$2 FOR UPDATE',
      [resourceId,ctx!.actorId]);
    if(!row.rows.length)throw new ApiError(404,'NOT_FOUND','Atividade não encontrada.');
    if(row.rows[0].status!=='open')throw new ApiError(409,'INVALID_STATE','Atividade já encerrada.');
    if(Number(row.rows[0].row_version)!==p.expectedVersion)
     throw new ApiError(409,'VERSION_CONFLICT','Atividade alterada em outra sessão.');
    opportunityId=String(row.rows[0].opportunity_id);
    const status=p.action==='completeEngagement'?'done':'cancelled';
    const updated=await q(`UPDATE crm_engagements SET status=$3,row_version=row_version+1,updated_at=now()
      WHERE id=$1 AND owner_id=$2 AND status='open' AND row_version=$4 RETURNING row_version`,
      [resourceId,ctx!.actorId,status,p.expectedVersion]);
    if(!updated.rowCount)throw new ApiError(409,'VERSION_CONFLICT','Atividade alterada.');
    receipt={ok:true,resource:{type:'crmEngagement',id:resourceId,status,rowVersion:Number(updated.rows[0].row_version)}};
   }
   await q(`INSERT INTO crm_pipeline_commands(id,owner_id,actor_id,action,resource_id,opportunity_id,request_hash,result,correlation_id,created_at)
    VALUES($1,$2,$2,$3,$4,$5,$6,$7,$8,$9)`,
    [p.key,ctx!.actorId,p.action,resourceId,opportunityId,hash,JSON.stringify(receipt),ctx!.correlationId,now]);
   return receipt;
  });
  return respond(output,ctx,p.action==='createEngagement'?201:200);
 }catch(e){return failure(e,ctx);}
}
