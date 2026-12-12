import {createCipheriv,createDecipheriv,createHash,randomBytes,randomUUID} from 'node:crypto';
import {z} from 'zod';
import {database,databasePool} from '../../../../../../../db/raw';
import {ApiError,failure,requestContext,respond,type RequestContext} from '../../../../../../../lib/api/http';
import {getNextcrmBridgeConfig} from '../../../../../../../lib/integrations/nextcrm/config';
import {createPostgresNextcrmLinkDependencies} from '../../../../../../../lib/integrations/nextcrm/postgres-mapped-dependencies';
import {requestNextcrmFileTicket} from '../../../../../../../lib/integrations/nextcrm/nextcrm-private-file-ticket';

export const dynamic='force-dynamic',runtime='nodejs';
const UUID=z.string().uuid(),TOKEN=z.string().min(60).max(8192).regex(/^[A-Za-z0-9_.-]+$/);
const input=z.discriminatedUnion('phase',[
 z.object({phase:z.literal('issue')}).strict(),
 z.object({phase:z.literal('expire'),capsule:TOKEN}).strict(),
]);
const HML_ORIGIN='https://nextcrm-minio-hml-homologation.up.railway.app';
const HML_BUCKET='cisne-s28-documents';
const maxBytes=8*1024*1024;
type Params={params:Promise<{id:string;linkId:string}>};
type Link={nextcrm_document_id:string;nextcrm_account_id:string;
 document_version:number;sha256:string|null};
type Capsule={url:string;createdAt:number;documentId:string;sha256:string;accountId:string};

function seal(data:Capsule,secret:string,aad:string){
 const key=createHash('sha256').update('CISNE_HML_TICKET_AUDIT_V1\0'+secret).digest();
 const iv=randomBytes(12),cipher=createCipheriv('aes-256-gcm',key,iv);
 cipher.setAAD(Buffer.from(aad));
 const encrypted=Buffer.concat([cipher.update(JSON.stringify(data)),cipher.final()]);
 return [iv.toString('base64url'),cipher.getAuthTag().toString('base64url'),
  encrypted.toString('base64url')].join('.');
}
function unseal(value:string,secret:string,aad:string):Capsule{
 const parts=value.split('.');
 if(parts.length!==3)throw new ApiError(400,'TICKET_PROOF_INVALID','Comprovante inválido.');
 try{
  const [iv,tag,body]=parts.map(x=>Buffer.from(x,'base64url'));
  if(iv.length!==12||tag.length!==16||!body.length||body.length>4096)
   throw Error('capsule size');
  const key=createHash('sha256').update('CISNE_HML_TICKET_AUDIT_V1\0'+secret).digest();
  const decipher=createDecipheriv('aes-256-gcm',key,iv);
  decipher.setAAD(Buffer.from(aad));decipher.setAuthTag(tag);
  const parsed=JSON.parse(Buffer.concat([decipher.update(body),decipher.final()]).toString());
  if(!parsed||typeof parsed.url!=='string'||typeof parsed.createdAt!=='number'||
     typeof parsed.documentId!=='string'||typeof parsed.sha256!=='string'||
     typeof parsed.accountId!=='string')throw Error('capsule fields');
  return parsed as Capsule;
 }catch{throw new ApiError(400,'TICKET_PROOF_INVALID','Comprovante inválido.');}
}
const expectedPath=(documentId:string)=>
 '/'+HML_BUCKET+'/documents/cisne-hml-'+documentId+'.pdf';
function allowed(url:URL,documentId:string){
 return url.origin===HML_ORIGIN&&url.protocol==='https:'&&
  !url.username&&!url.password&&!url.hash&&url.pathname===expectedPath(documentId)&&
  ['X-Amz-Algorithm','X-Amz-Credential','X-Amz-Date','X-Amz-SignedHeaders',
   'X-Amz-Expires','X-Amz-Signature'].every(k=>url.searchParams.getAll(k).length===1)&&
  url.searchParams.get('X-Amz-Algorithm')==='AWS4-HMAC-SHA256'&&
  url.searchParams.get('X-Amz-Expires')==='60'&&
  /^[a-f0-9]{64}$/i.test(url.searchParams.get('X-Amz-Signature')??'');
}
async function liveGet(url:URL,withDigest=false){
 const r=await fetch(url,{method:'GET',redirect:'error',cache:'no-store',
  signal:AbortSignal.timeout(12000)});
 if(!withDigest)return {status:r.status};
 if(r.status!==200) return {status:r.status,sha256:null};
 const length=r.headers.get('content-length');
 if(length&&(!/^\d+$/.test(length)||Number(length)>maxBytes))
  throw new ApiError(413,'TICKET_OBJECT_TOO_LARGE','Arquivo incompatível com a homologação.');
 const bytes=Buffer.from(await r.arrayBuffer());
 if(bytes.length>maxBytes)throw new ApiError(413,'TICKET_OBJECT_TOO_LARGE',
  'Arquivo incompatível com a homologação.');
 return {status:r.status,sha256:createHash('sha256').update(bytes).digest('hex')};
}

