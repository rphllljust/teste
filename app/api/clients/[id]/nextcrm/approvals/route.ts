import {z} from 'zod';
import {database, databasePool} from '../../../../../../db/raw';
import {ApiError,failure,fingerprint,jsonBody,requestContext,respond,type RequestContext} from '../../../../../../lib/api/http';
import {getNextcrmBridgeConfig,getNextcrmInstanceKey} from '../../../../../../lib/integrations/nextcrm/config';
import {createNextcrmHttpAccountVerifier,NextcrmAccountLookupUnavailable} from '../../../../../../lib/integrations/nextcrm/nextcrm-http-account-verifier';

export const dynamic='force-dynamic';
const uuid=z.string().uuid();
const schema=z.discriminatedUnion('action',[
 z.object({action:z.literal('revoke'),key:uuid,expectedVerifiedAt:z.string().datetime({offset:true}),
  reason:z.string().trim().min(12).max(240)}).strict(),
 z.object({action:z.literal('approve'),key:uuid,revocationKey:uuid,
  expectedVerifiedAt:z.string().datetime({offset:true}),
  approvalReference:z.string().trim().min(12).max(160)}).strict(),
]);
type Mapping={erp_owner_id:string;nextcrm_account_id:string;instance_key:string;verified_at:string|Date;
 active:boolean;nextcrm_subject_id:string;client_status:string};
