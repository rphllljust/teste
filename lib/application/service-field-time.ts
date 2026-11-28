import {ApiError,fingerprint} from '../api/http';
import {memberRole,isVerifiedOwner,type Query} from './service-needs';
type Ctx={tenantId:string;needId:string;actorId:string;correlationId:string};
const forbidden=()=>new ApiError(403,'FORBIDDEN','Jornada disponível apenas para o executor ou os controladores verificados.');
async function scope(q:Query,c:Ctx){
 await memberRole(q,c.tenantId,c.actorId);
 const rows=await q('SELECT id,status,order_id FROM svc_needs WHERE tenant_id=$1 AND id=$2',
 [c.tenantId,c.needId]);
 if(!rows.rows.length)throw new ApiError(404,'NOT_FOUND','OS fora do contexto.');
 return rows.rows[0];
}
async function view(q:Query,c:Ctx,assignmentId?:string){
 const need=await scope(q,c),owner=await isVerifiedOwner(q,c.tenantId,c.actorId);
 const filter=assignmentId?' AND a.id=$3':'';
 const params=assignmentId?[c.tenantId,c.needId,assignmentId]:[c.tenantId,c.needId];
 const ass=await q(`SELECT a.id,a.employee_actor_id AS "employeeId",
  l.professional_id AS "professionalId",p.name AS "professionalName"
  FROM svc_assignments a JOIN svc_employee_links l ON l.tenant_id=a.tenant_id AND
    l.employee_actor_id=a.employee_actor_id
  LEFT JOIN professionals p ON p.id=l.professional_id
  WHERE a.tenant_id=$1 AND a.need_id=$2`+filter,params);
 if(!owner&&ass.rows.some(x=>x.employeeId!==c.actorId))throw forbidden();
 if(!owner&&!ass.rows.length)throw forbidden();
 const assignments=owner?ass.rows:ass.rows.filter(x=>x.employeeId===c.actorId);
 const ids=assignments.map(x=>x.id);
 const events=ids.length?(await q(`SELECT e.id,e.assignment_id AS "assignmentId",e.kind,
  e.start_event_id AS "startEventId",e.actor_id AS "employeeId",
  e.occurred_at AS "occurredAt",
  CASE WHEN e.kind='stop' THEN EXTRACT(EPOCH FROM(e.occurred_at-s.occurred_at))::bigint::text ELSE NULL END AS "elapsedSeconds",
  r.decision AS "reviewDecision",r.reason AS "reviewReason",r.reviewed_by_actor_id AS "reviewedBy"
  FROM svc_field_time_events e
  LEFT JOIN svc_field_time_events s ON s.id=e.start_event_id
  LEFT JOIN svc_field_time_reviews r ON r.stop_event_id=e.id
  WHERE e.tenant_id=$1 AND e.need_id=$2 AND e.assignment_id=ANY($3::uuid[])
  ORDER BY e.occurred_at,e.id LIMIT 501`,
 [c.tenantId,c.needId,ids])).rows:[];
 const summary=events.filter(e=>e.kind==='stop').reduce((x,e)=>{
  const seconds=BigInt(String(e.elapsedSeconds??0));
  return {totalSeconds:(BigInt(x.totalSeconds)+seconds).toString(),
   reviewedSeconds:(BigInt(x.reviewedSeconds)+(e.reviewDecision==='accepted'?seconds:0n)).toString(),
   pendingReviews:x.pendingReviews+(e.reviewDecision?0:1)};
 },{totalSeconds:'0',reviewedSeconds:'0',pendingReviews:0});
 return {needStatus:need.status,ownerCanReview:owner,actorIsExecutor:!owner,
  assignments,events:events.slice(0,500),summary,truncated:events.length>500,
  source:'postgres_authenticated_individual_worker_time_events',
  caution:'Tempo medido entre eventos reais do servidor, com aceite administrativo separado; não é folha de pagamento, ponto homologado ou cálculo de salários.'};
}
export async function getFieldTime(q:Query,c:Ctx,assignmentId?:string){return view(q,c,assignmentId);}
export async function recordFieldTime(q:Query,c:Ctx,input:{
 commandKey:string;assignmentId:string;action:'start'|'stop';startEventId?:string;
}){
 await scope(q,c);
 const hash=await fingerprint({scope:'field-time',tenantId:c.tenantId,needId:c.needId,actorId:c.actorId,body:input});
 await q('SELECT pg_advisory_xact_lock(hashtext($1)::bigint)',[c.actorId]);
 const prior=await q(`SELECT actor_id,need_id,request_hash FROM svc_field_time_events
   WHERE tenant_id=$1 AND command_key=$2`,[c.tenantId,input.commandKey]);
 if(prior.rows.length){
  const old=prior.rows[0];if(old.actor_id!==c.actorId||old.need_id!==c.needId||old.request_hash!==hash)
   throw new ApiError(409,'IDEMPOTENCY_CONFLICT','Chave já utilizada em outra marcação.');
  return {...await view(q,c,input.assignmentId),replayed:true};
 }
 const owns=await q(`SELECT n.status FROM svc_assignments a JOIN svc_needs n
  ON n.id=a.need_id AND n.tenant_id=a.tenant_id
  WHERE a.id=$1 AND a.tenant_id=$2 AND a.need_id=$3 AND a.employee_actor_id=$4
  FOR UPDATE OF n`,[input.assignmentId,c.tenantId,c.needId,c.actorId]);
 if(!owns.rows.length)throw new ApiError(404,'NOT_FOUND','Atribuição não pertence à identidade autenticada.');
 if(owns.rows[0].status!=='executing')
  throw new ApiError(409,'INVALID_STATE','Jornada só é permitida durante execução.');
 const receipt=await q(`SELECT 1 FROM svc_inbox_events
  WHERE assignment_id=$1 AND employee_actor_id=$2 AND event='received'`,[input.assignmentId,c.actorId]);
 if(!receipt.rows.length)throw new ApiError(409,'EMPLOYEE_RECEIPT_REQUIRED','Confirme recebimento antes de registrar jornada.');
 const active=await q(`SELECT e.id,e.assignment_id FROM svc_field_time_events e
  JOIN svc_assignments a ON a.id=e.assignment_id
  WHERE a.employee_actor_id=$1 AND e.kind='start'
   AND NOT EXISTS(SELECT 1 FROM svc_field_time_events stop WHERE stop.start_event_id=e.id)
  ORDER BY e.occurred_at DESC,e.id DESC LIMIT 1`,[c.actorId]);
 if(input.action==='start'){
  if(active.rows.length)throw new ApiError(409,'TIME_SESSION_ALREADY_OPEN','Finalize a jornada aberta antes de iniciar outra OS.');
  await q(`INSERT INTO svc_field_time_events
    (id,tenant_id,need_id,assignment_id,kind,actor_id,command_key,request_hash,correlation_id)
    VALUES(gen_random_uuid(),$1,$2,$3,'start',$4,$5,$6,$7)`,
   [c.tenantId,c.needId,input.assignmentId,c.actorId,input.commandKey,hash,c.correlationId]);
 }else{
  if(!input.startEventId||active.rows[0]?.id!==input.startEventId||
     active.rows[0]?.assignment_id!==input.assignmentId)
    throw new ApiError(409,'TIME_SESSION_MISMATCH','Finalize apenas a sessão aberta de sua própria atribuição.');
  const age=await q(`SELECT EXTRACT(EPOCH FROM(now()-occurred_at))::bigint AS seconds
   FROM svc_field_time_events WHERE id=$1 AND assignment_id=$2 AND actor_id=$3 FOR UPDATE`,
   [input.startEventId,input.assignmentId,c.actorId]);
  if(!age.rows.length||BigInt(String(age.rows[0].seconds))>86400n)
   throw new ApiError(409,'TIME_SESSION_EXCEEDED','Jornada superior a 24 horas exige ocorrência administrativa, sem baixa fictícia.');
  await q(`INSERT INTO svc_field_time_events
    (id,tenant_id,need_id,assignment_id,kind,start_event_id,actor_id,command_key,request_hash,correlation_id)
    VALUES(gen_random_uuid(),$1,$2,$3,'stop',$4,$5,$6,$7,$8)`,
   [c.tenantId,c.needId,input.assignmentId,input.startEventId,c.actorId,input.commandKey,hash,c.correlationId]);
 }
 return {...await view(q,c,input.assignmentId),replayed:false};
}
export async function reviewFieldTime(q:Query,c:Ctx,input:{
 stopEventId:string;decision:'accepted'|'returned';reason:string;
}){
 await memberRole(q,c.tenantId,c.actorId);
 if(!await isVerifiedOwner(q,c.tenantId,c.actorId))throw forbidden();
 const r=await q(`SELECT e.id,e.actor_id,e.kind,e.start_event_id
  FROM svc_field_time_events e WHERE e.id=$1 AND e.tenant_id=$2 AND e.need_id=$3 FOR UPDATE`,
 [input.stopEventId,c.tenantId,c.needId]);
 if(!r.rows.length||r.rows[0].kind!=='stop')throw new ApiError(404,'NOT_FOUND','Encerramento de jornada indisponível.');
 if(r.rows[0].actor_id===c.actorId)throw forbidden();
 const existing=await q('SELECT decision,reason,reviewed_by_actor_id FROM svc_field_time_reviews WHERE stop_event_id=$1',[input.stopEventId]);
 if(existing.rows.length){
  const x=existing.rows[0];if(x.decision===input.decision&&x.reason===input.reason&&x.reviewed_by_actor_id===c.actorId)
   return {...await view(q,c),replayed:true};
  throw new ApiError(409,'TIME_REVIEW_FINAL','A decisão anterior está preservada e é imutável.');
 }
 await q(`INSERT INTO svc_field_time_reviews(stop_event_id,tenant_id,need_id,decision,reason,reviewed_by_actor_id)
  VALUES($1,$2,$3,$4,$5,$6)`,[input.stopEventId,c.tenantId,c.needId,input.decision,input.reason,c.actorId]);
 return {...await view(q,c),replayed:false};
}