/** HML-only, authenticated, live MinIO proof. Never returns a plaintext signed URL,
 * file body, secret, bucket credentials or customer document to the caller.
 * No server-wide mutable state, migrations, or new service.
 */
export async function POST(req:Request,{params}:Params){
 let ctx:RequestContext|undefined;
 try{
  ctx=requestContext(req,true);
  if(process.env.RAILWAY_ENVIRONMENT_NAME!=='homologation'||
     process.env.CISNE_HML_RELEASE_CHANNEL!=='superlote28')
   throw new ApiError(404,'NOT_FOUND','Auditoria indisponível.');
  if(new URL(req.url).search)throw new ApiError(400,'VALIDATION_FAILED','Consulta inválida.');
  const {id,linkId}=await params;
  if(!UUID.safeParse(id).success||!UUID.safeParse(linkId).success)
   throw new ApiError(400,'VALIDATION_FAILED','Identificadores inválidos.');
  const parsed=input.safeParse(await req.json().catch(()=>null));
  if(!parsed.success)throw new ApiError(400,'VALIDATION_FAILED','Auditoria inválida.');
  const config={...getNextcrmBridgeConfig(),
   minioPublicOrigin:process.env.CISNE_NEXTCRM_MINIO_PUBLIC_ORIGIN??'',
   minioBucket:process.env.CISNE_NEXTCRM_MINIO_BUCKET??''};
  if(config.minioPublicOrigin!==HML_ORIGIN||config.minioBucket!==HML_BUCKET)
   throw new ApiError(503,'TICKET_AUDIT_CONFIG_DENIED','Origem de homologação divergente.');

  const db=databasePool();
  const deps=createPostgresNextcrmLinkDependencies(db,ctx.actorId,config);
  const owned=await deps.findOwnedOrder(id,ctx.actorId);
  if(!owned?.clientId)throw new ApiError(404,'NOT_FOUND','Documento não encontrado.');
  const identity=await deps.resolveMappedIdentity(ctx.actorId);
  const account=identity?await deps.findAccountMapping(owned.clientId,identity.tenantKey):null;
  if(!identity||!account||identity.tenantKey!==config.instanceKey)
   throw new ApiError(404,'NOT_FOUND','Documento não autorizado.');
  const row=await db.query<Link>(
   'SELECT nextcrm_document_id,nextcrm_account_id,document_version,sha256 '+
   'FROM nextcrm_order_document_links '+
   'WHERE id=$1 AND service_order_id=$2 AND owner_id=$3 AND erp_client_id=$4 '+
   'AND tenant_key=$5 AND nextcrm_account_id=$6 LIMIT 1',
   [linkId,id,ctx.actorId,owned.clientId,identity.tenantKey,account.accountId]);
  const link=row.rows[0];
  if(!link?.sha256||link.nextcrm_account_id!==account.accountId)
   throw new ApiError(404,'NOT_FOUND','Documento não autorizado.');
  const aad=[ctx.actorId,id,linkId,identity.tenantKey].join('|');

  if(parsed.data.phase==='expire'){
   const capsule=unseal(parsed.data.capsule,config.secret,aad);
   const age=Date.now()-capsule.createdAt;
   if(age<66000||age>180000)
    throw new ApiError(409,'TICKET_EXPIRY_WINDOW_INVALID',
     'Comprovante fora da janela controlada de expiração.');
   if(capsule.documentId!==link.nextcrm_document_id||
      capsule.sha256!==link.sha256||capsule.accountId!==account.accountId)
    throw new ApiError(404,'NOT_FOUND','Documento não autorizado.');
   const url=new URL(capsule.url);
   if(!allowed(url,link.nextcrm_document_id))
    throw new ApiError(409,'TICKET_ORIGIN_DENIED','URL fora da allowlist.');
   const expired=await liveGet(url);
   if(expired.status!==403)
    throw new ApiError(409,'TICKET_EXPIRY_NOT_ENFORCED',
     'MinIO não comprovou rejeição do ticket expirado.');
   return respond({proof:'real-hml-minio',phase:'expire',ageMs:age,
    expiredStatus:expired.status,expiredDenied:true},ctx);
  }

  // Capture the already validated non-null caller, client and digest before
  // entering an async transaction closure (where mutable narrowing is lost).
  const clientId=owned.clientId,validatedSha256=link.sha256,authenticatedContext=ctx!;
  // An authorization preflight is not a durable permission. Hold the same
  // row locks as document download while issuing and verifying a signed ticket.
  // Revocation must serialize with this HML audit operation: a request that
  // obtains the locks after the revocation COMMIT cannot mint a new ticket.
  return await database().transaction(async query=>{
   const current=await query(`
    SELECT m.nextcrm_account_id AS "accountId",
      i.nextcrm_subject_id AS "subjectId",
      d.nextcrm_document_id AS "documentId",
      d.document_version AS "version", d.sha256 AS "sha256"
    FROM clients c
    JOIN nextcrm_erp_client_account_mappings m
      ON m.erp_client_id=c.id AND m.erp_owner_id=c.owner_id
    JOIN nextcrm_erp_identity_mappings i
      ON i.erp_actor_id=c.owner_id AND i.instance_key=m.instance_key
    JOIN nextcrm_order_document_links d
      ON d.erp_client_id=c.id AND d.owner_id=c.owner_id
      AND d.tenant_key=m.instance_key
      AND d.nextcrm_account_id=m.nextcrm_account_id
    WHERE c.id=$1 AND c.owner_id=$2 AND c.status='active'
      AND m.instance_key=$3 AND m.active=true AND m.verified_at IS NOT NULL
      AND i.active=true AND i.verified_at IS NOT NULL
      AND d.id=$4 AND d.service_order_id=$5 AND d.nextcrm_document_id=$6
    FOR SHARE OF c,m,i,d
   `,[clientId,authenticatedContext.actorId,config.instanceKey,linkId,id,link.nextcrm_document_id]);
   const active=current.rows[0] as
    {accountId:string;subjectId:string;documentId:string;version:number;sha256:string|null}|undefined;
   if(!active||active.accountId!==account.accountId||
      active.subjectId!==identity.nextcrmSubjectId||
      active.documentId!==link.nextcrm_document_id||
      active.version!==link.document_version||active.sha256!==validatedSha256)
    throw new ApiError(404,'NOT_FOUND','Documento não autorizado.');
  // Do not even issue the one-minute ticket for a stale or unauthorized CRM link.
  const verified=await deps.verifyDocumentForLink(link.nextcrm_document_id,
   identity.nextcrmSubjectId,account.accountId,clientId,identity.tenantKey);
  if(!verified?.canLink||verified.id!==link.nextcrm_document_id||
     verified.accountId!==account.accountId||
     verified.version!==link.document_version||verified.sha256!==validatedSha256)
   throw new ApiError(404,'NOT_FOUND','Documento não autorizado.');
  const ticket=await requestNextcrmFileTicket(config,{
   documentId:link.nextcrm_document_id,subjectId:identity.nextcrmSubjectId,
   accountId:account.accountId,erpClientId:clientId,
   tenantKey:identity.tenantKey,expectedVersion:link.document_version,
   expectedSha256:validatedSha256,
  });
  if(!ticket)throw new ApiError(404,'NOT_FOUND','Ticket não autorizado.');
  const correct=new URL(ticket);
  // Audit only files minted by the isolated HML PDF flow, never customer files.
  if(!allowed(correct,link.nextcrm_document_id))
   throw new ApiError(409,'TICKET_ALLOWLIST_FAILED','Destino não autorizado.');
  const outside=new URL(correct);outside.hostname='example.org';
  const duplicate=new URL(correct);
  duplicate.searchParams.append('X-Amz-Signature',correct.searchParams.get('X-Amz-Signature')??'');
  if(allowed(outside,link.nextcrm_document_id)||
     allowed(duplicate,link.nextcrm_document_id))
   throw new ApiError(409,'TICKET_ALLOWLIST_FAILED','Destino não autorizado.');
  const valid=await liveGet(correct,true);
  if(valid.status!==200||valid.sha256!==validatedSha256)
   throw new ApiError(409,'TICKET_VALID_READ_FAILED','Arquivo legítimo não corresponde ao digest.');
  const tamperedSignature=new URL(correct);
  tamperedSignature.searchParams.set('X-Amz-Signature','0'.repeat(64));
  const tamperedExpiry=new URL(correct);
  tamperedExpiry.searchParams.set('X-Amz-Expires','120');
  const tamperedPath=new URL(correct);
  tamperedPath.pathname=expectedPath(randomUUID());
  const [signature,expiry,pathProbe]=await Promise.all([
   liveGet(tamperedSignature),liveGet(tamperedExpiry),liveGet(tamperedPath)]);
  if([signature.status,expiry.status,pathProbe.status].some(status=>status!==403))
   throw new ApiError(409,'TICKET_NEGATIVE_PROOF_FAILED',
    'MinIO não rejeitou uma das assinaturas adulteradas.');
  const capsule=seal({url:correct.href,createdAt:Date.now(),
   documentId:link.nextcrm_document_id,sha256:validatedSha256,
   accountId:account.accountId},config.secret,aad);
  return respond({proof:'real-hml-minio',phase:'issue',
   validStatus:200,validSha256:true,tamperedSignatureStatus:403,
   tamperedExpiryStatus:403,tamperedPathStatus:403,
   externalHostDeniedWithoutNetwork:true,duplicateSignatureParamDenied:true,
   expiresInSeconds:60,capsule},authenticatedContext);
  });
 }catch(error){return failure(error,ctx);}
}
