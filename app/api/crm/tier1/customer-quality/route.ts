import {z} from 'zod';
import {database} from '../../../../../db/raw';
import {ApiError,failure,fingerprint,jsonBody,requestContext,respond,type RequestContext} from '../../../../../lib/api/http';

export const dynamic='force-dynamic';
const uuid=z.string().uuid();
const cmd=z.object({action:z.literal('reviewCandidate'),key:uuid,id:uuid,clientAId:z.string().min(1).max(200),clientBId:z.string().min(1).max(200),
 decision:z.enum(['same_entity','different_entities','needs_research']),reason:z.string().trim().min(8).max(1000)}).strict();
const candidates=String.raw`SELECT a.id AS "clientAId",b.id AS "clientBId",a.legal_name AS "nameA",b.legal_name AS "nameB",
 CASE WHEN length(regexp_replace(coalesce(a.document,''),'[^0-9]','','g'))>=11 AND regexp_replace(a.document,'[^0-9]','','g')=regexp_replace(b.document,'[^0-9]','','g') THEN 'document'
  WHEN a.email IS NOT NULL AND b.email IS NOT NULL AND lower(trim(a.email))=lower(trim(b.email)) THEN 'email'
  ELSE 'legal_name' END AS "matchBasis",
 (SELECT r.decision FROM crm_customer_quality_reviews r WHERE r.owner_id=a.owner_id AND r.client_a_id=a.id AND r.client_b_id=b.id ORDER BY r.recorded_at DESC,r.id DESC LIMIT 1) AS "latestReview"
 FROM clients a JOIN clients b ON a.owner_id=b.owner_id AND a.id<b.id
 WHERE a.owner_id=? AND (
  (length(regexp_replace(coalesce(a.document,''),'[^0-9]','','g'))>=11 AND regexp_replace(a.document,'[^0-9]','','g')=regexp_replace(b.document,'[^0-9]','','g'))
  OR (a.email IS NOT NULL AND b.email IS NOT NULL AND length(trim(a.email))>4 AND lower(trim(a.email))=lower(trim(b.email)))
  OR (length(trim(a.legal_name))>=6 AND lower(trim(a.legal_name))=lower(trim(b.legal_name)))
 ) ORDER BY "matchBasis","nameA" LIMIT 100`;
export async function GET(request:Request){
 let ctx:RequestContext|undefined;
 try{
  ctx=requestContext(request);
  const [pairs,incomplete,unusual]=await Promise.all([
   database().prepare(candidates).bind(ctx.actorId).all(),
   database().prepare("SELECT id,legal_name AS \"legalName\",status FROM clients WHERE owner_id=? AND (document IS NULL OR trim(document)='') ORDER BY created_at DESC LIMIT 50").bind(ctx.actorId).all(),
   database().prepare("SELECT id,title,valid_until AS \"validUntil\" FROM proposals WHERE owner_id=? AND valid_until>='2090-01-01' ORDER BY valid_until DESC LIMIT 50").bind(ctx.actorId).all(),
  ]);
  return respond({candidates:pairs.results,missingClientDocuments:incomplete.results,unusualProposalValidity:unusual.results,
   treatment:'manual_review_only_no_automatic_merge',syntheticClassification:'not_inferred'},ctx);
 }catch(e){return failure(e,ctx);}
}
export async function POST(request:Request){
 let ctx:RequestContext|undefined;
 try{
  ctx=requestContext(request,true);
  const parsed=cmd.safeParse(await jsonBody(request));
  if(!parsed.success)throw new ApiError(400,'VALIDATION_FAILED','Revisão de qualidade inválida.');
  const c=parsed.data;
  if(c.clientAId>=c.clientBId)throw new ApiError(400,'ORDER_REQUIRED','Informe os clientes em ordem estável e distintos.');
  if(c.decision==='same_entity'&&process.env.RAILWAY_ENVIRONMENT_NAME==='staging'&&process.env.CISNE_STAGING_AUTH_MODE!=='individual')
   throw new ApiError(409,'INDIVIDUAL_AUTH_REQUIRED','Declaração de duplicidade exige usuário individual.');
  const hash=await fingerprint({actorId:ctx.actorId,command:c});
  const result=await database().transaction(async q=>{
   const receipt=await q('INSERT INTO crm_tier1_command_receipts(id,owner_id,request_hash,action) VALUES($1,$2,$3,$4) ON CONFLICT(id) DO NOTHING RETURNING id',[c.key,ctx!.actorId,hash,c.action]);
   if(!receipt.rowCount){
    const prior=await q('SELECT owner_id,request_hash,result FROM crm_tier1_command_receipts WHERE id=$1',[c.key]);
    if(!prior.rowCount||prior.rows[0].owner_id!==ctx!.actorId||prior.rows[0].request_hash!==hash||!prior.rows[0].result)throw new ApiError(409,'IDEMPOTENCY_CONFLICT','Chave já utilizada.');
    return prior.rows[0].result;
   }
   const clients=await q('SELECT id,document FROM clients WHERE owner_id=$1 AND id=ANY($2::text[]) ORDER BY id FOR SHARE',[ctx!.actorId,[c.clientAId,c.clientBId]]);
   if(clients.rows.length!==2)throw new ApiError(404,'NOT_FOUND','Clientes não pertencem à mesma carteira autorizada.');
   await q('INSERT INTO crm_customer_quality_reviews(id,owner_id,client_a_id,client_b_id,decision,reason,reviewer_actor_id,observed_document_a,observed_document_b) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)',
     [c.id,ctx!.actorId,c.clientAId,c.clientBId,c.decision,c.reason,ctx!.actorId,clients.rows[0].document,clients.rows[1].document]);
   const result={id:c.id,decision:c.decision,appliedToCustomerMaster:false,requiresControlledMerge:c.decision==='same_entity'};
   await q('UPDATE crm_tier1_command_receipts SET result=$1 WHERE owner_id=$2 AND id=$3',[JSON.stringify(result),ctx!.actorId,c.key]);
   return result;
  });
  return respond({result},ctx,201);
 }catch(e){return failure(e,ctx);}
}
