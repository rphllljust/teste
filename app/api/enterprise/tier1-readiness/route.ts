import {z} from 'zod';
import {database} from '../../../../db/raw';
import {ApiError,failure,fingerprint,jsonBody,requestContext,respond,validDate,type RequestContext} from '../../../../lib/api/http';
import {requireIndividualStagingAction} from '../../../../lib/api/individual-stage-guard';
import {getErpTier1Readiness,erpProcessProbes,externalAcceptanceGates} from '../../../../lib/application/erp-tier1-readiness';
import {integrityRules} from '../../../../lib/application/enterprise-transaction-integrity';

export const dynamic='force-dynamic';
const evidenceCode=z.string().regex(/^[A-Z][A-Z0-9_]{3,89}$/);
const command=z.object({
 action:z.enum(['acknowledge','assign','mitigation_started','evidence_submitted','reopened']),
 key:z.string().uuid(),ruleCode:evidenceCode,
 reason:z.string().trim().min(12).max(1500),
 assignedActorId:z.string().trim().min(1).max(200).nullable().optional(),
 dueDate:z.string().nullable().optional(),
 evidenceReference:z.string().trim().min(8).max(300).nullable().optional(),
}).strict().superRefine((value,ctx)=>{
 if(value.action==='assign'&&!value.assignedActorId)
  ctx.addIssue({code:z.ZodIssueCode.custom,path:['assignedActorId'],message:'Responsável obrigatório'});
 if(value.action==='evidence_submitted'&&!value.evidenceReference)
  ctx.addIssue({code:z.ZodIssueCode.custom,path:['evidenceReference'],message:'Referência obrigatória'});
 if(value.dueDate&&!validDate(value.dueDate))
  ctx.addIssue({code:z.ZodIssueCode.custom,path:['dueDate'],message:'Data inválida'});
});
const codes=new Set([...integrityRules.map(x=>x.code),...externalAcceptanceGates.map(x=>x.id),
 ...erpProcessProbes.map(x=>'NO_EVIDENCE_'+x.id.toUpperCase())]);

/** An owner-scope ERP evaluation from one consistent DB snapshot.
 * A successful HTTP response is never a business GO or a fiscal/bank attestation.
 */
export async function GET(request:Request){
 let ctx:RequestContext|undefined;
 try{
  ctx=requestContext(request);
  const data=await database().transaction(async q=>{
   await q('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');
   return getErpTier1Readiness(q,ctx!.actorId);
  });
  return respond({...data,checkedAt:new Date().toISOString()},ctx);
 }catch(e){return failure(e,ctx);}
}

/** Append-only operational remediation ledger.
 * Submitting an evidence reference is not a verification of the evidence.
 * Never updates CRM stages, invoices, journals, bank matches, or finding counts.
 */
export async function POST(request:Request){
 let ctx:RequestContext|undefined;
 try{
  ctx=requestContext(request,true);
  requireIndividualStagingAction('registro de responsável e evidência de homologação');
  const parsed=command.safeParse(await jsonBody(request));
  if(!parsed.success)throw new ApiError(400,'VALIDATION_FAILED','Ação de homologação inválida.');
  const data=parsed.data;
  if(!codes.has(data.ruleCode))throw new ApiError(400,'UNKNOWN_RULE','O código de controle não existe nesta versão.');
  const requestHash=await fingerprint({actor:ctx.actorId,command:data});
  const result=await database().transaction(async q=>{
   await q('SELECT pg_advisory_xact_lock(hashtext($1),hashtext($2))',
    [ctx!.actorId,'erp-readiness:'+data.key]);
   const prior=await q('SELECT id::text,request_hash,rule_code,action FROM erp_readiness_actions WHERE owner_id=$1 AND command_key=$2',
    [ctx!.actorId,data.key]);
   if(prior.rows.length){
    if(prior.rows[0].request_hash!==requestHash)
     throw new ApiError(409,'IDEMPOTENCY_CONFLICT','Chave já usada em outro comando.');
    return {id:prior.rows[0].id,ruleCode:prior.rows[0].rule_code,action:prior.rows[0].action,replayed:true,certified:false};
   }
   const assignee=data.assignedActorId??null;
   if(assignee&&assignee!==ctx!.actorId){
    const sameOrg=await q("SELECT 1 FROM enterprise_tenant_memberships mine "+
     "JOIN enterprise_tenant_memberships peer ON peer.tenant_id=mine.tenant_id "+
     "WHERE mine.actor_id=$1 AND mine.status='active' AND peer.actor_id=$2 AND peer.status='active' LIMIT 1",
     [ctx!.actorId,assignee]);
    if(!sameOrg.rows.length)throw new ApiError(403,'FORBIDDEN','Responsável não pertence a uma empresa compartilhada ativa.');
    const personal=await q('SELECT 1 FROM cisne_login_accounts WHERE actor_id=$1 AND enabled=true',[assignee]);
    if(!personal.rows.length)throw new ApiError(409,'PERSONAL_ACCOUNT_REQUIRED','O responsável precisa ter identidade pessoal habilitada.');
   }
   const id=crypto.randomUUID();
   await q('INSERT INTO erp_readiness_actions '+
    '(id,owner_id,command_key,request_hash,rule_code,action,assigned_actor_id,due_date,reason,evidence_reference,actor_id,correlation_id) '+
    'VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)',
    [id,ctx!.actorId,data.key,requestHash,data.ruleCode,data.action,assignee,
     data.dueDate??null,data.reason,data.evidenceReference??null,ctx!.actorId,ctx!.correlationId]);
   return {id,ruleCode:data.ruleCode,action:data.action,replayed:false,certified:false};
  });
  return respond({result,warning:'Registro imutável de tratamento; não equivale a evidência verificada ou GO.'},
   ctx,result.replayed?200:201);
 }catch(e){return failure(e,ctx);}
}
