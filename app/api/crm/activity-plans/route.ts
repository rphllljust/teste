import {z} from 'zod';
import {database} from '../../../../db/raw';
import {ApiError,failure,fingerprint,jsonBody,requestContext,respond,type RequestContext} from '../../../../lib/api/http';
export const dynamic='force-dynamic';
const uuid=z.string().uuid(),date=z.string().datetime({offset:true});
const command=z.object({key:uuid,engagementId:uuid,expectedVersion:z.number().int().min(0),
 priority:z.enum(['low','normal','high','urgent']),followupAt:date.nullable(),
 note:z.string().trim().min(5).max(1000)}).strict();
export async function GET(request:Request){
 let ctx:RequestContext|undefined;
 try{
  ctx=requestContext(request);
  const qs=new URL(request.url).searchParams;
  const page=Number(qs.get('page')??'1'),state=qs.get('state')??'all';
  // A single worklist page carries at most 25 engagements; select exactly those IDs.
  const idsParam=qs.get('engagementIds');
  const ids=idsParam===null?null:idsParam.split(',');
  if(!Number.isSafeInteger(page)||page<1||page>10000||!['all','overdue','upcoming','completed'].includes(state)||
   (ids!==null&&(!ids.length||ids.length>25||new Set(ids).size!==ids.length||ids.some(id=>!uuid.safeParse(id).success)))||
   [...qs.keys()].some(k=>!['page','state','engagementIds'].includes(k)))
   throw new ApiError(400,'VALIDATION_FAILED','Filtro de agenda comercial inválido.');
  const result=await database().transaction(async q=>{
   await q('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');
   const filter=state==='overdue'?" AND e.status='open' AND COALESCE(p.followup_at,e.due_at)<now()":
    state==='upcoming'?" AND e.status='open' AND COALESCE(p.followup_at,e.due_at)>=now()":
    state==='completed'?" AND e.status='done'":'';
   const binds:unknown[]=[ctx!.actorId];
   const byIds=ids===null?'':(' AND e.id=ANY($2::uuid[])');
   if(ids)binds.push(ids);
   const n=await q(`SELECT COUNT(*)::int n FROM crm_engagements e
    LEFT JOIN crm_activity_plans p ON p.engagement_id=e.id AND p.owner_id=e.owner_id
    WHERE e.owner_id=$1`+byIds+filter,binds);
   const rows=await q(`SELECT e.id,e.id AS "engagementId",e.opportunity_id AS "opportunityId",o.title AS "opportunityTitle",
    e.kind,e.subject,e.status,e.due_at AS "dueAt",e.row_version AS "activityVersion",
    p.priority,COALESCE(p.assignee_id,e.owner_id) AS "assigneeId",p.followup_at AS "followupAt",
    p.note,p.row_version AS "planVersion",
    (e.status='open' AND COALESCE(p.followup_at,e.due_at)<now()) AS overdue
    FROM crm_engagements e JOIN crm_opportunities o ON o.id=e.opportunity_id AND o.owner_id=e.owner_id
    LEFT JOIN crm_activity_plans p ON p.engagement_id=e.id AND p.owner_id=e.owner_id
    WHERE e.owner_id=$1`+byIds+filter+` ORDER BY COALESCE(p.followup_at,e.due_at) ASC NULLS LAST,e.id
    LIMIT 25 OFFSET import {z} from 'zod';
import {database} from '../../../../db/raw';
import {ApiError,failure,fingerprint,jsonBody,requestContext,respond,type RequestContext} from '../../../../lib/api/http';
export const dynamic='force-dynamic';
const uuid=z.string().uuid(),date=z.string().datetime({offset:true});
const command=z.object({key:uuid,engagementId:uuid,expectedVersion:z.number().int().min(0),
 priority:z.enum(['low','normal','high','urgent']),followupAt:date.nullable(),
 note:z.string().trim().min(5).max(1000)}).strict();
export async function GET(request:Request){
 let ctx:RequestContext|undefined;
 try{
  ctx=requestContext(request);
  const qs=new URL(request.url).searchParams;
  const page=Number(qs.get('page')??'1'),state=qs.get('state')??'all';
  // A single worklist page carries at most 25 engagements; select exactly those IDs.
  const idsParam=qs.get('engagementIds');
  const ids=idsParam===null?null:idsParam.split(',');
  if(!Number.isSafeInteger(page)||page<1||page>10000||!['all','overdue','upcoming','completed'].includes(state)||
   (ids!==null&&(!ids.length||ids.length>25||new Set(ids).size!==ids.length||ids.some(id=>!uuid.safeParse(id).success)))||
   [...qs.keys()].some(k=>!['page','state','engagementIds'].includes(k)))
   throw new ApiError(400,'VALIDATION_FAILED','Filtro de agenda comercial inválido.');
  const result=await database().transaction(async q=>{
   await q('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');
   const filter=state==='overdue'?" AND e.status='open' AND COALESCE(p.followup_at,e.due_at)<now()":
    state==='upcoming'?" AND e.status='open' AND COALESCE(p.followup_at,e.due_at)>=now()":
    state==='completed'?" AND e.status='done'":'';
   const binds:unknown[]=[ctx!.actorId];
   const byIds=ids===null?'':(' AND e.id=ANY($2::uuid[])');
   if(ids)binds.push(ids);
   const n=await q(`SELECT COUNT(*)::int n FROM crm_engagements e
    LEFT JOIN crm_activity_plans p ON p.engagement_id=e.id AND p.owner_id=e.owner_id
    WHERE e.owner_id=$1`+byIds+filter,binds);
   const rows=await q(`SELECT e.id,e.id AS "engagementId",e.opportunity_id AS "opportunityId",o.title AS "opportunityTitle",
    e.kind,e.subject,e.status,e.due_at AS "dueAt",e.row_version AS "activityVersion",
    p.priority,COALESCE(p.assignee_id,e.owner_id) AS "assigneeId",p.followup_at AS "followupAt",
    p.note,p.row_version AS "planVersion",
    (e.status='open' AND COALESCE(p.followup_at,e.due_at)<now()) AS overdue
    FROM crm_engagements e JOIN crm_opportunities o ON o.id=e.opportunity_id AND o.owner_id=e.owner_id
    LEFT JOIN crm_activity_plans p ON p.engagement_id=e.id AND p.owner_id=e.owner_id
    WHERE e.owner_id=$1`+byIds+filter+` ORDER BY COALESCE(p.followup_at,e.due_at) ASC NULLS LAST,e.id
+(binds.length+1),[...binds,(page-1)*25]);
   return {items:rows.rows,total:Number(n.rows[0]?.n??0)};
  });
  return respond({...result,pageInfo:{page,pageSize:25,total:result.total,hasMore:page*25<result.total}},ctx);
 }catch(e){return failure(e,ctx);}
}
export async function POST(request:Request){
 let ctx:RequestContext|undefined;
 try{
  ctx=requestContext(request,true);
  const parsed=command.safeParse(await jsonBody(request));
  if(!parsed.success)throw new ApiError(400,'VALIDATION_FAILED','Planejamento de atividade inválido.');
  const p=parsed.data,hash=await fingerprint({actor:ctx.actorId,scope:'crm.activity.plan',command:p});
  const output=await database().transaction(async q=>{
   await q('SELECT pg_advisory_xact_lock(hashtext($1))',[p.key]);
   const prior=await q('SELECT actor_id,request_hash,result FROM crm_activity_plan_events WHERE id=$1',[p.key]);
   if(prior.rowCount){
    const old=prior.rows[0];
    if(old.actor_id!==ctx!.actorId||old.request_hash!==hash)throw new ApiError(409,'IDEMPOTENCY_CONFLICT','Chave comercial reutilizada.');
    return {...(typeof old.result==='string'?JSON.parse(old.result):old.result),replayed:true};
   }
   const activity=await q(`SELECT e.status,e.opportunity_id,o.stage FROM crm_engagements e
    JOIN crm_opportunities o ON o.id=e.opportunity_id AND o.owner_id=e.owner_id
    WHERE e.id=$1 AND e.owner_id=$2 FOR UPDATE OF e`,[p.engagementId,ctx!.actorId]);
   if(!activity.rowCount)throw new ApiError(404,'NOT_FOUND','Atividade comercial não encontrada.');
   if(activity.rows[0].status!=='open'||['won','lost'].includes(String(activity.rows[0].stage)))
    throw new ApiError(409,'INVALID_STATE','Oportunidade ou atividade encerrada.');
   const existing=await q('SELECT row_version FROM crm_activity_plans WHERE engagement_id=$1 AND owner_id=$2 FOR UPDATE',
    [p.engagementId,ctx!.actorId]);
   if((existing.rowCount?Number(existing.rows[0].row_version):0)!==p.expectedVersion)
    throw new ApiError(409,'VERSION_CONFLICT','Planejamento foi alterado por outro comando.');
   const now=new Date().toISOString();
   const next=p.expectedVersion+1;
   if(!existing.rowCount){
    await q(`INSERT INTO crm_activity_plans(engagement_id,owner_id,assignee_id,priority,followup_at,note,row_version,updated_at)
      VALUES($1,$2,$2,$3,$4,$5,1,$6)`,[p.engagementId,ctx!.actorId,p.priority,p.followupAt,p.note,now]);
   }else{
    await q(`UPDATE crm_activity_plans SET priority=$3,followup_at=$4,note=$5,row_version=$6,updated_at=$7
      WHERE engagement_id=$1 AND owner_id=$2`,[p.engagementId,ctx!.actorId,p.priority,p.followupAt,p.note,next,now]);
   }
   const receipt={ok:true,resource:{type:'crmActivityPlan',id:p.engagementId,rowVersion:next,priority:p.priority}};
   await q(`INSERT INTO crm_activity_plan_events(id,engagement_id,owner_id,actor_id,action,row_version,
      request_hash,result,correlation_id,created_at) VALUES($1,$2,$3,$3,'schedule',$4,$5,$6,$7,$8)`,
      [p.key,p.engagementId,ctx!.actorId,next,hash,JSON.stringify(receipt),ctx!.correlationId,now]);
   return receipt;
  });
  return respond(output,ctx);
 }catch(e){return failure(e,ctx);}
}
