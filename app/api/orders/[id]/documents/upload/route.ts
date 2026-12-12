import {createHash} from 'node:crypto';
import {z} from 'zod';
import {databasePool} from '../../../../../../db/raw';
import {ApiError,failure,requestContext,respond,type RequestContext} from '../../../../../../lib/api/http';
import {getNextcrmBridgeConfig} from '../../../../../../lib/integrations/nextcrm/config';
import {createPostgresNextcrmLinkDependencies} from '../../../../../../lib/integrations/nextcrm/postgres-mapped-dependencies';
import {authorizeAndPersistOrderDocumentLink} from '../../../../../../lib/integrations/nextcrm/postgres-document-link';
import {
 NEXTCRM_UPLOAD_PATH,signBridgeRequestForPath,verifyBridgeResponseForPath,
} from '../../../../../../lib/integrations/nextcrm/bridge-protocol';

export const dynamic='force-dynamic',runtime='nodejs';
const UUID=z.string().uuid(),MAX_BYTES=8*1024*1024;
const HML_MINIO='https://nextcrm-minio-hml-homologation.up.railway.app';
const HML_BUCKET='cisne-s28-documents';

async function pdfBytes(request:Request):Promise<Buffer>{
 const length=request.headers.get('content-length');
 if(length&&(!/^\d{1,8}$/.test(length)||Number(length)>MAX_BYTES))
  throw new ApiError(413,'PAYLOAD_TOO_LARGE','Arquivo excede o limite de homologação.');
 if(request.headers.get('content-type')?.split(';')[0]?.trim().toLowerCase()!=='application/pdf')
  throw new ApiError(415,'FILE_TYPE_DENIED','Somente PDF autorizado.');
 if(!request.body)throw new ApiError(400,'VALIDATION_FAILED','Arquivo ausente.');
 const reader=request.body.getReader();let n=0;const chunks:Uint8Array[]=[];
 try{
  while(true){
   const step=await reader.read();if(step.done)break;
   n+=step.value.byteLength;
   if(n>MAX_BYTES){await reader.cancel().catch(()=>{});throw new ApiError(413,'PAYLOAD_TOO_LARGE','Arquivo excede o limite.');}
   chunks.push(step.value);
  }
 }finally{reader.releaseLock();}
 const b=Buffer.concat(chunks.map(x=>Buffer.from(x)),n);
 if(b.length<32||b.subarray(0,5).toString('ascii')!=='%PDF-'||
    !b.subarray(Math.max(0,b.length-1024)).includes(Buffer.from('%%EOF')))
  throw new ApiError(415,'FILE_TYPE_DENIED','O conteúdo não é um PDF autorizado.');
 return b;
}
async function signedUploadPhase(config:ReturnType<typeof getNextcrmBridgeConfig>,payload:Record<string,unknown>){
 const body=JSON.stringify(payload);
 const proof=signBridgeRequestForPath(config.secret,body,NEXTCRM_UPLOAD_PATH);
 const response=await fetch(config.baseUrl+NEXTCRM_UPLOAD_PATH,{
  method:'POST',headers:{'Content-Type':'application/json',
   'X-Cisne-Bridge-Timestamp':proof.timestamp,
   'X-Cisne-Bridge-Nonce':proof.nonce,
   'X-Cisne-Bridge-Signature':proof.signature},
  body,redirect:'error',cache:'no-store',signal:AbortSignal.timeout(20000),
 });
 const raw=await response.text();
 if(raw.length>8192||!verifyBridgeResponseForPath(config.secret,raw,response.status,proof,
     response.headers.get('x-cisne-bridge-response-signature')??'',NEXTCRM_UPLOAD_PATH))
  throw new ApiError(503,'NEXTCRM_UPLOAD_UNAVAILABLE','O gateway privado não confirmou a operação.');
 if(!response.ok){
  if(response.status===404)throw new ApiError(404,'NEXTCRM_DOCUMENT_DENIED','Documento ou conta não autorizado.');
  if(response.status===409)throw new ApiError(409,'NEXTCRM_DOCUMENT_CONFLICT','Conteúdo ou vínculo documental incompatível.');
  throw new ApiError(503,'NEXTCRM_UPLOAD_UNAVAILABLE','O upload no NextCRM está indisponível.');
 }
 let data:unknown;try{data=JSON.parse(raw);}catch{throw new ApiError(503,'NEXTCRM_UPLOAD_UNAVAILABLE','Resposta inválida do NextCRM.');}
 if(!data||typeof data!=='object'||(data as Record<string,unknown>).authorized!==true)
  throw new ApiError(503,'NEXTCRM_UPLOAD_UNAVAILABLE','O documento não foi autorizado.');
 return data as Record<string,unknown>;
}
/** Upload from the authenticated ERP owner directly to private NextCRM/MinIO,
 * never exposing the S3 URL, HMAC secret, actor IDs or files to the browser.
 * This new operation is restricted to the S28 HML; other envs fail closed.
 */
