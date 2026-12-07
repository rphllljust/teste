import {test,expect} from 'playwright/test';
import {randomUUID} from 'node:crypto';
import {mkdir,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
const base='https://cisne-erp-hml-homologation.up.railway.app';
const expected=process.env.CISNE_HML_APP_SHA||'';
const dir=process.env.CISNE_HML_EVIDENCE_DIR||'./evidence';
const evidence=[];
test.use({trace:'off',video:'off',screenshot:'off'});
test.afterAll(async()=>{await mkdir(dir,{recursive:true});await writeFile(join(dir,'evidence.json'),JSON.stringify(evidence,null,2));});
const date=(days)=>new Date(Date.now()+days*86400000).toISOString().slice(0,10);
const mark=(step,status,details)=>evidence.push({step,status,details,sha:expected,environment:'homologation',at:new Date().toISOString()});
async function post(ctx,path,data,label,status=201){
 const r=await ctx.request.post(base+path,{headers:{Origin:base},data,timeout:35000});
 mark(label,r.status()===status?'PASS':'FAIL',{expectedHttp:status,actualHttp:r.status()});
 expect(r.status(),label+' failed').toBe(status);
 return r.json();
}
async function login(ctx){
 const r=await ctx.request.get(base+'/api/health/ready',{timeout:20000});
 expect(r.status()).toBe(200);
 const h=await r.json();expect(h.ready).toBe(true);expect(h.deploymentSha).toBe(expected);
 const info=await ctx.request.get(base+'/api/auth/staging-login');expect(info.status()).toBe(200);
 const auth=await info.json();
 const pass=process.env.CISNE_HML_OWNER_B_PASSPHRASE||process.env.CISNE_HML_LOGIN_PASSPHRASE||'';
 expect(pass.length).toBeGreaterThanOrEqual(auth.authMode==='individual'?32:24);
 const body=['individual','named_shared'].includes(auth.authMode)?{login:process.env.CISNE_HML_OWNER_B_LOGIN||'rafael',passphrase:pass}:{passphrase:pass};
 const s=await ctx.request.post(base+'/api/auth/staging-login',{headers:{Origin:base},data:body});
 expect(s.status()).toBe(200);expect((await s.json()).authenticated).toBe(true);
 mark('HML-RUNTIME-SESSION','PASS',{deploymentSha:expected,authMode:auth.authMode});
}
test('REL-06 gap | real OS execution, measurement, invoice, receivable and settlement',async({browser})=>{
 test.setTimeout(9*60*1000);
 const ctx=await browser.newContext();
 try{
  await login(ctx);
  const clientId=randomUUID(),proposalId=randomUUID(),contractId=randomUUID(),orderId=randomUUID(),tag=orderId.slice(0,8);
  const create=await post(ctx,'/api/clients',{id:clientId,data:{legalName:'CISNE S30 OPERACIONAL '+tag,tradeName:null,document:null,email:null,phone:null}},'PRECONDITION-CLIENT');
  expect(create.resource.id).toBe(clientId);
  await post(ctx,'/api/proposals',{id:proposalId,clientId,clientVersion:1,data:{title:'PROPOSTA S30 '+tag,scope:'Execucao sintetica de servico de campo',validUntil:date(50),lines:[{description:'Servicos de campo',unit:'un',quantity:'1',unitPrice:'125.00'}]}},'PRECONDITION-PROPOSAL');
  const issued=await post(ctx,'/api/proposals/'+proposalId+'/commands',{key:randomUUID(),version:1,command:'issue'},'PRECONDITION-ISSUED',200);expect(issued.state).toBe('issued');
  const accepted=await post(ctx,'/api/proposals/'+proposalId+'/commands',{key:randomUUID(),version:2,command:'accept',reference:'ACEITE S30 '+tag},'PRECONDITION-ACCEPTED',200);expect(accepted.state).toBe('accepted');
  await post(ctx,'/api/contracts',{id:contractId,proposalId,proposalVersion:3,purchaseOrderId:null,reference:'CONTRATO S30 '+tag,terms:{scope:'Servico sintetico',startsOn:date(-1),endsOn:null}},'PRECONDITION-CONTRACT');
  const contract=await post(ctx,'/api/contracts/'+contractId+'/commands',{key:randomUUID(),version:1,command:'activate',signedReference:'ACEITE FORMAL S30 '+tag},'PRECONDITION-ACTIVATE',200);expect(contract.state).toBe('active');
  await post(ctx,'/api/orders',{id:orderId,title:'OS S30 EXECUCAO '+tag,category:'Serviços',description:'Jornada operacional sintetica',dueDate:null,clientId,clientVersion:1,contractId,contractVersion:2},'PRECONDITION-ORDER');
  let version=1;
  for(const command of ['authorize','start']){
   const r=await post(ctx,'/api/commands',{id:orderId,version,key:randomUUID(),command},'REL-06-OS-'+command.toUpperCase());
   expect(r.resource.rowVersion).toBe(version+1);version++;
  }
  const executionId=randomUUID();
  const execution=await post(ctx,'/api/orders/'+orderId+'/execution',{command:'report',key:executionId,version,resourceKind:'labor',description:'Execucao sintetica real de campo',quantity:'2',unit:'h',resourceReference:'S30-HML-HOURS',effectiveDate:date(0),reference:'S30 E2E '+tag},'REL-06-EXECUTION-POST');
  expect(execution.resource.id).toBe(executionId);
  const complete=await post(ctx,'/api/commands',{id:orderId,version,key:randomUUID(),command:'complete'},'REL-06-OS-COMPLETE');
  version++;expect(complete.resource.rowVersion).toBe(version);
  const measurement=await post(ctx,'/api/commands',{id:orderId,version,key:randomUUID(),command:'measure',description:'Medicao sintetica vinculada ao apontamento',amount:'125,00',evidenceIds:[executionId]},'REL-06-MEASUREMENT-POST');
  const measurementId=measurement.resource.id;expect(measurement.resource.rowVersion).toBe(1);
  const approved=await post(ctx,'/api/commands',{id:measurementId,version:1,key:randomUUID(),command:'approve_measurement'},'REL-06-MEASUREMENT-APPROVE');
  expect(approved.resource.rowVersion).toBe(2);
  const billKey=randomUUID();
  const billed=await post(ctx,'/api/finance/billing',{measurementId,dueDate:date(30),commandKey:billKey,expectedVersion:2},'REL-06-INVOICE-AND-RECEIVABLE');
  const {invoiceId,receivableId,amount}=billed.resource;
  expect(invoiceId).toMatch(/^[0-9a-f-]{36}$/i);expect(receivableId).toMatch(/^[0-9a-f-]{36}$/i);
  const lookup=await ctx.request.get(base+'/api/finance/billing?commandKey='+billKey);
  expect(lookup.status()).toBe(200);expect((await lookup.json()).resource.invoiceId).toBe(invoiceId);
  const settle=await post(ctx,'/api/finance/receivables/settlements',{receivableId,amount:String(amount),effectiveDate:date(0),reference:'RECEBIMENTO SINTETICO S30 '+tag,commandKey:randomUUID()},'REL-06-RECEIVABLE-SETTLEMENT');
  expect(settle.ok).toBe(true);
  const order=await ctx.request.get(base+'/api/orders/'+orderId);expect(order.status()).toBe(200);
  const dto=(await order.json()).order;
  expect(dto.relations.clientId).toBe(clientId);expect(dto.relations.contractId).toBe(contractId);
  expect(dto.relations.measurements).toBeGreaterThanOrEqual(1);
  expect(dto.relations.invoices).toBeGreaterThanOrEqual(1);
  expect(dto.relations.receivables).toBeGreaterThanOrEqual(1);
  mark('REL-06-PARTIAL-CHAIN','PASS',{clientId,proposalId,contractId,orderId,executionId,measurementId,invoiceId,receivableId,amountScaled:String(amount),realPostgresql:true,scope:'field execution → measurement → invoicing → receivable settlement',remaining:'REL-06 full business journey still needs solicitation, all modules and external fiscal verification'});
 }finally{await ctx.close();}
});
