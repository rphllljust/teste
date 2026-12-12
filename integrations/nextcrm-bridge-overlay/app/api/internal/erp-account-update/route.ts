import { NextRequest } from "next/server";
import {emitCisneAccountSyncReceipt} from "@/lib/erp-bridge/account-sync-event";
import { z } from "zod";
import { prismadb } from "@/lib/prisma";
import { accountReadScopeWhere, mapLegacyRole } from "@/lib/authz";
import {
  NEXTCRM_ACCOUNT_UPDATE_PATH, NEXTCRM_BRIDGE_MAX_BODY_BYTES,
  signBridgeResponseForPath, verifyBridgeRequestForPath,
} from "@/lib/erp-bridge/bridge-protocol";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const uuid = z.string().uuid();
const input = z.object({
  subjectId: uuid, erpClientId: uuid,
  tenantKey: z.string().regex(/^[A-Za-z0-9_-]{3,128}$/),
  requestId: uuid, sourceEventId: uuid.optional(),
  accountId: uuid,
  changes:z.record(z.string().regex(/^[A-Za-z][A-Za-z0-9]{0,40}$/),z.string().max(500).nullable()).refine(
    values=>Object.keys(values).length>0&&Object.keys(values).every(k=>Object.hasOwn(FIELDS,k)),
    {message:"Only reviewed CRM fields are writable"},
  ),
}).strict();

const FIELDS:Record<string,string>={
  name:"name",officePhone:"office_phone",website:"website",fax:"fax",email:"email",companyId:"company_id",vat:"vat",
  billingStreet:"billing_street",billingPostalCode:"billing_postal_code",billingCity:"billing_city",
  billingState:"billing_state",billingCountry:"billing_country",
  shippingStreet:"shipping_street",shippingPostalCode:"shipping_postal_code",shippingCity:"shipping_city",
  shippingState:"shipping_state",shippingCountry:"shipping_country",
  description:"description",annualRevenue:"annual_revenue",memberOf:"member_of",
};

async function boundedBody(req: NextRequest): Promise<string|null> {
  const contentLength = req.headers.get("content-length");
  if (contentLength && (!/^\d{1,5}$/.test(contentLength) || Number(contentLength) > NEXTCRM_BRIDGE_MAX_BODY_BYTES)) return null;
  if (!req.body) return null;
  const reader = req.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const part = await reader.read();
      if (part.done) break;
      size += part.value.byteLength;
      if (size > NEXTCRM_BRIDGE_MAX_BODY_BYTES) { await reader.cancel().catch(()=>{}); return null; }
      chunks.push(part.value);
    }
    const combined = new Uint8Array(size);
    let offset = 0;
    for (const chunk of chunks) { combined.set(chunk,offset);offset+=chunk.byteLength; }
    return new TextDecoder("utf-8",{fatal:true}).decode(combined);
  } catch { return null; }
  finally { reader.releaseLock(); }
}

export async function POST(req: NextRequest) {
  const secret = process.env.CISNE_NEXTCRM_BRIDGE_SECRET ?? "";
  const instanceKey = process.env.CISNE_NEXTCRM_INSTANCE_KEY ?? "";
  if (!/^[a-f0-9]{64,128}$/.test(secret) || !/^[A-Za-z0-9_-]{3,128}$/.test(instanceKey))
    return Response.json({error:"Unavailable"},{status:503,headers:{"Cache-Control":"no-store"}});
  if (req.nextUrl.pathname !== NEXTCRM_ACCOUNT_UPDATE_PATH ||
      req.nextUrl.search || req.method !== "POST" ||
      req.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase() !== "application/json")
    return Response.json({error:"Unauthorized"},{status:401,headers:{"Cache-Control":"no-store"}});

  const raw=await boundedBody(req);
  if (!raw) return Response.json({error:"Unauthorized"},{status:401,headers:{"Cache-Control":"no-store"}});
  const proof={timestamp:req.headers.get("x-cisne-bridge-timestamp")??"",
    nonce:req.headers.get("x-cisne-bridge-nonce")??"",
    signature:req.headers.get("x-cisne-bridge-signature")??""};
  if (!verifyBridgeRequestForPath(secret,raw,proof,NEXTCRM_ACCOUNT_UPDATE_PATH))
    return Response.json({error:"Unauthorized"},{status:401,headers:{"Cache-Control":"no-store"}});
  const reply=(status:number,value:Record<string,unknown>)=>{
    const responseBody=JSON.stringify(value);
    return new Response(responseBody,{status,headers:{"Content-Type":"application/json",
      "Cache-Control":"private, no-store",
      "X-Cisne-Bridge-Response-Signature":signBridgeResponseForPath(secret,responseBody,status,proof,NEXTCRM_ACCOUNT_UPDATE_PATH)}});
  };
  let body: unknown;
  try { body=JSON.parse(raw); } catch { return reply(404,{authorized:false}); }
  const parsed=input.safeParse(body);
  if (!parsed.success || parsed.data.tenantKey!==instanceKey) return reply(404,{authorized:false});
  try {
    const {subjectId,erpClientId,accountId,changes,sourceEventId}=parsed.data;
    const user=await prismadb.users.findUnique({where:{id:subjectId},
      select:{id:true,role:true,userStatus:true,banned:true}});
    if (!user||user.userStatus!=="ACTIVE"||user.banned) return reply(404,{authorized:false});
    const actor={id:user.id,role:mapLegacyRole(user.role)};
    const scope={id:accountId,external_ref:erpClientId,...accountReadScopeWhere(actor)};
    const allowed=await prismadb.crm_Accounts.findFirst({where:scope,select:{id:true}});
    if(!allowed)return reply(404,{authorized:false});
    const data:Record<string,string|null>={};
    for(const [k,v] of Object.entries(changes))data[FIELDS[k]]=v;
    // Repeating the same command sets exactly the same values and creates no duplicate account.
    const changed=await prismadb.crm_Accounts.updateMany({where:scope,
      data:{...data,updatedBy:subjectId} as never});
    if(changed.count!==1)return reply(404,{authorized:false});
    const receiptEventId=await emitCisneAccountSyncReceipt({erpClientId,accountId,tenantKey:instanceKey,
      operation:"update",changes,sourceEventId});
    return reply(200,{authorized:true,tenantKey:instanceKey,accountId,erpClientId,receiptEventId});
  } catch {
    return reply(503,{error:"Unavailable"});
  }
}
