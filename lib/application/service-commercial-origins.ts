import {ApiError,fingerprint} from '../api/http';
import {memberRole,isVerifiedOwner,type Query} from './service-needs';
type Ctx={tenantId:string;needId:string;actorId:string;correlationId:string};
type Kind='proposal'|'contract'|'customer_po';
const readSource=async(q:Query,type:Kind,id:string,ownerId:string)=>{
 const names={
  proposal:`SELECT p.id,p.client_id AS "clientId",p.proposal_id AS "proposalId",
   NULL::text AS "purchaseOrderId",p.status,p.title AS reference
   FROM (SELECT id,client_id,id AS proposal_id,title,status,owner_id,evidence_reference
    FROM proposals) p WHERE p.id=$1 AND p.owner_id=$2 AND p.status='accepted'
    AND p.evidence_reference IS NOT NULL`,
  contract:`SELECT c.id,c.client_id AS "clientId",c.proposal_id AS "proposalId",
   c.purchase_order_id AS "purchaseOrderId",c.status,c.reference FROM contracts c
   WHERE c.id=$1 AND c.owner_id=$2 AND c.status='active'`,
  customer_po:`SELECT p.id,p.client_id AS "clientId",p.proposal_id AS "proposalId",
   p.id AS "purchaseOrderId",p.status,p.reference FROM purchase_orders p
   WHERE p.id=$1 AND p.owner_id=$2 AND p.status='registered'`,
 };
 const found=await q(names[type],[id,ownerId]);if(!found.rows.length)
  throw new ApiError(409,'COMMERCIAL_SOURCE_NOT_APPROVED',
    'Documento empresarial não existe, não pertence ao titular ou não possui aceite vigente.');
 return found.rows[0];
};
async function scope(q:Query,c:Ctx,lock=false){
 await memberRole(q,c.tenantId,c.actorId);
 if(!await isVerifiedOwner(q,c.tenantId,c.actorId))
  throw new ApiError(403,'FORBIDDEN','Somente controladores verificados acessam origens comerciais.');
 const found=await q(`SELECT n.client_name AS "clientName",n.status,n.order_id AS "orderId",
  o.owner_id AS "ownerId" FROM svc_needs n
  LEFT JOIN service_orders o ON o.id=n.order_id
  WHERE n.tenant_id=$1 AND n.id=$2`+(lock?' FOR UPDATE OF n':''),
  [c.tenantId,c.needId]);
 if(!found.rows.length)throw new ApiError(404,'NOT_FOUND','Necessidade não encontrada.');
 return found.rows[0];
}
async function projection(q:Query,c:Ctx,base:{ownerId?:string;orderId?:string;clientName?:string}){
 const r=await q(`SELECT l.id,l.source_type AS "sourceType",l.source_id AS "sourceId",
  l.client_id AS "clientId",l.order_owner_id AS "ownerId",
  l.created_at AS "linkedAt",l.linked_by_actor_id AS "linkedBy"
  FROM svc_commercial_source_links l WHERE l.tenant_id=$1 AND l.need_id=$2
  ORDER BY l.created_at,l.id`,[c.tenantId,c.needId]);
 const proofs=[];
 for(const row of r.rows){
  let verified=false,reference='';
  try{const source=await readSource(q,row.sourceType as Kind,row.sourceId,row.ownerId);
   verified=source.clientId===row.clientId&&base.ownerId===row.ownerId;
   reference=String(source.reference);
  }catch{/* genuine stale or revoked commercial authorization remains visible but not verified */}
  proofs.push({...row,verified,reference});
 }
 return {orderId:base.orderId??null,ownerCanLink:base.ownerId===c.actorId,
  sources:proofs,clientName:base.clientName??'',
  status:proofs.length>0&&proofs.every(x=>x.verified)?'CANONICAL_SOURCES_LINKED':'SOURCE_EVIDENCE_PENDING',
  source:'postgres_owner_scoped_native_commercial_origins',
  caution:'Vínculos verificam registros comerciais nativos e titularidade; não substituem assinatura, anuência jurídica ou transmissão fiscal.'};
}
export async function commercialOriginDossier(q:Query,c:Ctx){
 const base=await scope(q,c);return projection(q,c,base);
}
export async function linkCommercialOrigin(q:Query,c:Ctx,input:{
 commandKey:string;sourceType:Kind;sourceId:string;
}){
 const base=await scope(q,c,true);
 if(base.ownerId!==c.actorId)throw new ApiError(403,'FORBIDDEN','A origem precisa ser vinculada pelo titular da OS.');
 const hash=await fingerprint({scope:'service.canonical-origin',tenantId:c.tenantId,needId:c.needId,actorId:c.actorId,body:input});
 const replay=await q(`SELECT need_id,source_type,source_id,request_hash,linked_by_actor_id
  FROM svc_commercial_source_links WHERE tenant_id=$1 AND command_key=$2`,
 [c.tenantId,input.commandKey]);
 if(replay.rows.length){
  const p=replay.rows[0];
  if(p.need_id!==c.needId||p.source_type!==input.sourceType||p.source_id!==input.sourceId||
    p.request_hash!==hash||p.linked_by_actor_id!==c.actorId)
    throw new ApiError(409,'IDEMPOTENCY_CONFLICT','Chave já utilizada em outro vínculo.');
  return {...await projection(q,c,base),replayed:true};
 }
 if(!['converted','released'].includes(String(base.status)))
  throw new ApiError(409,'INVALID_STATE','Vincule origens antes do início da execução.');
 const source=await readSource(q,input.sourceType,input.sourceId,c.actorId);
 const customer=await q("SELECT legal_name FROM clients WHERE id=$1 AND owner_id=$2 AND status='active'",
 [source.clientId,c.actorId]);
 if(!customer.rows.length)throw new ApiError(409,'CLIENT_INACTIVE','Cliente de origem não está ativo.');
 if(String(customer.rows[0].legal_name).trim().toLocaleLowerCase('pt-BR')!==
    String(base.clientName).trim().toLocaleLowerCase('pt-BR'))
  throw new ApiError(409,'CLIENT_MISMATCH','O cliente jurídico do documento diverge da necessidade; corrija a origem.');
 const previous=await q(`SELECT source_type,source_id,client_id
   FROM svc_commercial_source_links WHERE tenant_id=$1 AND need_id=$2`,[c.tenantId,c.needId]);
 if(previous.rows.some(x=>x.client_id!==source.clientId))
  throw new ApiError(409,'CLIENT_MISMATCH','O vínculo pertence a outro cliente.');
 if(previous.rows.some(x=>x.source_type===input.sourceType))
  throw new ApiError(409,'SOURCE_ALREADY_BOUND','Já existe origem deste tipo; o histórico é imutável.');
 const proposal=previous.rows.find(x=>x.source_type==='proposal');
 if(proposal&&source.proposalId&&proposal.source_id!==source.proposalId)
  throw new ApiError(409,'ORIGIN_CHAIN_MISMATCH','Contrato ou PO pertence a outra proposta.');
 if(input.sourceType==='proposal'){
  for(const row of previous.rows.filter(x=>x.source_type!=='proposal')){
   const linked=await readSource(q,row.source_type as Kind,row.source_id,c.actorId);
   if(linked.proposalId!==input.sourceId)
    throw new ApiError(409,'ORIGIN_CHAIN_MISMATCH','A proposta não corresponde à cadeia comercial vinculada.');
  }
 }
 if(input.sourceType==='contract'){
  const purchase=previous.rows.find(x=>x.source_type==='customer_po');
  if(purchase&&source.purchaseOrderId&&purchase.source_id!==source.purchaseOrderId)
   throw new ApiError(409,'ORIGIN_CHAIN_MISMATCH','Contrato aponta para outro pedido do cliente.');
 }
 await q(`INSERT INTO svc_commercial_source_links
  (id,tenant_id,need_id,order_owner_id,client_id,source_type,source_id,
   linked_by_actor_id,command_key,request_hash,correlation_id)
  VALUES(gen_random_uuid(),$1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
 [c.tenantId,c.needId,c.actorId,source.clientId,input.sourceType,input.sourceId,
  c.actorId,input.commandKey,hash,c.correlationId]);
 return {...await projection(q,c,base),replayed:false};
}
