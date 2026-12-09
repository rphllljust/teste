import {test,expect} from 'playwright/test';
import {randomUUID} from 'node:crypto';
import {mkdir,writeFile} from 'node:fs/promises';
import {join} from 'node:path';

const base='https://cisne-erp-hml-homologation.up.railway.app';
const expectedSha=process.env.CISNE_HML_APP_SHA||'';
const proof=process.env.CISNE_HML_S30_SYNTHETIC_SESSION_CONFIRM||'';
const tenantIds=(process.env.CISNE_HML_NEXTCRM_ISOLATED_TENANT_IDS||'').split(',').map(x=>x.trim()).filter(Boolean);
const evidence=[];
const dir=process.env.CISNE_HML_EVIDENCE_DIR||'./evidence';

test.use({trace:'off',video:'off',screenshot:'off'});
test.afterAll(async()=>{await mkdir(dir,{recursive:true});await writeFile(join(dir,'evidence.json'),JSON.stringify(evidence,null,2));});

async function login(ctx,tenantId){
  const ready=await ctx.request.get(base+'/api/health/ready',{timeout:20000});
  expect(ready.status()).toBe(200);
  const release=await ready.json();
  expect(release.ready).toBe(true);
  expect(release.deploymentSha).toBe(expectedSha);
  const preflight=await ctx.request.get(base+'/api/auth/staging-login');
  expect(preflight.status()).toBe(200);
  const mode=await preflight.json();
  expect(mode.authMode).toMatch(/^(individual|named_shared|shared)$/);
  expect(mode.configured).toBe(true);
  expect(mode.syntheticOwnerLoginEnabled).toBe(true);
  const signed=await ctx.request.post(base+'/api/auth/staging-login',{
    headers:{Origin:base},
    data:{login:'s30-synthetic-owner',tenantId,proof},
    timeout:20000,
  });
  expect(signed.status()).toBe(200);
  expect((await signed.json()).authenticated).toBe(true);
}
async function post(ctx,path,data){
  return ctx.request.post(base+path,{headers:{Origin:base},data,timeout:30000});
}
async function deny(ctx,path){
  const r=await ctx.request.get(base+path,{timeout:20000});
  const status=r.status();
  if(![403,404].includes(status))
    throw new Error('CROSS_TENANT_ACCESS path='+path+' status='+status);
  return status;
}
function ids(tag){
  return {clientId:randomUUID(),proposalId:randomUUID(),contractId:randomUUID(),orderId:randomUUID(),tag};
}
async function createChain(ctx,x){
  const client=await post(ctx,'/api/clients',{id:x.clientId,data:{legalName:'S30 TENANT '+x.tag,tradeName:null,document:null,email:null,phone:null}});
  expect(client.status()).toBe(201);
  const proposal=await post(ctx,'/api/proposals',{id:x.proposalId,clientId:x.clientId,clientVersion:1,data:{
    title:'S30 PROPOSAL '+x.tag,scope:'Synthetic isolation proof',validUntil:new Date(Date.now()+86400000*30).toISOString().slice(0,10),
    lines:[{description:'Synthetic service',unit:'un',quantity:'1',unitPrice:'10.00'}],
  }});
  expect(proposal.status()).toBe(201);
  expect((await post(ctx,'/api/proposals/'+x.proposalId+'/commands',{key:randomUUID(),version:1,command:'issue'})).status()).toBe(200);
  expect((await post(ctx,'/api/proposals/'+x.proposalId+'/commands',{key:randomUUID(),version:2,command:'accept',reference:'S30 '+x.tag})).status()).toBe(200);
  const contract=await post(ctx,'/api/contracts',{id:x.contractId,proposalId:x.proposalId,proposalVersion:3,purchaseOrderId:null,reference:'S30 CONTRACT '+x.tag,terms:{scope:'Synthetic isolation proof',startsOn:new Date().toISOString().slice(0,10),endsOn:null}});
  expect(contract.status()).toBe(201);
  expect((await post(ctx,'/api/contracts/'+x.contractId+'/commands',{key:randomUUID(),version:1,command:'activate',signedReference:'S30 '+x.tag})).status()).toBe(200);
  const order=await post(ctx,'/api/orders',{id:x.orderId,title:'S30 ORDER '+x.tag,category:'Serviços',description:'Synthetic isolation proof',dueDate:null,clientId:x.clientId,clientVersion:1,contractId:x.contractId,contractVersion:2});
  expect(order.status()).toBe(201);
  return x;
}

test('S30 DOC-08 REL-10 | two real HML tenant contexts remain isolated across ERP resources',async({browser})=>{
  test.setTimeout(8*60*1000);
  expect(tenantIds).toHaveLength(2);
  const a=await browser.newContext(),b=await browser.newContext();
  try{
    await login(a,tenantIds[0]); await login(b,tenantIds[1]);
    const A=await createChain(a,ids('A-'+randomUUID().slice(0,8)));
    const B=await createChain(b,ids('B-'+randomUUID().slice(0,8)));
    for(const [ctx,foreign] of [[a,B],[b,A]]){
      const list=await ctx.request.get(base+'/api/clients');
      expect(list.status()).toBe(200);
      const items=(await list.json()).items||[];
      expect(items.some(x=>x.id===foreign.clientId)).toBe(false);
      const denied=[];
      for(const path of [
        '/api/clients/'+foreign.clientId,
        '/api/clients/'+foreign.clientId+'/nextcrm',
        '/api/clients/'+foreign.clientId+'/nextcrm/runs?erpEventId='+randomUUID()+'&runId='+randomUUID(),
        '/api/proposals/'+foreign.proposalId,
        '/api/contracts/'+foreign.contractId,
        '/api/orders/'+foreign.orderId,
        '/api/orders/'+foreign.orderId+'/documents/'+randomUUID()+'/file',
      ]) denied.push({path,status:await deny(ctx,path)});
      evidence.push({id:'DOC-08-REL-10',status:'PASS',applicationSha:expectedSha,environment:'homologation',
        tenantIsolation:'A<->B',ownResourceCreation:'PASS',foreignResourcesDenied:denied,
        tenantA:{clientId:A.clientId,proposalId:A.proposalId,contractId:A.contractId,orderId:A.orderId},
        tenantB:{clientId:B.clientId,proposalId:B.proposalId,contractId:B.contractId,orderId:B.orderId}});
    }
    const repeat=await a.request.get(base+'/api/clients');
    expect(repeat.status()).toBe(200);
  }finally{await a.close();await b.close();}
});
