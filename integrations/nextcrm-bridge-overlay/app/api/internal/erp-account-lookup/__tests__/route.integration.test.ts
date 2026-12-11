import { NextRequest } from "next/server";
import { randomBytes, randomUUID } from "node:crypto";
import { prismaBase } from "@/lib/prisma-base";
import {
  signBridgeRequestForPath,verifyBridgeResponseForPath,
  NEXTCRM_ACCOUNT_CREATE_PATH,NEXTCRM_ACCOUNT_LOOKUP_PATH,NEXTCRM_ACCOUNT_UPDATE_PATH,
  NEXTCRM_HML_SERVICE_IDENTITY_PATH,
} from "@/lib/erp-bridge/bridge-protocol";
jest.mock("@/lib/auth-server",()=>({getSession:jest.fn()}));
// This Prisma/ACL integration suite isolates event transport only. A separate
// Docker E2E executes real Inngest event emission, registration and receipt.
jest.mock("@/lib/erp-bridge/account-sync-event",()=>({
 emitCisneAccountSyncReceipt:jest.fn(async()=>undefined),
}));
import { POST as createAccount } from "../../erp-account-create/route";
import { POST as lookupAccount } from "../route";
import { POST as updateAccount } from "../../erp-account-update/route";
import { POST as provisionTenantPrincipal } from "../../erp-hml-service-identity/route";

const dbUrl = new URL(process.env.DATABASE_URL ?? "http://invalid");
if(process.env.NODE_ENV!=="test"||dbUrl.hostname!=="127.0.0.1"||
   dbUrl.pathname!=="/nextcrm_ci")throw Error("NO-GO: NextCRM account E2E requires isolated CI PostgreSQL");
const secret=randomBytes(32).toString("hex"),tenantKey="cisne-superlote24-ci";
const subjectId=randomUUID(),outsiderId=randomUUID(),erpClientId=randomUUID();
process.env.CISNE_NEXTCRM_BRIDGE_SECRET=secret;
process.env.CISNE_NEXTCRM_INSTANCE_KEY=tenantKey;
const createdAccountIds:string[]=[];

async function signed(path:string,payload:Record<string,unknown>,tampered=false) {
  const raw=JSON.stringify(payload);
  const proof=signBridgeRequestForPath(secret,raw,path);
  const request=new NextRequest("http://localhost"+path,{method:"POST",headers:{
    "content-type":"application/json","x-cisne-bridge-timestamp":proof.timestamp,
    "x-cisne-bridge-nonce":proof.nonce,
    "x-cisne-bridge-signature":tampered?"v1="+"0".repeat(64):proof.signature,
  },body:raw});
  const handler=path===NEXTCRM_ACCOUNT_CREATE_PATH?createAccount:
    path===NEXTCRM_ACCOUNT_LOOKUP_PATH?lookupAccount:updateAccount;
  const response=await handler(request);
  const responseBody=await response.text();
  if([200,201,404,503].includes(response.status)){
    expect(verifyBridgeResponseForPath(secret,responseBody,response.status,proof,
      response.headers.get("x-cisne-bridge-response-signature")??"",path)).toBe(true);
  }
  return {status:response.status,body:JSON.parse(responseBody)};
}

beforeAll(async()=>{
  await prismaBase.users.createMany({data:[
    {id:subjectId,email:"owner-"+subjectId+"@example.invalid",role:"user",userStatus:"ACTIVE"},
    {id:outsiderId,email:"stranger-"+outsiderId+"@example.invalid",role:"user",userStatus:"ACTIVE"},
  ]});
});
afterAll(async()=>{
  await prismaBase.crm_Accounts.deleteMany({where:{id:{in:createdAccountIds}}}).catch(()=>{});
  await prismaBase.users.deleteMany({where:{id:{in:[subjectId,outsiderId]}}}).catch(()=>{});
  await prismaBase.$disconnect();
  delete process.env.CISNE_NEXTCRM_BRIDGE_SECRET;
  delete process.env.CISNE_NEXTCRM_INSTANCE_KEY;
});