export async function POST(request:Request,{params}:{params:Promise<{id:string}>}){
 let ctx:RequestContext|undefined;
 let stage='session';
 try{
  ctx=requestContext(request,true);
  if(process.env.RAILWAY_ENVIRONMENT_NAME!=='homologation'||
     process.env.CISNE_HML_RELEASE_CHANNEL!=='superlote28')
   throw new ApiError(503,'HML_DOCUMENT_NOT_ENABLED','Upload privado ainda não está liberado.');
  const {id:orderId}=await params;
  if(!UUID.safeParse(orderId).success)
   throw new ApiError(400,'VALIDATION_FAILED','OS inválida.');
  const documentId=request.headers.get('x-cisne-document-id')??'';
  if(!UUID.safeParse(documentId).success)
   throw new ApiError(400,'VALIDATION_FAILED','Informe o identificador idempotente UUID do documento.');
  let name:string;
  try{name=decodeURIComponent(request.headers.get('x-cisne-filename')??'');}
  catch{throw new ApiError(400,'VALIDATION_FAILED','Nome de arquivo inválido.');}
  if(!/^[\p{L}\p{N} _().-]{2,120}\.pdf$/iu.test(name)||/[/\\]/.test(name))
   throw new ApiError(400,'VALIDATION_FAILED','Nome de arquivo inválido.');
  stage='pdf_validation';
  const bytes=await pdfBytes(request),sha256=createHash('sha256').update(bytes).digest('hex');
  const config=getNextcrmBridgeConfig();
  const db=databasePool();
  const dependencies=createPostgresNextcrmLinkDependencies(db,ctx.actorId,config);
  stage='order_authorization';
  const owned=await dependencies.findOwnedOrder(orderId,ctx.actorId);
  if(!owned||!owned.clientId)
   throw new ApiError(404,'NOT_FOUND','OS não encontrada.');
  stage='identity_mapping';
  const identity=await dependencies.resolveMappedIdentity(ctx.actorId);
  const account=identity?await dependencies.findAccountMapping(owned.clientId,identity.tenantKey):null;
  if(!identity||!account)
   throw new ApiError(403,'NEXTCRM_MAPPING_REQUIRED','A conta NextCRM exige autorização empresarial.');
  const input={documentId,subjectId:identity.nextcrmSubjectId,
   accountId:account.accountId,erpClientId:owned.clientId,
   tenantKey:identity.tenantKey,sha256,bytes:bytes.length,
   documentName:name,contentType:'application/pdf'};
  stage='bridge_prepare';
  const prepare=await signedUploadPhase(config,{...input,phase:'prepare',requestId:crypto.randomUUID()});
  if(prepare.documentId!==documentId||prepare.sha256!==sha256||
     prepare.version!==1||prepare.expiresIn!==60||typeof prepare.uploadUrl!=='string')
   throw new ApiError(503,'NEXTCRM_UPLOAD_UNAVAILABLE','Permissão de upload divergente.');
  const signed=new URL(prepare.uploadUrl);
  const expectedPath='/'+HML_BUCKET+'/documents/cisne-hml-'+documentId+'.pdf';
  if(signed.origin!==HML_MINIO||signed.protocol!=='https:'||
     signed.pathname!==expectedPath||
     signed.searchParams.get('X-Amz-Algorithm')!=='AWS4-HMAC-SHA256'||
     signed.searchParams.get('X-Amz-Expires')!=='60'||
     !/^[a-f0-9]{64}$/i.test(signed.searchParams.get('X-Amz-Signature')??''))
   throw new ApiError(503,'NEXTCRM_UPLOAD_UNAVAILABLE','Destino MinIO não autorizado.');
  stage='minio_put';
  const result=await fetch(signed.href,{method:'PUT',headers:{'Content-Type':'application/pdf'},
   body:new Uint8Array(bytes),redirect:'error',cache:'no-store',signal:AbortSignal.timeout(20000)});
  if(result.status!==200)
   throw new ApiError(503,'NEXTCRM_UPLOAD_UNAVAILABLE','O MinIO não confirmou o armazenamento.');
  stage='bridge_finalize';
  const final=await signedUploadPhase(config,{...input,phase:'finalize',requestId:crypto.randomUUID()});
  if(final.documentId!==documentId||final.sha256!==sha256||
     final.verified!==true||final.version!==1)
   throw new ApiError(503,'NEXTCRM_UPLOAD_UNAVAILABLE','Integridade documental não confirmada.');
  stage='erp_link';
  const linked=await authorizeAndPersistOrderDocumentLink({
   payload:{serviceOrderId:orderId,nextcrmDocumentId:documentId,
    documentKind:'attachment',version:1,sha256},
   trustedErpActorId:ctx.actorId,idempotencyKey:documentId,
   correlationId:ctx.correlationId,dependencies,db,
  });
  return respond({resource:{type:'orderDocumentLink',id:linked.id},
   documentId,sha256,bytes:bytes.length,created:linked.created,
   storageVerified:true,refreshPolicy:['serviceOrders.detail','serviceOrders.documents']},
   ctx,linked.created?201:200);
 }catch(err){
  // HML-only operational diagnostics: no client/document IDs, bytes, URLs or secrets.
  if(process.env.RAILWAY_ENVIRONMENT_NAME==='homologation')
   console.warn('CISNE_HML_DOCUMENT_UPLOAD_FAILED',JSON.stringify({stage,
    code:err instanceof ApiError?err.code:err instanceof Error?err.name:'UNKNOWN'}));
  if(err instanceof TypeError||err instanceof DOMException)
   return failure(new ApiError(503,'NEXTCRM_UPLOAD_UNAVAILABLE','Serviço documental indisponível.'),ctx);
  return failure(err,ctx);
 }
}
