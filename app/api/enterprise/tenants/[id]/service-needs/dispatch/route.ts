import {z} from 'zod';
import {database} from '../../../../../../../db/raw';
import {ApiError,failure,fingerprint,jsonBody,requestContext,respond,type RequestContext} from '../../../../../../../lib/api/http';
import {memberRole,isVerifiedOwner,type Query} from '../../../../../../../lib/application/service-needs';

export const dynamic='force-dynamic';
type Route={params:Promise<{id:string}>};
const uuid=z.string().uuid();
const filters=z.object({
 q:z.string().trim().max(160).default(''),
 status:z.enum(['received','in_analysis','approved','rejected','converted','released','executing','review_pending','completed']).optional(),
 priority:z.enum(['low','normal','high','urgent']).optional(),
 attention:z.enum(['all','requested_overdue','response_overdue','awaiting_assignment','awaiting_review','awaiting_measurement']).default('all'),
 sort:z.enum(['priority','requested','created.desc','sla']).default('priority'),
 page:z.coerce.number().int().min(1).max(10000).default(1),
 pageSize:z.coerce.number().int().refine(v=>[10,25,50,100].includes(v)).default(25),
}).strict();
const mutations=z.discriminatedUnion('action',[
 z.object({action:z.literal('setSla'),key:uuid,priority:z.enum(['low','normal','high','urgent']),
  expectedRevision:z.number().int().min(0),responseHours:z.number().int().min(1).max(720),
  resolutionHours:z.number().int().min(1).max(2160),
  reason:z.string().trim().min(8).max(1000)}).strict(),
 z.object({action:z.literal('triage'),key:uuid,needId:uuid,
  decision:z.enum(['acknowledged','escalated']),
  reason:z.string().trim().min(10).max(1000)}).strict(),
]);
const prioritySql="CASE n.priority WHEN 'urgent' THEN 1 WHEN 'high' THEN 2 WHEN 'normal' THEN 3 ELSE 4 END";
const attentionSql={
 requested_overdue:"n.requested_date<current_date::text AND n.status NOT IN ('completed','rejected')",
 response_overdue:"p.response_hours IS NOT NULL AND n.status='received' AND n.created_at+make_interval(hours=>p.response_hours)<now()",
 awaiting_assignment:"n.status='released' AND NOT EXISTS(SELECT 1 FROM svc_assignments a WHERE a.tenant_id=n.tenant_id AND a.need_id=n.id)",
 awaiting_review:"n.status='review_pending'",
 awaiting_measurement:"n.status='completed' AND NOT EXISTS(SELECT 1 FROM svc_measurement_links l WHERE l.tenant_id=n.tenant_id AND l.need_id=n.id)",
};
const sortSql={
 priority:prioritySql+',n.requested_date ASC,n.id ASC',
 requested:'n.requested_date ASC,'+prioritySql+',n.id ASC',
 'created.desc':'n.created_at DESC,n.id DESC',
 sla:'(n.created_at+make_interval(hours=>COALESCE(p.response_hours,2160))) ASC,n.id ASC',
};
async function tenantId(route:Route){
 const id=(await route.params).id;
 if(!uuid.safeParse(id).success)throw new ApiError(400,'VALIDATION_FAILED','Empresa inválida.');
 return id;
}
function like(value:string){return '%'+value.replace(/[\\%_]/g,'\\$&')+'%';}
async function read(q:Query,tenant:string,actor:string,request:Request){
 const role=await memberRole(q,tenant,actor);
 if(!['owner','admin','auditor'].includes(role))throw new ApiError(403,'FORBIDDEN','Somente controladores consultam a fila empresarial.');
 const p=filters.safeParse(Object.fromEntries(new URL(request.url).searchParams));
 if(!p.success)throw new ApiError(400,'VALIDATION_FAILED','Filtro ou paginação inválidos.');
 const f=p.data;
 const binds:unknown[]=[tenant],where=['n.tenant_id=$1'];
 if(f.status){binds.push(f.status);where.push('n.status=$'+binds.length);}
 if(f.priority){binds.push(f.priority);where.push('n.priority=$'+binds.length);}
 if(f.q){binds.push(like(f.q));const at=binds.length;
  where.push("(n.client_name ILIKE $"+at+" ESCAPE '\\' OR n.origin_ref ILIKE $"+at+" ESCAPE '\\' OR n.service_description ILIKE $"+at+" ESCAPE '\\')");
 }
 if(f.attention!=='all')where.push('('+attentionSql[f.attention]+')');
 const source=' FROM svc_needs n LEFT JOIN LATERAL (SELECT response_hours,resolution_hours,revision FROM svc_dispatch_sla_policies sp WHERE sp.tenant_id=n.tenant_id AND sp.priority=n.priority ORDER BY sp.revision DESC LIMIT 1) p ON true WHERE '+where.join(' AND ');
 const count=await q('SELECT count(*)::int AS count'+source,binds);
 const total=Number(count.rows[0]?.count??0);
 const limit=f.pageSize,offset=(f.page-1)*limit;
 const columns=[
 'n.id,n.client_name AS "clientName",n.origin_ref AS "originRef",n.service_description AS "serviceDescription",',
 'n.priority,n.status,n.requested_date AS "requestedDate",n.created_at AS "createdAt",n.order_id AS "orderId",n.row_version AS "rowVersion",',
 'p.response_hours AS "responseHours",p.resolution_hours AS "resolutionHours",p.revision AS "slaRevision",',
 'CASE WHEN p.response_hours IS NOT NULL THEN n.created_at+make_interval(hours=>p.response_hours) END AS "responseDeadline",',
 'CASE WHEN p.resolution_hours IS NOT NULL THEN n.created_at+make_interval(hours=>p.resolution_hours) END AS "resolutionDeadline",',
 '(n.requested_date<current_date::text AND n.status NOT IN (\'completed\',\'rejected\')) AS "requestedOverdue",',
 '(p.response_hours IS NOT NULL AND n.status=\'received\' AND n.created_at+make_interval(hours=>p.response_hours)<now()) AS "responseOverdue",',
 '(p.resolution_hours IS NOT NULL AND n.status NOT IN (\'completed\',\'rejected\') AND n.created_at+make_interval(hours=>p.resolution_hours)<now()) AS "resolutionOverdue",',
 '(SELECT count(*)::int FROM svc_assignments a WHERE a.tenant_id=n.tenant_id AND a.need_id=n.id) AS "assignedCount",',
 '(SELECT count(*)::int FROM svc_assignments a WHERE a.tenant_id=n.tenant_id AND a.need_id=n.id AND NOT EXISTS',
 '(SELECT 1 FROM svc_inbox_events e WHERE e.assignment_id=a.id AND e.event=\'received\')) AS "awaitingReceipt",',
 '(SELECT count(*)::int FROM svc_work_reports r WHERE r.tenant_id=n.tenant_id AND r.need_id=n.id AND NOT EXISTS',
 '(SELECT 1 FROM svc_work_report_reviews v WHERE v.report_id=r.id)) AS "awaitingReview",',
 '(SELECT count(*)::int FROM svc_measurement_links l WHERE l.tenant_id=n.tenant_id AND l.need_id=n.id) AS "measurementLinks",',
 '(SELECT jsonb_build_object(\'decision\',e.event_type,\'reason\',e.reason,\'recordedAt\',e.created_at,\'actorId\',e.actor_id)',
 'FROM svc_dispatch_attention_events e WHERE e.tenant_id=n.tenant_id AND e.need_id=n.id',
 'ORDER BY e.created_at DESC,e.id DESC LIMIT 1) AS "latestTriage"',
 ].join(' ');
 const results=await q('SELECT '+columns+source+' ORDER BY '+sortSql[f.sort]+' LIMIT $'+(binds.length+1)+' OFFSET $'+(binds.length+2),
  [...binds,limit,offset]);
 const policies=await q(
  'SELECT DISTINCT ON(priority) priority,revision,response_hours AS "responseHours",'+
  'resolution_hours AS "resolutionHours",reason,recorded_by_actor_id AS "recordedBy",'+
  'created_at AS "createdAt" FROM svc_dispatch_sla_policies WHERE tenant_id=$1 ORDER BY priority,revision DESC',[tenant]);
 return {items:results.rows,pageInfo:{page:f.page,pageSize:limit,total,hasMore:offset+results.rows.length<total},
  policies:policies.rows,filters:f,canManagePolicy:await isVerifiedOwner(q,tenant,actor),
  canTriage:role==='owner'||role==='admin',
  source:'postgres_authorized_worklist_no_inferred_sla',checkedAt:new Date().toISOString(),
  note:'Prazo solicitado e SLA contratual são indicadores distintos. SLA só existe com política explícita da empresa.'};
}
export async function GET(request:Request,route:Route){
 let ctx:RequestContext|undefined;
 try{
  ctx=requestContext(request);const tenant=await tenantId(route);
  const result=await database().transaction(q=>read(q,tenant,ctx!.actorId,request));
  return respond(result,ctx);
 }catch(e){return failure(e,ctx);}
}
export async function POST(request:Request,route:Route){
 let ctx:RequestContext|undefined;
 try{
  ctx=requestContext(request,true);const tenant=await tenantId(route);
  const c=mutations.safeParse(await jsonBody(request));
  if(!c.success)throw new ApiError(400,'VALIDATION_FAILED','Comando de distribuição inválido.');
  const data=c.data,hash=await fingerprint({actor:ctx.actorId,tenant,data});
  const result=await database().transaction(async q=>{
   const role=await memberRole(q,tenant,ctx!.actorId);
   if(data.action==='setSla'){
    if(!await isVerifiedOwner(q,tenant,ctx!.actorId))throw new ApiError(403,'FORBIDDEN','Somente owner verificado define SLA.');
    if(data.responseHours>data.resolutionHours)throw new ApiError(400,'VALIDATION_FAILED','Resposta não pode superar resolução.');
    await q('SELECT pg_advisory_xact_lock(hashtext($1),hashtext($2))',[tenant,'sla:'+data.priority]);
    const prior=await q('SELECT recorded_by_actor_id,request_hash,revision FROM svc_dispatch_sla_policies WHERE tenant_id=$1 AND command_key=$2',[tenant,data.key]);
    if(prior.rows.length){
     if(prior.rows[0].recorded_by_actor_id!==ctx!.actorId||prior.rows[0].request_hash!==hash)
      throw new ApiError(409,'IDEMPOTENCY_CONFLICT','Chave reutilizada com política diferente.');
     return {replayed:true,revision:Number(prior.rows[0].revision),priority:data.priority};
    }
    const latest=await q('SELECT COALESCE(MAX(revision),0)::int AS revision FROM svc_dispatch_sla_policies WHERE tenant_id=$1 AND priority=$2',[tenant,data.priority]);
    const revision=Number(latest.rows[0].revision);
    if(revision!==data.expectedRevision)throw new ApiError(409,'VERSION_CONFLICT','Política alterada por outro controlador.');
    await q('INSERT INTO svc_dispatch_sla_policies (id,tenant_id,priority,revision,response_hours,resolution_hours,reason,command_key,request_hash,recorded_by_actor_id) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)',
      [crypto.randomUUID(),tenant,data.priority,revision+1,data.responseHours,data.resolutionHours,data.reason,data.key,hash,ctx!.actorId]);
    return {replayed:false,revision:revision+1,priority:data.priority};
   }
   if(!['owner','admin'].includes(role))throw new ApiError(403,'FORBIDDEN','A gestão de exceções exige controlador.');
   await q('SELECT pg_advisory_xact_lock(hashtext($1),hashtext($2))',[tenant,'triage:'+data.key]);
   const existing=await q('SELECT actor_id,request_hash,need_id,event_type FROM svc_dispatch_attention_events WHERE tenant_id=$1 AND command_key=$2',[tenant,data.key]);
   if(existing.rows.length){
    const e=existing.rows[0];
    if(e.actor_id!==ctx!.actorId||e.request_hash!==hash||String(e.need_id)!==data.needId)
     throw new ApiError(409,'IDEMPOTENCY_CONFLICT','Chave de decisão utilizada com outro conteúdo.');
    return {replayed:true,needId:data.needId,decision:e.event_type};
   }
   const need=await q('SELECT status FROM svc_needs WHERE tenant_id=$1 AND id=$2 FOR SHARE',[tenant,data.needId]);
   if(!need.rows.length)throw new ApiError(404,'NOT_FOUND','Necessidade não disponível.');
   await q('INSERT INTO svc_dispatch_attention_events (id,tenant_id,need_id,command_key,event_type,reason,actor_id,request_hash,correlation_id) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)',
      [crypto.randomUUID(),tenant,data.needId,data.key,data.decision,data.reason,ctx!.actorId,hash,ctx!.correlationId]);
   return {replayed:false,needId:data.needId,decision:data.decision};
  });
  return respond({result},ctx,result.replayed?200:201);
 }catch(e){return failure(e,ctx);}
}
