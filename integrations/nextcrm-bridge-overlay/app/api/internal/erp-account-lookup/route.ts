import { NextRequest } from "next/server";
import { z } from "zod";
import { prismadb } from "@/lib/prisma";
import { accountReadScopeWhere, mapLegacyRole } from "@/lib/authz";
import {
  NEXTCRM_ACCOUNT_LOOKUP_PATH, NEXTCRM_BRIDGE_MAX_BODY_BYTES,
  signBridgeResponseForPath, verifyBridgeRequestForPath,
} from "@/lib/erp-bridge/bridge-protocol";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const uuid = z.string().uuid();
const input = z.object({
  subjectId: uuid, erpClientId: uuid,
  tenantKey: z.string().regex(/^[A-Za-z0-9_-]{3,128}$/),
  requestId: uuid,
}).strict();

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
  if (req.nextUrl.pathname !== NEXTCRM_ACCOUNT_LOOKUP_PATH ||
      req.nextUrl.search || req.method !== "POST" ||
      req.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase() !== "application/json")
    return Response.json({error:"Unauthorized"},{status:401,headers:{"Cache-Control":"no-store"}});

  const raw=await boundedBody(req);
  if (!raw) return Response.json({error:"Unauthorized"},{status:401,headers:{"Cache-Control":"no-store"}});
  const proof={timestamp:req.headers.get("x-cisne-bridge-timestamp")??"",
    nonce:req.headers.get("x-cisne-bridge-nonce")??"",
    signature:req.headers.get("x-cisne-bridge-signature")??""};
  if (!verifyBridgeRequestForPath(secret,raw,proof,NEXTCRM_ACCOUNT_LOOKUP_PATH))
    return Response.json({error:"Unauthorized"},{status:401,headers:{"Cache-Control":"no-store"}});
  const reply=(status:number,value:Record<string,unknown>)=>{
    const responseBody=JSON.stringify(value);
    return new Response(responseBody,{status,headers:{"Content-Type":"application/json",
      "Cache-Control":"private, no-store",
      "X-Cisne-Bridge-Response-Signature":signBridgeResponseForPath(secret,responseBody,status,proof,NEXTCRM_ACCOUNT_LOOKUP_PATH)}});
  };
  let body: unknown;
  try { body=JSON.parse(raw); } catch { return reply(404,{authorized:false}); }
  const parsed=input.safeParse(body);
  if (!parsed.success || parsed.data.tenantKey!==instanceKey) return reply(404,{authorized:false});
  try {
    const {subjectId,erpClientId}=parsed.data;
    const user=await prismadb.users.findUnique({where:{id:subjectId},
      select:{id:true,role:true,userStatus:true,banned:true}});
    if (!user || user.userStatus!=="ACTIVE" || user.banned) return reply(404,{authorized:false});
    const actor={id:user.id,role:mapLegacyRole(user.role)};
    // A signed findFirst can hide two accounts after a concurrency defect.
    // Confirm exact SQL cardinality before authorizing the ERP mapping.
    const accountCount=await prismadb.crm_Accounts.count({where:{external_ref:erpClientId,deletedAt:null}});
    if(accountCount!==1)return reply(404,{authorized:false});
    const account=await prismadb.crm_Accounts.findFirst({
      where:{external_ref:erpClientId,...accountReadScopeWhere(actor)},
      select:{
        id:true,name:true,office_phone:true,website:true,fax:true,company_id:true,vat:true,email:true,
        billing_street:true,billing_postal_code:true,billing_city:true,billing_state:true,billing_country:true,
        shipping_street:true,shipping_postal_code:true,shipping_city:true,shipping_state:true,shipping_country:true,
        description:true,annual_revenue:true,member_of:true,industry:true,pricelist_id:true,status:true,type:true,
      },
    });
    if(!account)return reply(404,{authorized:false});
    return reply(200,{authorized:true,tenantKey:instanceKey,accountId:account.id,erpClientId,
      accountCount,
      profile:{
        name:account.name,officePhone:account.office_phone,website:account.website,fax:account.fax,
        companyId:account.company_id,vat:account.vat,email:account.email,billingStreet:account.billing_street,
        billingPostalCode:account.billing_postal_code,billingCity:account.billing_city,billingState:account.billing_state,
        billingCountry:account.billing_country,shippingStreet:account.shipping_street,
        shippingPostalCode:account.shipping_postal_code,shippingCity:account.shipping_city,
        shippingState:account.shipping_state,shippingCountry:account.shipping_country,
        description:account.description,annualRevenue:account.annual_revenue,memberOf:account.member_of,
        industry:account.industry,pricelistId:account.pricelist_id,status:account.status,type:account.type,
      }});
  } catch {
    return reply(503,{error:"Unavailable"});
  }
}