it("real signed account CRUD is tenant-scoped, idempotent, persistent and denies foreign access",async()=>{
  const base={subjectId,erpClientId,tenantKey,requestId:randomUUID()};
  const createPayload={...base,name:"CI Superlote24 empresa isolada",changes:{email:"ci@example.invalid"}};
  const first=await signed(NEXTCRM_ACCOUNT_CREATE_PATH,createPayload);
  expect(first.status).toBe(201);
  expect(first.body.created).toBe(true);
  const accountId=String(first.body.accountId);
  createdAccountIds.push(accountId);
  expect(accountId).toMatch(/^[0-9a-f-]{36}$/);

  const repeat=await signed(NEXTCRM_ACCOUNT_CREATE_PATH,createPayload);
  expect(repeat.status).toBe(200);
  expect(repeat.body.accountId).toBe(accountId);
  expect(repeat.body.created).toBe(false);

  const parallel=await Promise.all(Array.from({length:2},()=>signed(
    NEXTCRM_ACCOUNT_CREATE_PATH,{...createPayload,requestId:randomUUID()})));
  expect(parallel.every(x=>x.status===200&&x.body.accountId===accountId)).toBe(true);
  const count=await prismaBase.crm_Accounts.count({where:{external_ref:erpClientId}});
  expect(count).toBe(1);

  const lookup=await signed(NEXTCRM_ACCOUNT_LOOKUP_PATH,{...base,requestId:randomUUID()});
  expect(lookup.status).toBe(200);
  expect(lookup.body.accountId).toBe(accountId);
  expect(lookup.body.profile.name).toBe("CI Superlote24 empresa isolada");
  expect(lookup.body.profile.email).toBe("ci@example.invalid");

  const updatePayload={...base,accountId,requestId:randomUUID(),
    changes:{email:"after-ci@example.invalid",officePhone:"+5511999999999"}};
  const updated=await signed(NEXTCRM_ACCOUNT_UPDATE_PATH,updatePayload);
  expect(updated.status).toBe(200);
  const repeatedUpdate=await signed(NEXTCRM_ACCOUNT_UPDATE_PATH,updatePayload);
  expect(repeatedUpdate.status).toBe(200);
  const fresh=await signed(NEXTCRM_ACCOUNT_LOOKUP_PATH,{...base,requestId:randomUUID()});
  expect(fresh.body.profile.email).toBe("after-ci@example.invalid");
  expect(fresh.body.profile.officePhone).toBe("+5511999999999");
  const persisted=await prismaBase.crm_Accounts.findUnique({where:{id:accountId}});
  expect(persisted?.email).toBe("after-ci@example.invalid");

  expect((await signed(NEXTCRM_ACCOUNT_LOOKUP_PATH,{...base,subjectId:outsiderId})).status).toBe(404);
  expect((await signed(NEXTCRM_ACCOUNT_UPDATE_PATH,{...updatePayload,subjectId:outsiderId})).status).toBe(404);
  expect((await signed(NEXTCRM_ACCOUNT_LOOKUP_PATH,{...base,tenantKey:"other-tenant"})).status).toBe(404);
  expect((await signed(NEXTCRM_ACCOUNT_UPDATE_PATH,{...updatePayload,accountId:randomUUID()})).status).toBe(404);
  expect((await signed(NEXTCRM_ACCOUNT_LOOKUP_PATH,base,true)).status).toBe(401);
  expect((await signed(NEXTCRM_ACCOUNT_UPDATE_PATH,{...updatePayload,changes:{status:"Inactive"}})).status).toBe(404);
  await prismaBase.users.update({where:{id:subjectId},data:{banned:true}});
  expect((await signed(NEXTCRM_ACCOUNT_LOOKUP_PATH,base)).status).toBe(404);
});


