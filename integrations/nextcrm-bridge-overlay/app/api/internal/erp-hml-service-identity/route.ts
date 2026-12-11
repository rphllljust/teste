import {NextRequest} from "next/server";
import {randomUUID} from "node:crypto";
import {z} from "zod";
import {prismadb} from "@/lib/prisma";
import {NEXTCRM_HML_SERVICE_IDENTITY_PATH, NEXTCRM_BRIDGE_MAX_BODY_BYTES,
  verifyBridgeRequestForPath,signBridgeResponseForPath} from "@/lib/erp-bridge/bridge-protocol";

export const runtime="nodejs";
export const dynamic="force-dynamic";

const EMAIL="cisne-s28-hml-service@invalid.example";
const NAME="CISNE S28 HML Synthetic Integration Principal";
const APPROVAL="HML_ONLY_SYNTHETIC_NEXTCRM_SERVICE_IDENTITY";
const ISOLATED_APPROVAL="HML_ONLY_NEXTCRM_TENANT_IDENTITY_V1";
const ISOLATED_PURPOSE="cisne-s30-hml-isolated-tenant";
const schema=z.object({
  tenantKey:z.string().regex(/^[A-Za-z0-9_-]{3,128}$/),
  requestId:z.string().uuid(),
  purpose:z.enum(["cisne-s28-hml-synthetic-only",ISOLATED_PURPOSE]),
  erpTenantId:z.string().uuid().optional(),
}).strict().superRefine((value,ctx)=>{
  const isolated=value.purpose===ISOLATED_PURPOSE;
  if(isolated!==!!value.erpTenantId)ctx.addIssue({code:z.ZodIssueCode.custom,
    path:["erpTenantId"],message:"Tenant identity requires exact tenant scope"});
});
async function bounded(req:NextRequest):Promise<string|null>{
  if(req.headers.get("content-length")&&Number(req.headers.get("content-length"))>NEXTCRM_BRIDGE_MAX_BODY_BYTES)return null;
  const reader=req.body?.getReader();
  if(!reader)return null;
  const chunks:Uint8Array[]=[];let size=0;
  try{
    while(true){
      const part=await reader.read();if(part.done)break;
      size+=part.value.byteLength;
      if(size>NEXTCRM_BRIDGE_MAX_BODY_BYTES){await reader.cancel().catch(()=>{});return null;}
      chunks.push(part.value);
    }
    const data=new Uint8Array(size);let at=0;
    for(const chunk of chunks){data.set(chunk,at);at+=chunk.length;}
    return new TextDecoder("utf-8",{fatal:true}).decode(data);
  }catch{return null;}finally{reader.releaseLock();}
}
export async function POST(req:NextRequest){
  const secret=process.env.CISNE_NEXTCRM_BRIDGE_SECRET??"";
  const instanceKey=process.env.CISNE_NEXTCRM_INSTANCE_KEY??"";
  const hml=process.env.RAILWAY_ENVIRONMENT_NAME==="homologation" &&
    process.env.CISNE_HML_RELEASE_CHANNEL==="superlote28";
  if(!hml||!/^[a-f0-9]{64,128}$/.test(secret)||!/^[A-Za-z0-9_-]{3,128}$/.test(instanceKey))
    return new Response(null,{status:404,headers:{"Cache-Control":"no-store"}});
  if(req.method!=="POST"||req.nextUrl.pathname!==NEXTCRM_HML_SERVICE_IDENTITY_PATH||
    req.nextUrl.search||req.headers.get("content-type")?.split(";")[0].trim().toLowerCase()!=="application/json")
    return new Response(null,{status:404});
  const raw=await bounded(req);if(!raw)return new Response(null,{status:401});
  const proof={timestamp:req.headers.get("x-cisne-bridge-timestamp")??"",
    nonce:req.headers.get("x-cisne-bridge-nonce")??"",
    signature:req.headers.get("x-cisne-bridge-signature")??""};
  if(!verifyBridgeRequestForPath(secret,raw,proof,NEXTCRM_HML_SERVICE_IDENTITY_PATH))
    return new Response(null,{status:401,headers:{"Cache-Control":"no-store"}});
  const reply=(status:number,body:Record<string,unknown>)=>{
    const txt=JSON.stringify(body);
    return new Response(txt,{status,headers:{"Content-Type":"application/json",
      "Cache-Control":"private, no-store",
      "X-Cisne-Bridge-Response-Signature":signBridgeResponseForPath(
        secret,txt,status,proof,NEXTCRM_HML_SERVICE_IDENTITY_PATH)}});
  };
  let parsed: ReturnType<typeof schema.safeParse>;
  try{parsed=schema.safeParse(JSON.parse(raw));}
  catch{return reply(400,{authorized:false});}
  if(!parsed.success||parsed.data.tenantKey!==instanceKey){
    // Logged only after authenticated bridge HMAC verification; never include IDs or secrets.
    console.warn("CISNE_HML_SERVICE_IDENTITY_DENIED_INVALID_SCOPE");
    return reply(404,{authorized:false});
  }
  const isolated=parsed.data.purpose===ISOLATED_PURPOSE;
  if(isolated
    ? process.env.CISNE_HML_NEXTCRM_ISOLATED_TENANTS_CONFIRM!==ISOLATED_APPROVAL
    : process.env.CISNE_HML_NEXTCRM_SYNTHETIC_SERVICE_CONFIRM!==APPROVAL){
    console.warn(isolated
      ? "CISNE_HML_SERVICE_IDENTITY_DENIED_ISOLATED_OPT_IN"
      : "CISNE_HML_SERVICE_IDENTITY_DENIED_LEGACY_OPT_IN");
    return reply(404,{authorized:false});
  }
  // HML-only provisioned service identities must be limited to the exact
  // two ERP tenants authorized by the worker. A valid bridge signature does
  // not authorize inventing a third tenant or creating unlimited principals.
  if(isolated){
    const allowed=(process.env.CISNE_HML_NEXTCRM_ISOLATED_TENANT_IDS??"")
      .split(",").map(id=>id.trim());
    if(allowed.length!==2||new Set(allowed).size!==2||
       allowed.some(id=>!z.string().uuid().safeParse(id).success)||
       !allowed.includes(parsed.data.erpTenantId??"")){
      console.warn("CISNE_HML_SERVICE_IDENTITY_DENIED_ISOLATED_ALLOWLIST");
      return reply(404,{authorized:false});
    }
  }
  // A distinct, non-login, user-scoped NextCRM identity per immutable ERP tenant.
  // The signed ERP attestation must verify corporate ownership independently.
  // Never overwrite the historical S28 shared principal during migration.
  const email=isolated
    ? "cisne-s30-hml-tenant-"+parsed.data.erpTenantId+"@invalid.example" : EMAIL;
  const name=isolated
    ? "CISNE S30 HML Tenant "+parsed.data.erpTenantId : NAME;
  try{
    const fields={id:true,role:true,userStatus:true,banned:true,password:true,
      emailVerified:true,name:true} as const;
    let user=await prismadb.users.findUnique({where:{email},select:fields});
    if(!user){
      // The service account is NOT a login identity. It has no password and
      // cannot access unrelated accounts under NextCRM's normal user-scoped ACL.
      const added=await prismadb.users.create({
        data:{email,name,role:"user",userStatus:"ACTIVE",
          banned:false,password:null,emailVerified:false},
        select:fields,
      }).catch(async (error:unknown)=>{
        if(typeof error==="object"&&error!==null&&"code" in error&&error.code==="P2002")
          return prismadb.users.findUnique({where:{email},select:fields});
        throw error;
      });
      user=added;
    }
    if(!user||user.role!=="user"||user.userStatus!=="ACTIVE"||user.banned||
      user.password!==null||user.emailVerified||user.name!==name)
      return reply(409,{authorized:false});
    return reply(200,{authorized:true,tenantKey:instanceKey,
      purpose:parsed.data.purpose,
      ...(isolated?{erpTenantId:parsed.data.erpTenantId}:{}),serviceSubjectId:user.id});
  }catch{return reply(503,{authorized:false});}
}
