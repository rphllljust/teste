import {ApiError,fingerprint} from '../api/http';
import {memberRole,isVerifiedOwner,type Query} from './service-needs';
type C={tenantId:string;needId:string;actorId:string;correlationId:string};
const notFound=()=>new ApiError(404,'NOT_FOUND','Registro fora do contexto autorizado.');
async function access(q:Query,c:C){
 await memberRole(q,c.tenantId,c.actorId);
 const n=await q('SELECT id,status FROM svc_needs WHERE tenant_id=$1 AND id=$2',[c.tenantId,c.needId]);
 if(!n.rows.length)throw notFound();
 const owner=await isVerifiedOwner(q,c.tenantId,c.actorId);
 const assigned=owner?true:!!(await q(`SELECT 1 FROM svc_assignments
  WHERE tenant_id=$1 AND need_id=$2 AND employee_actor_id=$3`,
 [c.tenantId,c.needId,c.actorId])).rows.length;
 if(!assigned)throw new ApiError(403,'FORBIDDEN','Acesso permitido apenas à equipe vinculada ou controlador verificado.');
 return {status:String(n.rows[0].status),owner};
}
async function dossier(q:Query,c:C,ctx?:{status:string;owner:boolean}){
 const scope=ctx??await access(q,c);
 const r=await q(`SELECT h.id,h.assignment_id AS "assignmentId",h.kind,h.severity,h.description,
  h.evidence_ref AS "evidenceRef",h.opened_by_actor_id AS "reportedBy",
  h.opened_at AS "openedAt",d.decision,d.reason,d.decision_actor_id AS "decidedBy",
  d.decided_at AS "decidedAt"
  FROM svc_quality_holds h LEFT JOIN svc_quality_hold_decisions d ON d.hold_id=h.id
  WHERE h.tenant_id=$1 AND h.need_id=$2
  ORDER BY h.opened_at DESC,h.id DESC LIMIT 201`,[c.tenantId,c.needId]);
 const items=scope.owner?r.rows:r.rows.filter(x=>x.reportedBy===c.actorId);
 const pending=items.filter(x=>!x.decision);
 return {needStatus:scope.status,ownerCanDecide:scope.owner,items:items.slice(0,200),
  summary:{total:items.length,pending:pending.length,critical:pending.filter(x=>x.severity==='critical').length},
  truncated:r.rows.length>200,source:'tenant_assigned_quality_hold_immutable_lifecycle',
  caution:'Registro de desvio não certifica segurança. Reabertura exige novo evento; decisão independente preserva o histórico, sem apagar ocorrência.'};
}
export async function getQualityHolds(q:Query,c:C){return dossier(q,c);}
export async function openQualityHold(q:Query,c:C,input:{
 commandKey:string;kind:'safety'|'quality'|'client'|'material'|'equipment';
 severity:'minor'|'major'|'critical';description:string;evidenceRef?:string|null;
 assignmentId?:string;
}){
 const current=await access(q,c);
 const hash=await fingerprint({scope:'service.quality.open',tenantId:c.tenantId,needId:c.needId,actorId:c.actorId,body:input});
 const existing=await q(`SELECT need_id,request_hash,opened_by_actor_id
  FROM svc_quality_holds WHERE tenant_id=$1 AND command_key=$2`,[c.tenantId,input.commandKey]);
 if(existing.rows.length){
  const row=existing.rows[0];
  if(row.need_id!==c.needId||row.request_hash!==hash||row.opened_by_actor_id!==c.actorId)
   throw new ApiError(409,'IDEMPOTENCY_CONFLICT','Chave de ocorrência já usada.');
  return {...await dossier(q,c,current),replayed:true};
 }
 if(!['executing','review_pending'].includes(current.status))
  throw new ApiError(409,'INVALID_STATE','Desvios pertencem a execução ou conferência pendente.');
 if(!current.owner&&!input.assignmentId)
  throw new ApiError(400,'VALIDATION_FAILED','Empregado deve informar sua atribuição.');
 if(input.assignmentId){
  const assigned=await q(`SELECT 1 FROM svc_assignments
    WHERE id=$1 AND tenant_id=$2 AND need_id=$3`+(current.owner?'':' AND employee_actor_id=$4'),
   current.owner?[input.assignmentId,c.tenantId,c.needId]:[input.assignmentId,c.tenantId,c.needId,c.actorId]);
  if(!assigned.rows.length)throw notFound();
 }
 await q(`INSERT INTO svc_quality_holds
  (id,tenant_id,need_id,assignment_id,kind,severity,description,evidence_ref,
   opened_by_actor_id,command_key,request_hash,correlation_id)
  VALUES(gen_random_uuid(),$1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
 [c.tenantId,c.needId,input.assignmentId??null,input.kind,input.severity,input.description,
 input.evidenceRef??null,c.actorId,input.commandKey,hash,c.correlationId]);
 return {...await dossier(q,c,current),replayed:false};
}
export async function decideQualityHold(q:Query,c:C,input:{
 holdId:string;decision:'resolved'|'rejected';reason:string;
}){
 const scope=await access(q,c);
 if(!scope.owner)throw new ApiError(403,'FORBIDDEN','Somente controladores verificados podem decidir desvios.');
 const held=await q(`SELECT id,opened_by_actor_id AS reporter
  FROM svc_quality_holds WHERE id=$1 AND tenant_id=$2 AND need_id=$3 FOR UPDATE`,
 [input.holdId,c.tenantId,c.needId]);
 if(!held.rows.length)throw notFound();
 if(held.rows[0].reporter===c.actorId)
  throw new ApiError(409,'FOUR_EYES_REQUIRED','O autor da ocorrência não pode aprovar a própria resolução.');
 const decided=await q('SELECT decision,reason,decision_actor_id FROM svc_quality_hold_decisions WHERE hold_id=$1',[input.holdId]);
 if(decided.rows.length){
  const previous=decided.rows[0];
  if(previous.decision===input.decision&&previous.reason===input.reason&&previous.decision_actor_id===c.actorId)
   return {...await dossier(q,c,scope),replayed:true};
  throw new ApiError(409,'DECISION_FINAL','Decisão imutável já registrada.');
 }
 await q(`INSERT INTO svc_quality_hold_decisions
  (hold_id,tenant_id,need_id,decision,reason,decision_actor_id)
  VALUES($1,$2,$3,$4,$5,$6)`,[input.holdId,c.tenantId,c.needId,input.decision,input.reason,c.actorId]);
 return {...await dossier(q,c,scope),replayed:false};
}
export async function unresolvedQuality(q:Query,tenantId:string,needId:string,criticalOnly=false){
 const rows=await q(`SELECT count(*)::int AS pending FROM svc_quality_holds h
  WHERE h.tenant_id=$1 AND h.need_id=$2
   AND NOT EXISTS(SELECT 1 FROM svc_quality_hold_decisions d WHERE d.hold_id=h.id)`+
   (criticalOnly?" AND h.severity='critical'":''),[tenantId,needId]);
 return Number(rows.rows[0]?.pending??0);
}