it("S30 two independently owned CRM account scopes deny every cross-owner lookup and update",async()=>{
  const owners=[randomUUID(),randomUUID()];
  const clients=[randomUUID(),randomUUID()];
  const accounts:string[]=[];
  await prismaBase.users.createMany({data:owners.map((id,i)=>({
    id,email:"s30-independent-"+i+"-"+id+"@example.invalid",
    role:"user",userStatus:"ACTIVE",password:null,emailVerified:false,
  }))});
  try{
    for(let i=0;i<2;i++){
      const result=await signed(NEXTCRM_ACCOUNT_CREATE_PATH,{
        subjectId:owners[i],erpClientId:clients[i],tenantKey,
        requestId:randomUUID(),name:"S30 isolated account "+i,changes:{},
      });
      expect(result.status).toBe(201);
      expect(result.body.created).toBe(true);
      accounts.push(String(result.body.accountId));
    }
    expect(accounts[0]).not.toBe(accounts[1]);
    for(let i=0;i<2;i++){
      const other=i===0?1:0;
      const own=await signed(NEXTCRM_ACCOUNT_LOOKUP_PATH,{
        subjectId:owners[i],erpClientId:clients[i],tenantKey,requestId:randomUUID(),
      });
      expect(own.status).toBe(200);
      expect(own.body.accountId).toBe(accounts[i]);
      const crossRead=await signed(NEXTCRM_ACCOUNT_LOOKUP_PATH,{
        subjectId:owners[i],erpClientId:clients[other],tenantKey,requestId:randomUUID(),
      });
      expect(crossRead.status).toBe(404);
      const crossWrite=await signed(NEXTCRM_ACCOUNT_UPDATE_PATH,{
        subjectId:owners[i],erpClientId:clients[other],accountId:accounts[other],
        tenantKey,requestId:randomUUID(),changes:{website:"https://denied.invalid"},
      });
      expect(crossWrite.status).toBe(404);
      const ownAgain=await signed(NEXTCRM_ACCOUNT_LOOKUP_PATH,{
        subjectId:owners[other],erpClientId:clients[other],
        tenantKey,requestId:randomUUID(),
      });
      expect(ownAgain.status).toBe(200);
      expect(ownAgain.body.profile.website).not.toBe("https://denied.invalid");
    }
    // This proves real NextCRM user ACL and account ownership in an ephemeral
    // PostgreSQL, NOT the full ERP-to-CRM two-tenant HML acceptance.
    expect(await prismaBase.crm_Accounts.count({
      where:{id:{in:accounts},deletedAt:null},
    })).toBe(2);
  }finally{
    await prismaBase.crm_Accounts.deleteMany({where:{id:{in:accounts}}}).catch(()=>{});
    await prismaBase.users.deleteMany({where:{id:{in:owners}}}).catch(()=>{});
  }
});


it("S30 different CRM principals cannot shadow one ERP client even under concurrent valid HMAC",async()=>{
  const owners=[randomUUID(),randomUUID()];
  const erpClientId=randomUUID(),concurrentClientId=randomUUID();
  await prismaBase.users.createMany({data:owners.map((id,i)=>({
    id,email:"s30-no-shadow-"+i+"-"+id+"@example.invalid",
    role:"user",userStatus:"ACTIVE",password:null,emailVerified:false,
  }))});
  const accountRefs=[erpClientId,concurrentClientId];
  const create=(subjectId:string,clientId:string)=>signed(NEXTCRM_ACCOUNT_CREATE_PATH,{
    subjectId,erpClientId:clientId,tenantKey,requestId:randomUUID(),
    name:"S30 tenant-bound account",changes:{},
  });
  try{
    const first=await create(owners[0],erpClientId);
    expect(first.status).toBe(201);
    const persisted=await prismaBase.crm_Accounts.findUnique({where:{id:String(first.body.accountId)}});
    expect(persisted?.createdBy).toBe(owners[0]);
    const replay=await create(owners[0],erpClientId);
    expect(replay.status).toBe(200);
    expect(replay.body.accountId).toBe(first.body.accountId);
    const foreign=await create(owners[1],erpClientId);
    expect(foreign.status).toBe(404);
    expect(foreign.body.authorized).toBe(false);
    expect(await prismaBase.crm_Accounts.count({where:{external_ref:erpClientId}})).toBe(1);
    // Even two simultaneous requests for the same global ERP ID must not
    // create two different CRM accounts under different user scopes.
    const races=await Promise.all(owners.map(subjectId=>create(subjectId,concurrentClientId)));
    expect(races.map(x=>x.status).sort()).toEqual([201,404]);
    expect(await prismaBase.crm_Accounts.count({
      where:{external_ref:concurrentClientId},
    })).toBe(1);
    const ownerB=await signed(NEXTCRM_ACCOUNT_LOOKUP_PATH,{
      subjectId:owners[1],erpClientId,tenantKey,requestId:randomUUID(),
    });
    expect(ownerB.status).toBe(404);
  }finally{
    await prismaBase.crm_Accounts.deleteMany({
      where:{external_ref:{in:accountRefs}},
    }).catch(()=>{});
    await prismaBase.users.deleteMany({where:{id:{in:owners}}}).catch(()=>{});
  }
});

