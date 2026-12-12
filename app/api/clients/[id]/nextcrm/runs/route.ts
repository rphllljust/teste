import {z} from 'zod';
import {databasePool} from '../../../../../../db/raw';
import {ApiError,failure,requestContext,respond,type RequestContext} from '../../../../../../lib/api/http';
import {getNextcrmBridgeConfig} from '../../../../../../lib/integrations/nextcrm/config';
import {NEXTCRM_RUN_EVIDENCE_PATH,signBridgeRequestForPath,
 verifyBridgeResponseForPath} from '../../../../../../lib/integrations/nextcrm/bridge-protocol';
export const dynamic='force-dynamic',runtime='nodejs';
const uuid=z.string().uuid(),ulid=z.string().regex(/^[0-9A-HJKMNP-TV-Z]{26}$/);
// Reject oversized bridge replies while streaming, before allocating the entire body.
async function readBoundedEvidence(response:Response):Promise<string>{
 if(!response.body)throw new ApiError(503,'INNGEST_UNAVAILABLE','Resposta de evidência ausente.');
 const reader=response.body.getReader(),chunks:Uint8Array[]=[];
 let total=0;
 try{
  while(true){
   const item=await reader.read();
   if(item.done)break;
   total+=item.value.byteLength;
   if(total>4096){
    await reader.cancel().catch(()=>{});
    throw new ApiError(503,'INNGEST_UNAVAILABLE','Resposta de evidência excedeu o limite.');
   }
   chunks.push(item.value);
  }
 }catch(error){
  if(error instanceof ApiError)throw error;
  throw new ApiError(503,'INNGEST_UNAVAILABLE','Resposta de evidência indisponível.');
 }finally{reader.releaseLock();}
 const bytes=new Uint8Array(total);
 let position=0;
 for(const part of chunks){bytes.set(part,position);position+=part.byteLength;}
 try{return new TextDecoder('utf-8',{fatal:true}).decode(bytes);}
 catch{throw new ApiError(503,'INNGEST_UNAVAILABLE','Codificação de evidência inválida.');}
}
export async function GET(req:Request,{params}:{params:Promise<{id:string}>}){
 let ctx:RequestContext|undefined;
 try{
  ctx=requestContext(req);
  if(process.env.RAILWAY_ENVIRONMENT_NAME!=='homologation'||
    process.env.CISNE_HML_RELEASE_CHANNEL!=='superlote28')
   throw new ApiError(404,'NOT_FOUND','Evidência não disponível.');
  const {id}=await params,url=new URL(req.url);
  if(!uuid.safeParse(id).success)
   throw new ApiError(404,'NOT_FOUND','Execução não autorizada.');
  const owned=await databasePool().query<{id:string}>(
   "SELECT id FROM clients WHERE id=$1 AND owner_id=$2 AND status='active' LIMIT 1",
   [id,ctx.actorId]);
  if(!owned.rows[0])throw new ApiError(404,'NOT_FOUND','Execução não autorizada.');
  const eventId=url.searchParams.get('erpEventId'),runId=url.searchParams.get('runId');
  if(!uuid.safeParse(eventId).success||

   !ulid.safeParse(runId).success||url.searchParams.size!==2)
   throw new ApiError(400,'VALIDATION_FAILED','Identificadores inválidos.');
  const config=getNextcrmBridgeConfig();
  if(config.baseUrl!=='http://nextcrm-gateway-hml.railway.internal:8080')
   throw new ApiError(503,'INNGEST_UNAVAILABLE','Canal privado não autorizado.');
  const query=[
   'SELECT i.nextcrm_subject_id AS subject_id,m.nextcrm_account_id AS account_id,o.id AS event_id',
   'FROM nextcrm_erp_sync_outbox o',
   'JOIN clients c ON c.id=o.erp_client_id AND c.owner_id=o.erp_owner_id',
   'JOIN nextcrm_erp_identity_mappings i ON i.erp_actor_id=c.owner_id',
   'AND i.instance_key=$4 AND i.active=true AND i.verified_at IS NOT NULL',
   'JOIN nextcrm_erp_client_account_mappings m ON m.erp_client_id=c.id',
   'AND m.erp_owner_id=c.owner_id AND m.instance_key=$4',
   'AND m.active=true AND m.verified_at IS NOT NULL',
   'WHERE o.id=$1 AND o.erp_client_id=$2 AND o.erp_owner_id=$3',
   "AND o.status='completed' AND c.status='active' LIMIT 1",
  ].join(' ');
  const ownership=await databasePool().query<{subject_id:string;account_id:string;event_id:string}>(
   query,[eventId,id,ctx.actorId,config.instanceKey]);
  const owner=ownership.rows[0];
  if(!owner)throw new ApiError(404,'NOT_FOUND','Execução não autorizada.');
  const payload=JSON.stringify({subjectId:owner.subject_id,erpClientId:id,
   accountId:owner.account_id,tenantKey:config.instanceKey,erpEventId:eventId,
   runId,requestId:crypto.randomUUID()});
  const proof=signBridgeRequestForPath(config.secret,payload,NEXTCRM_RUN_EVIDENCE_PATH);
  let response:Response;
  try{
   response=await fetch(config.baseUrl+NEXTCRM_RUN_EVIDENCE_PATH,{
    method:'POST',redirect:'error',cache:'no-store',signal:AbortSignal.timeout(12000),
    headers:{'Content-Type':'application/json',
     'X-Cisne-Bridge-Timestamp':proof.timestamp,
     'X-Cisne-Bridge-Nonce':proof.nonce,
     'X-Cisne-Bridge-Signature':proof.signature},body:payload});
  }catch{throw new ApiError(503,'INNGEST_UNAVAILABLE','Serviço de evidência indisponível.');}
  const raw=await readBoundedEvidence(response);
  if(!verifyBridgeResponseForPath(config.secret,raw,
   response.status,proof,response.headers.get('x-cisne-bridge-response-signature')??'',
   NEXTCRM_RUN_EVIDENCE_PATH))
   throw new ApiError(503,'INNGEST_UNAVAILABLE','Assinatura de evidência inválida.');
  if(response.status===404)throw new ApiError(404,'NOT_FOUND','Execução não autorizada.');
  if(response.status!==200){
   let stage='UNAVAILABLE';
   try{const detail=JSON.parse(raw) as Record<string,unknown>;
    if(typeof detail.stage==='string'&&/^[a-z-]{3,40}$/.test(detail.stage))
     stage=detail.stage.toUpperCase().replaceAll('-','_');
   }catch{}
   throw new ApiError(503,'INNGEST_HML_'+stage,'Conclusão empresarial ainda não comprovada.');
  }
  let proofBody:Record<string,unknown>;
  try{
   const parsed:unknown=JSON.parse(raw);
   if(!parsed||typeof parsed!=='object'||Array.isArray(parsed))
    throw Error('Invalid evidence shape');
   proofBody=parsed as Record<string,unknown>;
  }catch{throw new ApiError(503,'INNGEST_UNAVAILABLE','Formato de evidência inválido.');}
  if(proofBody.authorized!==true||proofBody.eventVerified!==true||
   proofBody.erpEventId!==eventId||proofBody.erpClientId!==id||
   proofBody.accountId!==owner.account_id||proofBody.tenantKey!==config.instanceKey||
   proofBody.runId!==runId)
   throw new ApiError(503,'INNGEST_UNAVAILABLE','Correlação de execução inválida.');
  return respond({result:{erpEventId:eventId,runId,
   engineEventId:proofBody.eventId,functionId:proofBody.functionId,
   status:proofBody.status,endedAt:proofBody.endedAt,
   terminalSuccess:proofBody.terminalSuccess===true,eventVerified:true,
   source:'inngest-homologation-engine'}},ctx);
 }catch(e){return failure(e,ctx);}
}
