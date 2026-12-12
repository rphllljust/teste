import {NextRequest} from "next/server";
import {z} from "zod";
import {prismadb} from "@/lib/prisma";
import {accountReadScopeWhere,mapLegacyRole} from "@/lib/authz";
import {NEXTCRM_RUN_EVIDENCE_PATH,NEXTCRM_BRIDGE_MAX_BODY_BYTES,
 verifyBridgeRequestForPath,signBridgeResponseForPath} from "@/lib/erp-bridge/bridge-protocol";
export const runtime="nodejs",dynamic="force-dynamic";
const uuid=z.string().uuid(),ulid=z.string().regex(/^[0-9A-HJKMNP-TV-Z]{26}$/);
const schema=z.object({subjectId:uuid,erpClientId:uuid,accountId:uuid,
 tenantKey:z.string().regex(/^[A-Za-z0-9_-]{3,128}$/),erpEventId:uuid,
 runId:ulid,requestId:uuid}).strict();
type Json=Record<string,unknown>;
const obj=(v:unknown):Json|null=>v!==null&&typeof v==="object"&&!Array.isArray(v)?v as Json:null;
async function bounded(req:NextRequest):Promise<string|null>{
 const length=req.headers.get("content-length");
 if(length&&(!/^\d{1,5}$/.test(length)||Number(length)>NEXTCRM_BRIDGE_MAX_BODY_BYTES))return null;
 if(!req.body)return null;
 const reader=req.body.getReader();let n=0;const pieces:Uint8Array[]=[];
 try{
  while(true){const r=await reader.read();if(r.done)break;n+=r.value.byteLength;
   if(n>NEXTCRM_BRIDGE_MAX_BODY_BYTES){await reader.cancel().catch(()=>{});return null;}
   pieces.push(r.value);}
  const raw=new Uint8Array(n);let pos=0;
  for(const p of pieces){raw.set(p,pos);pos+=p.byteLength;}
  return new TextDecoder("utf-8",{fatal:true}).decode(raw);
 }catch{return null;}finally{reader.releaseLock();}
}
function engineOrigin():string|null{
 try{const u=new URL(process.env.INNGEST_BASE_URL??"");
  if(u.protocol!=="http:"||u.port!=="8288"||u.username||u.password||
   (u.pathname!=="/"&&u.pathname!=="")||u.search||u.hash||
   !["nextcrm-jobs-hml.railway.internal","nextcrm-jobs.railway.internal"].includes(u.hostname))
   return null;
  return u.origin;
 }catch{return null;}
}
async function readEngine(origin:string,path:string,key:string):Promise<Json>{
 const response=await fetch(origin+path,{method:"GET",redirect:"error",cache:"no-store",
  signal:AbortSignal.timeout(5000),headers:{Authorization:"Bearer "+key}});
 if(response.status!==200)throw Error("INNGEST_ENGINE_QUERY_DENIED");
 const raw=await response.text();
 if(Buffer.byteLength(raw)>32768)throw Error("INNGEST_ENGINE_REPLY_TOO_LARGE");
 const value=obj(JSON.parse(raw));if(!value)throw Error("INNGEST_ENGINE_REPLY_INVALID");
 return value;
}
// Inngest v1 run.function_id is an engine-assigned UUID, not necessarily the SDK slug.
// Immutable HML engine proof: run 47948563395, artifact 16117902588, recorded
// 07 Dec 2026 for cisne-account-sync-receipt. Fail closed on every other UUID.
const CISNE_HML_RECEIPT_ENGINE_FUNCTION_UUID="15a9e3d9-9d43-537c-ac2e-e8f73f86c371";
export async function POST(req:NextRequest){
 if(process.env.RAILWAY_ENVIRONMENT_NAME!=="homologation"||
    process.env.CISNE_HML_RELEASE_CHANNEL!=="superlote28")
  return Response.json({error:"Not found"},{status:404,headers:{"Cache-Control":"no-store"}});
 const secret=process.env.CISNE_NEXTCRM_BRIDGE_SECRET??"";
 const tenant=process.env.CISNE_NEXTCRM_INSTANCE_KEY??"";
 if(!/^[a-f0-9]{64,128}$/.test(secret)||!/^[A-Za-z0-9_-]{3,128}$/.test(tenant))
  return Response.json({error:"Unavailable"},{status:503,headers:{"Cache-Control":"no-store"}});
 if(req.nextUrl.pathname!==NEXTCRM_RUN_EVIDENCE_PATH||req.nextUrl.search||
  req.method!=="POST"||req.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase()!=="application/json")
  return Response.json({error:"Unauthorized"},{status:401,headers:{"Cache-Control":"no-store"}});
 const raw=await bounded(req);
 if(!raw)return Response.json({error:"Unauthorized"},{status:401,headers:{"Cache-Control":"no-store"}});
 const proof={timestamp:req.headers.get("x-cisne-bridge-timestamp")??"",
  nonce:req.headers.get("x-cisne-bridge-nonce")??"",
  signature:req.headers.get("x-cisne-bridge-signature")??""};
 if(!verifyBridgeRequestForPath(secret,raw,proof,NEXTCRM_RUN_EVIDENCE_PATH))
  return Response.json({error:"Unauthorized"},{status:401,headers:{"Cache-Control":"no-store"}});
 const reply=(status:number,data:Json)=>{
  const body=JSON.stringify(data);
  return new Response(body,{status,headers:{"Content-Type":"application/json",
   "Cache-Control":"private, no-store","X-Cisne-Bridge-Response-Signature":
   signBridgeResponseForPath(secret,body,status,proof,NEXTCRM_RUN_EVIDENCE_PATH)}});
 };
 let parsed:ReturnType<typeof schema.safeParse>;
 try{parsed=schema.safeParse(JSON.parse(raw));}catch{return reply(404,{authorized:false});}
 if(!parsed.success||parsed.data.tenantKey!==tenant)return reply(404,{authorized:false});
 const d=parsed.data;
 let stage='account-acl';
 try{
  const user=await prismadb.users.findUnique({where:{id:d.subjectId},
   select:{id:true,role:true,userStatus:true,banned:true}});
  if(!user||user.userStatus!=="ACTIVE"||user.banned)return reply(404,{authorized:false});
  const actor={id:user.id,role:mapLegacyRole(user.role)};
  const account=await prismadb.crm_Accounts.findFirst({where:{
   id:d.accountId,external_ref:d.erpClientId,...accountReadScopeWhere(actor)},select:{id:true}});
  if(!account)return reply(404,{authorized:false});
  stage='engine-origin';
  const origin=engineOrigin(),key=process.env.INNGEST_SIGNING_KEY??"";
  if(!origin||key.length<32||key.length>512)return reply(503,{error:"Unavailable",stage});
  stage='engine-run-query';
  const response=await readEngine(origin,"/v1/runs/"+d.runId,key);
  stage='engine-run-payload';
  const r=obj(response.data);
  if(!r||r.run_id!==d.runId||typeof r.event_id!=="string"||
    !ulid.safeParse(r.event_id).success||typeof r.function_id!=="string"||
    !(r.function_id===CISNE_HML_RECEIPT_ENGINE_FUNCTION_UUID||
      /^(?:[A-Za-z0-9_-]+-)?cisne-account-sync-receipt$/.test(r.function_id)))
   return reply(503,{error:"Invalid engine run",stage});
  stage='engine-event-query';
  const source=await readEngine(origin,"/v1/events/"+r.event_id,key);
  stage='engine-event-correlation';
  const top=obj(source.data)??source;
  const events=[top,obj(top.event),obj(top.data),obj(obj(top.event)?.data)];
  const event=events.find(v=>v?.name==="cisne/account.synchronized"&&obj(v.data)?.erp_event_id===d.erpEventId);
  const payload=obj(event?.data);
  if(!payload||payload.erp_client_id!==d.erpClientId||payload.account_id!==d.accountId||
    payload.tenant_key!==tenant||payload.schema_version!==1)
   return reply(404,{authorized:false});
  const state=String(r.status??"").toUpperCase();
  if(!["COMPLETED","FAILED","CANCELLED","RUNNING","QUEUED","SCHEDULED"].includes(state))
   return reply(503,{error:"Unknown engine status",stage:"engine-status"});
  const endedAt=typeof r.ended_at==="string"&&Number.isFinite(Date.parse(r.ended_at))?r.ended_at:null;
  if(state==="COMPLETED"&&!endedAt)return reply(503,{error:"Missing engine completion timestamp",stage:"engine-completion"});
  return reply(200,{authorized:true,tenantKey:tenant,erpClientId:d.erpClientId,
   accountId:d.accountId,erpEventId:d.erpEventId,runId:d.runId,
   eventId:r.event_id,functionId:r.function_id,status:state,
   endedAt,terminalSuccess:state==="COMPLETED"&&!!endedAt,eventVerified:true});
 }catch(error){
  console.warn('CISNE_HML_INNGEST_EVIDENCE_UNAVAILABLE',JSON.stringify({stage,
   errorType:error instanceof Error?error.name:'UNKNOWN'}));
  return reply(503,{error:"Inngest evidence unavailable",stage});
 }
}