const iso=(v:string|Date)=>new Date(v).toISOString();
const mappingSql=[
 'SELECT m.erp_owner_id,m.nextcrm_account_id,m.instance_key,m.verified_at,m.active,',
 'i.nextcrm_subject_id,c.status AS client_status',
 'FROM nextcrm_erp_client_account_mappings m',
 'JOIN clients c ON c.id=m.erp_client_id AND c.owner_id=m.erp_owner_id',
 'JOIN nextcrm_erp_identity_mappings i ON i.erp_actor_id=m.erp_owner_id',
 'AND i.instance_key=m.instance_key AND i.active=true AND i.verified_at IS NOT NULL',
 'WHERE m.erp_client_id=$1 AND m.instance_key=$2',
].join(' ');
const secondOwnerSql=[
 'SELECT 1 FROM cisne_erp_owner_declarations d',
 'JOIN enterprise_tenant_memberships owner_member',
 'ON owner_member.actor_id=d.identity_actor_id AND owner_member.role=\'owner\' AND owner_member.status=\'active\'',
 'JOIN enterprise_tenants t ON t.id=owner_member.tenant_id AND t.status=\'active\'',
 'JOIN enterprise_tenant_memberships approver',
 'ON approver.tenant_id=t.id AND approver.actor_id=$2 AND approver.role=\'owner\' AND approver.status=\'active\'',
 'JOIN cisne_erp_owner_declarations approved',
 'ON approved.identity_actor_id=$2 AND approved.identity_state=\'verified\'',
 'WHERE d.identity_actor_id=$1 AND d.identity_state=\'verified\' AND d.identity_actor_id<>$2 LIMIT 1'
].join(' ');
const originalOwnerSql=[
 'SELECT 1 FROM cisne_erp_owner_declarations d',
 'JOIN enterprise_tenant_memberships m ON m.actor_id=d.identity_actor_id',
 'AND m.role=\'owner\' AND m.status=\'active\'',
 'JOIN enterprise_tenants t ON t.id=m.tenant_id AND t.status=\'active\'',
 'WHERE d.identity_actor_id=$1 AND d.identity_state=\'verified\' LIMIT 1'
].join(' ');
const currentRequest=async(q:(sql:string,params?:unknown[])=>Promise<{rows:Record<string,unknown>[];rowCount:number|null}>,key:string)=>{
 const a=await q('SELECT actor_id,entity_id,entity_type,command,request_hash,result FROM business_commands WHERE id=$1 FOR UPDATE',[key]);
 return a.rows[0]??null;
};
export async function POST(req:Request,{params}:{params:Promise<{id:string}>}){
 let ctx:RequestContext|undefined;
 try{
  ctx=requestContext(req,true);
  // No production activation before independent corporate governance review.
  if(process.env.RAILWAY_ENVIRONMENT_NAME!=='homologation'||
     process.env.CISNE_HML_RELEASE_CHANNEL!=='superlote28')
    throw new ApiError(404,'NOT_FOUND','Comando não disponível.');
  const {id}=await params;
  if(!uuid.safeParse(id).success)throw new ApiError(400,'VALIDATION_FAILED','Cliente inválido.');
  const parsed=schema.safeParse(await jsonBody(req));
  if(!parsed.success)throw new ApiError(400,'VALIDATION_FAILED','Comando empresarial inválido.');
  const p=parsed.data,instance=getNextcrmInstanceKey();
  if(!instance)throw new ApiError(503,'NEXTCRM_NOT_CONFIGURED','Integração indisponível.');
  const hash=await fingerprint({actorId:ctx.actorId,clientId:id,payload:p});
  // Replaying a committed command must not require the link to be in its
  // old state or repeat an external HMAC lookup. Conflicting keys fail closed.
  const prior=await databasePool().query(
   'SELECT actor_id,entity_id,entity_type,command,request_hash,result FROM business_commands WHERE id=$1',
   [p.key]);
  if(prior.rows[0]){
   const old=prior.rows[0];
   if(old.actor_id!==ctx.actorId||old.entity_id!==id||
      old.entity_type!=='nextcrmAccountApproval'||old.command!==p.action||
      old.request_hash!==hash||!old.result)
    throw new ApiError(409,'IDEMPOTENCY_CONFLICT','Chave já utilizada.');
   return respond({...JSON.parse(String(old.result)),replayed:true},ctx);
  }
  // Outside the transaction: HMAC attestation is read-only and cannot
  // extend the lifetime of a PostgreSQL row lock.
  let verifiedRemote:{accountId:string;subjectId:string}|null=null;
  if(p.action==='approve'){
   const pool=databasePool();
   const map=await pool.query<Mapping>(mappingSql+' LIMIT 1',[id,instance]);
   const m=map.rows[0];
   if(!m||m.active||m.client_status!=='active'||iso(m.verified_at)!==p.expectedVerifiedAt)
    throw new ApiError(409,'NEXTCRM_REAPPROVAL_NOT_ELIGIBLE','A revogação não está válida.');
   if(!(await pool.query(secondOwnerSql,[m.erp_owner_id,ctx.actorId])).rowCount)
    throw new ApiError(403,'NEXTCRM_SECOND_OWNER_REQUIRED','Exige um segundo proprietário verificado da mesma empresa.');
   const revoke=await pool.query('SELECT actor_id,entity_id,entity_type,command,result FROM business_commands WHERE id=$1',
    [p.revocationKey]);
   const old=revoke.rows[0];
   let outcome:Record<string,unknown>|null=null;
   try{outcome=JSON.parse(String(old?.result)) as Record<string,unknown>;}catch{/* fail closed */}
   if(!old||old.actor_id!==m.erp_owner_id||old.entity_id!==id||
      old.entity_type!=='nextcrmAccountApproval'||old.command!=='revoke'||
      outcome?.state!=='revoked'||outcome?.accountId!==m.nextcrm_account_id||
      outcome?.verifiedAt!==iso(m.verified_at))
    throw new ApiError(409,'NEXTCRM_REVOCATION_PROOF_REQUIRED','Revogação empresarial não comprovada.');
   const proof=await createNextcrmHttpAccountVerifier(getNextcrmBridgeConfig())
    .lookupAccountForClient(m.nextcrm_subject_id,id,instance);
   if(!proof||proof.accountId!==m.nextcrm_account_id||proof.tenantKey!==instance||
      (proof.accountCount!==undefined&&proof.accountCount!==1))
    throw new ApiError(409,'NEXTCRM_ACCOUNT_ATTESTATION_FAILED','Conta remota não corresponde ao vínculo.');
   verifiedRemote={accountId:m.nextcrm_account_id,subjectId:m.nextcrm_subject_id};
  }
  const receipt=await database().transaction(async query=>{
   await query('SELECT pg_advisory_xact_lock(hashtext($1))',['nextcrm-approval:'+id]);
   const existing=await currentRequest(query,p.key);
   if(existing){
    if(existing.actor_id!==ctx!.actorId||existing.entity_id!==id||
      existing.entity_type!=='nextcrmAccountApproval'||existing.command!==p.action||
      existing.request_hash!==hash)
     throw new ApiError(409,'IDEMPOTENCY_CONFLICT','Chave já utilizada.');
    return {...JSON.parse(String(existing.result)),replayed:true};
   }
   const locked=await query(mappingSql+' FOR UPDATE OF m,c,i',[id,instance]);
   const m=locked.rows[0] as Mapping|undefined;
   if(!m||m.client_status!=='active'||iso(m.verified_at)!==p.expectedVerifiedAt)
    throw new ApiError(409,'NEXTCRM_APPROVAL_VERSION_CONFLICT','Vínculo alterado; recarregue.');
   let output:Record<string,unknown>;
   if(p.action==='revoke'){
    if(m.erp_owner_id!==ctx!.actorId)throw new ApiError(404,'NOT_FOUND','Cliente não encontrado.');
    if(!m.active)throw new ApiError(409,'NEXTCRM_ALREADY_REVOKED','Vínculo já revogado.');
    if(!(await query(originalOwnerSql,[ctx!.actorId])).rowCount)
     throw new ApiError(403,'NEXTCRM_OWNER_NOT_VERIFIED','Proprietário não verificado.');
    const changed=await query('UPDATE nextcrm_erp_client_account_mappings SET active=false WHERE erp_client_id=$1 AND erp_owner_id=$2 AND active=true',
     [id,ctx!.actorId]);
    if(changed.rowCount!==1)throw new ApiError(409,'NEXTCRM_REVOKE_CONFLICT','Revogação concorrente.');
    output={ok:true,clientId:id,accountId:m.nextcrm_account_id,
      verifiedAt:iso(m.verified_at),state:'revoked',revocationKey:p.key,reason:p.reason};
   }else{
    if(m.active||!verifiedRemote||
      verifiedRemote.accountId!==m.nextcrm_account_id||
      verifiedRemote.subjectId!==m.nextcrm_subject_id)
     throw new ApiError(409,'NEXTCRM_REAPPROVAL_CONFLICT','Vínculo ou prova externa alterados.');
    if(!(await query(secondOwnerSql,[m.erp_owner_id,ctx!.actorId])).rowCount)
     throw new ApiError(403,'NEXTCRM_SECOND_OWNER_REQUIRED','Exige aprovação independente.');
    const revoked=await query('SELECT actor_id,entity_id,entity_type,command,result FROM business_commands WHERE id=$1 FOR SHARE',[p.revocationKey]);
    let old:Record<string,unknown>|null=null;
    try{old=JSON.parse(String(revoked.rows[0]?.result)) as Record<string,unknown>;}catch{/* fail closed */}
    if(revoked.rows[0]?.actor_id!==m.erp_owner_id||
       revoked.rows[0]?.entity_id!==id||revoked.rows[0]?.command!=='revoke'||
       revoked.rows[0]?.entity_type!=='nextcrmAccountApproval'||
       old?.state!=='revoked'||old?.accountId!==m.nextcrm_account_id||
       old?.verifiedAt!==iso(m.verified_at))
     throw new ApiError(409,'NEXTCRM_REVOCATION_PROOF_REQUIRED','Revogação inexistente.');
    const activated=await query([
     'UPDATE nextcrm_erp_client_account_mappings SET active=true,',
     'verified_at=clock_timestamp(),verified_source=\'erp-hml-dual-owner-approved\',verified_by=$3',
     'WHERE erp_client_id=$1 AND erp_owner_id=$2 AND active=false RETURNING verified_at'
    ].join(' '),[id,m.erp_owner_id,ctx!.actorId]);
    if(activated.rowCount!==1)throw new ApiError(409,'NEXTCRM_REAPPROVAL_CONFLICT','Aprovação concorrente.');
    const outbox=await query([
     'SELECT id FROM nextcrm_erp_sync_outbox WHERE erp_client_id=$1 AND erp_owner_id=$2',
     'AND event_kind=\'account.approved\' ORDER BY occurred_at DESC,id DESC LIMIT 1'
    ].join(' '),[id,m.erp_owner_id]);
    if(!outbox.rows[0]?.id)throw new ApiError(503,'NEXTCRM_APPROVAL_OUTBOX_MISSING','Evento transacional ausente.');
    output={ok:true,clientId:id,accountId:m.nextcrm_account_id,state:'approved',
      approvedBy:ctx!.actorId,revocationKey:p.revocationKey,
      outboxEventId:outbox.rows[0].id,verifiedAt:iso(activated.rows[0].verified_at),approvalReference:p.approvalReference};
   }
   await query([
    'INSERT INTO business_commands(id,actor_id,entity_type,entity_id,command,request_hash,',
    'result,correlation_id,created_at)',
    'VALUES($1,$2,\'nextcrmAccountApproval\',$3,$4,$5,$6,$7,$8)'
   ].join(' '),[p.key,ctx!.actorId,id,p.action,hash,JSON.stringify(output),ctx!.correlationId,new Date().toISOString()]);
   return {...output,replayed:false};
  });
  return respond(receipt,ctx);
 }catch(e){
  if(e instanceof NextcrmAccountLookupUnavailable)
   return failure(new ApiError(503,'NEXTCRM_UNAVAILABLE','A comprovação remota falhou.'),ctx);
  return failure(e,ctx);
 }
}
