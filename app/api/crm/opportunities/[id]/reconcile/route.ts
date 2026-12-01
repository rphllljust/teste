import {z} from 'zod';
import {database} from '../../../../../../db/raw';
import {ApiError,failure,fingerprint,jsonBody,requestContext,respond,type RequestContext} from '../../../../../../lib/api/http';

export const dynamic='force-dynamic';
type Route={params:Promise<{id:string}>};
const uuid=z.string().uuid();
const schema=z.object({key:uuid,expectedVersion:z.number().int().positive(),
 reason:z.string().trim().min(15).max(500)}).strict();

/** Manual, idempotent correction of historical unclosed CRM stages.
 * Accepted proposals are canonical evidence; LOST requires separate business
 * reversal and can never be silently converted into WON.
 */
export async function POST(request:Request,route:Route){
 let ctx:RequestContext|undefined;
 try{
  ctx=requestContext(request,true);
  const id=(await route.params).id;
  if(!uuid.safeParse(id).success)throw new ApiError(400,'VALIDATION_FAILED','Oportunidade inválida.');
  const parsed=schema.safeParse(await jsonBody(request));
  if(!parsed.success)throw new ApiError(400,'VALIDATION_FAILED','Justificativa ou versão inválida.');
  const data=parsed.data,hash=await fingerprint({actor:ctx.actorId,id,data});
  const result=await database().transaction(async q=>{
   const now=new Date().toISOString();
   const reserved=await q(
    "INSERT INTO crm_commands(id,actor_id,request_hash,action,resource_id,result,correlation_id,created_at) "+
    "VALUES($1,$2,$3,'reconcileAcceptedProposal',$4,'',$5,$6) ON CONFLICT(id) DO NOTHING RETURNING id",
    [data.key,ctx!.actorId,hash,id,ctx!.correlationId,now]);
   if(!reserved.rowCount){
    const prior=await q('SELECT actor_id,request_hash,action,resource_id,result FROM crm_commands WHERE id=$1',[data.key]);
    const old=prior.rows[0];
    if(!old||old.actor_id!==ctx!.actorId||old.action!=='reconcileAcceptedProposal'||
      old.resource_id!==id||old.request_hash!==hash||!old.result)
      throw new ApiError(409,'IDEMPOTENCY_CONFLICT','Comando comercial duplicado.');
    return {...JSON.parse(String(old.result)),replayed:true};
   }
   const existing=await q('SELECT stage,row_version FROM crm_opportunities WHERE id=$1 AND owner_id=$2 FOR UPDATE',
      [id,ctx!.actorId]);
   const op=existing.rows[0] as {stage:string;row_version:number}|undefined;
   if(!op)throw new ApiError(404,'NOT_FOUND','Oportunidade indisponível no escopo autorizado.');
   if(op.row_version!==data.expectedVersion)throw new ApiError(409,'VERSION_CONFLICT','Atualize a versão antes da retificação.');
   if(op.stage==='lost')throw new ApiError(409,'CRM_LOST_WITH_COMMITMENT',
     'Uma oportunidade encerrada como perdida exige procedimento de reversão com evidência própria.');
   if(!['proposal','negotiation'].includes(op.stage))throw new ApiError(409,'INVALID_STATE','Somente proposta ou negociação pode ser regularizada.');
   const accepted=await q(
     "SELECT p.id FROM crm_opportunity_proposals o JOIN proposals p "+
     "ON p.id=o.proposal_id AND p.owner_id=o.owner_id "+
     "WHERE o.owner_id=$1 AND o.opportunity_id=$2 AND p.status='accepted' "+
     "AND NULLIF(trim(p.evidence_reference),'') IS NOT NULL LIMIT 1",
     [ctx!.actorId,id]);
   if(!accepted.rowCount)throw new ApiError(409,'ACCEPTED_PROPOSAL_REQUIRED','Não existe proposta aceita com evidência válida.');
   const updated=await q(
     "UPDATE crm_opportunities SET stage='won',row_version=row_version+1,updated_at=$1 "+
     "WHERE id=$2 AND owner_id=$3 RETURNING row_version",[now,id,ctx!.actorId]);
   const receipt={id,stage:'won',from:op.stage,proposalId:accepted.rows[0].id,
     rowVersion:updated.rows[0].row_version,reason:data.reason,source:'persisted_accepted_proposal'};
   await q('UPDATE crm_commands SET result=$1 WHERE id=$2 AND actor_id=$3',
      [JSON.stringify(receipt),data.key,ctx!.actorId]);
   return {...receipt,replayed:false};
  });
  return respond(result,ctx,result.replayed?200:201);
 }catch(error){return failure(error,ctx);}
}