it("S30 real Prisma refuses an unlisted NextCRM principal even with valid HMAC",async()=>{
  const [tenantA,tenantB,unauthorizedTenant]=[randomUUID(),randomUUID(),randomUUID()];
  const names=[
    "RAILWAY_ENVIRONMENT_NAME","CISNE_HML_RELEASE_CHANNEL",
    "CISNE_HML_NEXTCRM_ISOLATED_TENANTS_CONFIRM",
    "CISNE_HML_NEXTCRM_ISOLATED_TENANT_IDS",
  ] as const;
  const previous=Object.fromEntries(names.map(name=>[name,process.env[name]]));
  const principalEmail=(id:string)=>"cisne-s30-hml-tenant-"+id+"@invalid.example";
  const call=async(id:string,tampered=false)=>{
    const body=JSON.stringify({tenantKey,requestId:randomUUID(),
      purpose:"cisne-s30-hml-isolated-tenant",erpTenantId:id});
    const proof=signBridgeRequestForPath(secret,body,NEXTCRM_HML_SERVICE_IDENTITY_PATH);
    const req=new NextRequest("http://localhost"+NEXTCRM_HML_SERVICE_IDENTITY_PATH,{
      method:"POST",headers:{"content-type":"application/json",
        "x-cisne-bridge-timestamp":proof.timestamp,
        "x-cisne-bridge-nonce":proof.nonce,
        "x-cisne-bridge-signature":tampered?"v1="+"0".repeat(64):proof.signature,
      },body,
    });
    const response=await provisionTenantPrincipal(req);
    const text=await response.text();
    // The HML handler signs each business decision; the disabled production
    // endpoint intentionally returns an empty, unsigned 404 before parsing.
    if(response.status!==401&&process.env.RAILWAY_ENVIRONMENT_NAME==="homologation"){
      expect(verifyBridgeResponseForPath(secret,text,response.status,proof,
        response.headers.get("x-cisne-bridge-response-signature")??"",
        NEXTCRM_HML_SERVICE_IDENTITY_PATH)).toBe(true);
    }
    return {status:response.status,body:text?JSON.parse(text):null};
  };
  try{
    process.env.RAILWAY_ENVIRONMENT_NAME="homologation";
    process.env.CISNE_HML_RELEASE_CHANNEL="superlote28";
    process.env.CISNE_HML_NEXTCRM_ISOLATED_TENANTS_CONFIRM="HML_ONLY_NEXTCRM_TENANT_IDENTITY_V1";
    process.env.CISNE_HML_NEXTCRM_ISOLATED_TENANT_IDS=tenantA+","+tenantB;
    const unauthorized=await call(unauthorizedTenant);
    expect(unauthorized.status).toBe(404);
    expect(unauthorized.body.authorized).toBe(false);
    expect(await prismaBase.users.count({where:{email:principalEmail(unauthorizedTenant)}})).toBe(0);
    const first=await call(tenantA),second=await call(tenantB);
    expect(first.status).toBe(200);
    expect(second.status).toBe(200);
    expect(first.body.authorized).toBe(true);
    expect(second.body.authorized).toBe(true);
    expect(first.body.serviceSubjectId).not.toBe(second.body.serviceSubjectId);
    expect((await call(tenantA)).body.serviceSubjectId).toBe(first.body.serviceSubjectId);
    process.env.CISNE_HML_NEXTCRM_ISOLATED_TENANT_IDS=tenantA+","+tenantA;
    expect((await call(tenantA)).status).toBe(404);
    process.env.CISNE_HML_NEXTCRM_ISOLATED_TENANT_IDS="";
    expect((await call(tenantA)).status).toBe(404);
    process.env.CISNE_HML_NEXTCRM_ISOLATED_TENANT_IDS=tenantA+","+tenantB;
    expect((await call(tenantA,true)).status).toBe(401);
    process.env.RAILWAY_ENVIRONMENT_NAME="production";
    expect((await call(tenantA)).status).toBe(404);
  }finally{
    await prismaBase.users.deleteMany({where:{
      email:{in:[tenantA,tenantB].map(principalEmail)},
    }}).catch(()=>{});
    for(const name of names){
      if(previous[name]===undefined)delete process.env[name];
      else process.env[name]=previous[name];
    }
  }
});
