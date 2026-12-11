import {NextRequest} from "next/server";
import {createHash} from "node:crypto";
import {z} from "zod";
import {HeadObjectCommand,GetObjectCommand} from "@aws-sdk/client-s3";
import {prismadb} from "@/lib/prisma";
import {accountReadScopeWhere,mapLegacyRole} from "@/lib/authz";
import {assertCanWriteAccount} from "@/lib/authz/scopes/crm";
import {MINIO_BUCKET,MINIO_PUBLIC_URL,minioClient,presignPut} from "@/lib/minio";
import {
 NEXTCRM_UPLOAD_PATH,NEXTCRM_BRIDGE_MAX_BODY_BYTES,
 verifyBridgeRequestForPath,signBridgeResponseForPath,
} from "@/lib/erp-bridge/bridge-protocol";

export const runtime="nodejs",dynamic="force-dynamic";
const uuid=z.string().uuid(),sha=z.string().regex(/^[a-f0-9]{64}$/);
const inputSchema=z.object({
 phase:z.enum(["prepare","finalize"]),documentId:uuid,subjectId:uuid,
 accountId:uuid,erpClientId:uuid,requestId:uuid,
 tenantKey:z.string().regex(/^[A-Za-z0-9_-]{3,128}$/),
 sha256:sha,bytes:z.number().int().min(32).max(8*1024*1024),
 documentName:z.string().trim().min(2).max(120),
 contentType:z.literal("application/pdf"),
}).strict();
const hmlOrigin="https://nextcrm-minio-hml-homologation.up.railway.app";
const keyFor=(id:string)=>"documents/cisne-hml-"+id+".pdf";
const options={headers:{"Cache-Control":"private, no-store","Content-Type":"application/json"}};
async function smallBody(req:NextRequest):Promise<string|null>{
 const contentLength=req.headers.get("content-length");
 if(contentLength&&(!/^\d{1,5}$/.test(contentLength)||
   Number(contentLength)>NEXTCRM_BRIDGE_MAX_BODY_BYTES))return null;
 if(!req.body)return null;
 const reader=req.body.getReader();let n=0;const chunks:Uint8Array[]=[];
 try{
  while(true){
   const x=await reader.read();if(x.done)break;
   n+=x.value.byteLength;
   if(n>NEXTCRM_BRIDGE_MAX_BODY_BYTES){await reader.cancel().catch(()=>{});return null;}
   chunks.push(x.value);
  }
  const b=new Uint8Array(n);let i=0;
  for(const x of chunks){b.set(x,i);i+=x.byteLength;}
  return new TextDecoder("utf-8",{fatal:true}).decode(b);
 }catch{return null;}finally{reader.releaseLock();}
}
export async function POST(req:NextRequest){
 // This private upload capability is HML-only until the full documents
 // lifecycle is accepted. No production/staging fallback is allowed.
 if(process.env.RAILWAY_ENVIRONMENT_NAME!=="homologation"||
    process.env.CISNE_HML_RELEASE_CHANNEL!=="superlote28")
  return Response.json({error:"Unavailable"},{status:503,headers:{"Cache-Control":"no-store"}});
 const secret=process.env.CISNE_NEXTCRM_BRIDGE_SECRET??"";
 const instance=process.env.CISNE_NEXTCRM_INSTANCE_KEY??"";
 if(!/^[a-f0-9]{64,128}$/.test(secret)||!/^[A-Za-z0-9_-]{3,128}$/.test(instance)||
    MINIO_PUBLIC_URL!==hmlOrigin||MINIO_BUCKET!=="cisne-s28-documents")
  return Response.json({error:"Unavailable"},{status:503,headers:{"Cache-Control":"no-store"}});
 if(req.nextUrl.pathname!==NEXTCRM_UPLOAD_PATH||req.nextUrl.search||req.method!=="POST"||
    req.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase()!=="application/json")
  return Response.json({error:"Unauthorized"},{status:401,headers:{"Cache-Control":"no-store"}});
 const raw=await smallBody(req);
 if(!raw)return Response.json({error:"Unauthorized"},{status:401,headers:{"Cache-Control":"no-store"}});
 const proof={timestamp:req.headers.get("x-cisne-bridge-timestamp")??"",
  nonce:req.headers.get("x-cisne-bridge-nonce")??"",
  signature:req.headers.get("x-cisne-bridge-signature")??""};
 if(!verifyBridgeRequestForPath(secret,raw,proof,NEXTCRM_UPLOAD_PATH))
  return Response.json({error:"Unauthorized"},{status:401,headers:{"Cache-Control":"no-store"}});
 const reply=(status:number,data:Record<string,unknown>)=>{
  const body=JSON.stringify(data);
  return new Response(body,{status,headers:{...options.headers,
   "X-Cisne-Bridge-Response-Signature":
    signBridgeResponseForPath(secret,body,status,proof,NEXTCRM_UPLOAD_PATH)}});
 };
 let payload:unknown;
 try{payload=JSON.parse(raw);}catch{return reply(404,{authorized:false});}
 const result=inputSchema.safeParse(payload);
 if(!result.success||result.data.tenantKey!==instance)
  return reply(404,{authorized:false});
 const d=result.data,key=keyFor(d.documentId);
 try{
  const user=await prismadb.users.findUnique({where:{id:d.subjectId},
   select:{id:true,role:true,userStatus:true,banned:true}});
  if(!user||user.userStatus!=="ACTIVE"||user.banned)return reply(404,{authorized:false});
  const actor={id:user.id,role:mapLegacyRole(user.role)};
  const account=await prismadb.crm_Accounts.findFirst({
   where:{id:d.accountId,external_ref:d.erpClientId,...accountReadScopeWhere(actor)},
   select:{id:true},
  });
  if(!account)return reply(404,{authorized:false});
  await assertCanWriteAccount(actor,d.accountId);
  if(d.phase==="prepare"){
   // Same UUID + same digest makes retries safe; changed content is rejected.
   await prismadb.$transaction(async tx=>{
    const existing=await tx.documents.findUnique({where:{id:d.documentId},
     select:{id:true,key:true,content_hash:true,size:true,
      created_by_user:true,version:true,deletedAt:true,document_name:true}});
    if(existing){
     if(existing.created_by_user!==d.subjectId||existing.key!==key||
        existing.content_hash!==d.sha256||existing.size!==d.bytes||
        existing.version!==1||existing.deletedAt||existing.document_name!==d.documentName)
      throw new Error("DOCUMENT_IDEMPOTENCY_CONFLICT");
     // A retry must never share this immutable document with another account,
     // even if the same CRM owner has permission to access both accounts.
     const links=await tx.documentsToAccounts.findMany({
      where:{document_id:d.documentId},select:{account_id:true},
     });
     if(links.length!==1||links[0].account_id!==d.accountId)
      throw new Error("DOCUMENT_IDEMPOTENCY_CONFLICT");
    }else{
     await tx.documents.create({data:{
      id:d.documentId,document_name:d.documentName,
      document_file_mimeType:d.contentType,
      document_file_url:hmlOrigin+"/"+MINIO_BUCKET+"/"+key,
      key,version:1,content_hash:d.sha256,size:d.bytes,
      status:"Active",assigned_user:d.subjectId,
      created_by_user:d.subjectId,createdBy:d.subjectId,
      processing_status:"PENDING",
     }});
    }
    await tx.documentsToAccounts.upsert({
     where:{document_id_account_id:{document_id:d.documentId,account_id:d.accountId}},
     create:{document_id:d.documentId,account_id:d.accountId},
     update:{},
    });
   });
   const uploadUrl=await presignPut(key,"application/pdf",60);
   const url=new URL(uploadUrl);
   if(url.origin!==hmlOrigin||url.protocol!=="https:"||
      url.pathname!=="/"+MINIO_BUCKET+"/"+key||
      url.searchParams.get("X-Amz-Expires")!=="60"||
      url.searchParams.get("X-Amz-Algorithm")!=="AWS4-HMAC-SHA256"||
      !/^[a-f0-9]{64}$/i.test(url.searchParams.get("X-Amz-Signature")??""))
    return reply(503,{error:"Upload destination rejected"});
   return reply(200,{authorized:true,documentId:d.documentId,
    version:1,sha256:d.sha256,expiresIn:60,uploadUrl});
  }
  const verified=await prismadb.documents.findFirst({
   where:{id:d.documentId,created_by_user:d.subjectId,
    content_hash:d.sha256,size:d.bytes,key,deletedAt:null,
    accounts:{some:{account_id:d.accountId}}},
   select:{id:true},
  });
  if(!verified)return reply(404,{authorized:false});
  const info=await minioClient.send(new HeadObjectCommand({Bucket:MINIO_BUCKET,Key:key}));
  if(info.ContentLength!==d.bytes||info.ContentType!=="application/pdf")
   return reply(409,{verified:false,reason:"OBJECT_METADATA_MISMATCH"});
  const object=await minioClient.send(new GetObjectCommand({Bucket:MINIO_BUCKET,Key:key}));
  if(!object.Body)return reply(409,{verified:false,reason:"OBJECT_BODY_MISSING"});
  const body=Buffer.from(await object.Body.transformToByteArray());
  if(body.length!==d.bytes||createHash("sha256").update(body).digest("hex")!==d.sha256)
   return reply(409,{verified:false,reason:"OBJECT_HASH_MISMATCH"});
  await prismadb.documents.update({
   where:{id:d.documentId},
   data:{processing_status:"READY"},
  });
  console.info("CISNE_HML_NEXTCRM_DOCUMENT_VERIFIED",
   JSON.stringify({documentId:d.documentId,accountId:d.accountId,clientId:d.erpClientId,
    sha256:d.sha256,bytes:d.bytes}));
  return reply(200,{authorized:true,documentId:d.documentId,version:1,
   sha256:d.sha256,verified:true});
 }catch(error){
  if(error instanceof Error&&error.message==="DOCUMENT_IDEMPOTENCY_CONFLICT")
   return reply(409,{authorized:false});
  // Never make a false authorization claim after an S3/Prisma failure.
  return reply(503,{error:"Unavailable"});
 }
}
