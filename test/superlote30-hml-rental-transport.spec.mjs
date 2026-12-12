import {test,expect} from 'playwright/test';
import {randomUUID} from 'node:crypto';
import {mkdir,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
const base='https://cisne-erp-hml-homologation.up.railway.app';
const sha=process.env.CISNE_HML_APP_SHA||'';
const dir=process.env.CISNE_HML_EVIDENCE_DIR||'./evidence';
const proof=[],uid=()=>randomUUID();
const date=(d)=>new Date(Date.now()+d*86400000).toISOString().slice(0,10);
const time=(d)=>new Date(Date.now()+d*86400000).toISOString();
const log=(id,value)=>proof.push({id,sha,environment:'homologation',value,at:new Date().toISOString()});
test.use({trace:'off',video:'off',screenshot:'off'});
test.afterAll(async()=>{await mkdir(dir,{recursive:true});await writeFile(join(dir,'evidence.json'),JSON.stringify(proof,null,2));});
async function login(ctx,owner){
 const health=await ctx.request.get(base+'/api/health/ready',{timeout:20000});
 expect(health.status()).toBe(200);expect((await health.json()).deploymentSha).toBe(sha);
 const auth=await ctx.request.get(base+'/api/auth/staging-login');
 expect(auth.status()).toBe(200);const mode=(await auth.json()).authMode;
 const pass=process.env['CISNE_HML_OWNER_'+owner+'_PASSPHRASE']||process.env.CISNE_HML_LOGIN_PASSPHRASE||'';
 expect(pass.length).toBeGreaterThanOrEqual(mode==='individual'?32:24);
 const payload=['individual','named_shared'].includes(mode)
 ?{login:process.env['CISNE_HML_OWNER_'+owner+'_LOGIN']||(owner==='A'?'abrahim':'rafael'),passphrase:pass}
 :{passphrase:pass};
 const signed=await ctx.request.post(base+'/api/auth/staging-login',{headers:{Origin:base},data:payload});
 expect(signed.status()).toBe(200);expect((await signed.json()).authenticated).toBe(true);
}
async function post(ctx,path,data,status){
 const response=await ctx.request.post(base+path,{headers:{Origin:base},data,timeout:35000});
 expect(response.status(),path+' HTTP '+response.status()).toBe(status);
 return response.json();
}
async function raw(ctx,path,data,status){
 const r=await ctx.request.post(base+path,{headers:{Origin:base},data,timeout:35000});
 expect(r.status(),path+' HTTP '+r.status()).toBe(status);
 return status<400?r.json():null;
}
async function client(ctx,label){
 const id=uid(),tag=id.slice(0,8);
 const c=await post(ctx,'/api/clients',{
  id,data:{legalName:'CISNE HML '+label+' '+tag,tradeName:null,document:null,email:null,phone:null}
 },201);
 expect(c.resource.id).toBe(id);
 return {id,tag};
}
async function order(ctx,clientId,tag,category,contractId,contractVersion){
 const id=uid(),data={id,title:category+' HML '+tag,category,
  description:'Jornada sintetica HML '+category,dueDate:null,clientId,clientVersion:1};
 if(contractId){data.contractId=contractId;data.contractVersion=contractVersion;}
 await post(ctx,'/api/orders',data,201);
 await post(ctx,'/api/commands',{id,version:1,key:uid(),command:'authorize'},201);
 return id;
}
async function measure(ctx,id,executionId,amount){
 const result=await post(ctx,'/api/orders/'+id+'/measurements',{
  key:uid(),executionId,description:'Medição sintética vinculada à execução final',
  amount
 },201);
 expect(result.resource.executionId).toBe(executionId);
 const list=await ctx.request.get(base+'/api/orders/'+id+'/measurements');
 expect(list.status()).toBe(200);
 expect((await list.json()).items.some(x=>x.executionId===executionId)).toBe(true);
 return result.resource.id;
}

test('RENT-HML | signed owner B contract, asset reservation, delivery, return, measurement and owner ACL',async({browser})=>{
 test.setTimeout(5*60*1000);
 const b=await browser.newContext(),a=await browser.newContext();
 try{
  await login(b,'B');await login(a,'A');
  const c=await client(b,'RENTAL'),proposalId=uid(),contractId=uid();
  const proposal=await post(b,'/api/proposals',{id:proposalId,clientId:c.id,clientVersion:1,
   data:{title:'HML LOCACAO '+c.tag,scope:'Locacao sintetica de equipamento',
    validUntil:date(30),lines:[{description:'Locacao',unit:'un',quantity:'1',unitPrice:'90.00'}]}},201);
  expect(proposal.resource.id).toBe(proposalId);
  await post(b,'/api/proposals/'+proposalId+'/commands',{key:uid(),version:1,command:'issue'},200);
  await post(b,'/api/proposals/'+proposalId+'/commands',{key:uid(),version:2,command:'accept',reference:'HML RENT '+c.tag},200);
  await post(b,'/api/contracts',{id:contractId,proposalId,proposalVersion:3,purchaseOrderId:null,
   reference:'HML RENT CONTRACT '+c.tag,terms:{scope:'Locacao de equipamento',startsOn:date(0),endsOn:null}},201);
  await post(b,'/api/contracts/'+contractId+'/commands',{key:uid(),version:1,command:'activate',
   signedReference:'HML SIGNED RENT '+c.tag},200);
  const orderId=await order(b,c.id,c.tag,'Locação',contractId,2);
  const assetId=uid(),rentalId=uid(),allocationId=uid();
  await post(b,'/api/assets',{id:assetId,data:{
   code:'S30RENT'+c.tag,name:'HML RENT EQUIPMENT '+c.tag,kind:'equipment',
   location:null,responsible:null,hourlyCost:20000}},201);
  const reserve={action:'reserve',key:uid(),id:rentalId,allocationId,
   contractId,orderId,assetId,startsAt:time(1),endsAt:time(3),hourlyRateScaled:50000};
  const created=await post(b,'/api/rentals',reserve,201);
  expect(created.resource.status).toBe('reserved');
  const replay=await post(b,'/api/rentals',reserve,201);
  expect(replay.replayed).toBe(true);
  await raw(b,'/api/rentals',{...reserve,key:uid(),id:uid(),allocationId:uid()},409);
  await raw(a,'/api/rentals',{...reserve,key:uid(),id:uid(),allocationId:uid()},404);
  const started=await post(b,'/api/commands',{id:orderId,version:2,key:uid(),command:'start'},201);
  expect(started.resource.rowVersion).toBe(3);
  const deliver={action:'deliver',key:uid(),id:rentalId,expectedVersion:1,meterMilli:12500};
  const delivered=await post(b,'/api/rentals',deliver,200);
  expect(delivered.resource.status).toBe('delivered');
  await post(b,'/api/rentals',deliver,200);
  const returned=await post(b,'/api/rentals',{action:'return',key:uid(),id:rentalId,
   expectedVersion:2,meterMilli:15500},200);
  expect(returned.resource.status).toBe('returned');
  expect(returned.usageQuantityScaled).toBe('3000000');
  await post(b,'/api/commands',{id:orderId,version:3,key:uid(),command:'complete'},201);
  const measurementId=await measure(b,orderId,returned.executionEntryId,'150,0000');
  const list=await b.request.get(base+'/api/rentals');
  expect(list.status()).toBe(200);
  expect((await list.json()).items.some(x=>x.id===rentalId&&x.status==='returned'&&x.executionEntryId===returned.executionEntryId)).toBe(true);
  const foreign=await a.request.get(base+'/api/rentals');
  expect(foreign.status()).toBe(200);
  expect((await foreign.json()).items.some(x=>x.id===rentalId)).toBe(false);
  log('HML-RENTAL-OWNER-B',{clientId:c.id,contractId,orderId,assetId,rentalId,allocationId,
   measurementId,created201:true,replay201:true,overlap409:true,crossTenant404:true,
   delivery:true,returnUsageMilli:3000000,measurementPersisted:true});
 }finally{await b.close();await a.close();}
});

test('TRANSPORT-HML | signed owner A driver/vehicle, double reservation, mileage, measurement and owner ACL',async({browser})=>{
 test.setTimeout(5*60*1000);
 const a=await browser.newContext(),b=await browser.newContext();
 try{
  await login(a,'A');await login(b,'B');
  const c=await client(a,'TRANSPORT'),orderId=await order(a,c.id,c.tag,'Transporte');
  const vehicleId=uid(),driverId=uid(),transportId=uid(),vehicleAllocationId=uid(),driverAllocationId=uid();
  await post(a,'/api/assets',{id:vehicleId,data:{
   code:'S30TRUCK'+c.tag,name:'HML Vehicle '+c.tag,kind:'vehicle',
   location:null,responsible:null,hourlyCost:50000}},201);
  await post(a,'/api/professionals',{id:driverId,data:{
   name:'Motorista Ficticio '+c.tag,registration:'S30DRV'+c.tag,
   specialty:'Transporte',department:'Operacoes',phone:null,hourlyCost:10000}},201);
  const schedule={action:'schedule',key:uid(),id:transportId,orderId,vehicleId,driverId,
   vehicleAllocationId,driverAllocationId,origin:'Porto Velho',destination:'Ariquemes',
   plannedStartAt:time(1),plannedEndAt:time(2),costPerKmScaled:85000};
  const planned=await post(a,'/api/transport',schedule,201);
  expect(planned.resource.status).toBe('scheduled');
  const replay=await post(a,'/api/transport',schedule,201);
  expect(replay.replayed).toBe(true);
  await raw(a,'/api/transport',{...schedule,key:uid(),id:uid(),
   vehicleAllocationId:uid(),driverAllocationId:uid()},409);
  await raw(b,'/api/transport',{...schedule,key:uid(),id:uid(),
   vehicleAllocationId:uid(),driverAllocationId:uid()},404);
  await post(a,'/api/commands',{id:orderId,version:2,key:uid(),command:'start'},201);
  const depart={action:'depart',key:uid(),id:transportId,expectedVersion:1,odometerMilli:100000};
  const departed=await post(a,'/api/transport',depart,200);
  expect(departed.resource.status).toBe('in_transit');
  await post(a,'/api/transport',depart,200);
  const arrived=await post(a,'/api/transport',{action:'arrive',key:uid(),id:transportId,
   expectedVersion:2,odometerMilli:115000},200);
  expect(arrived.resource.status).toBe('completed');
  expect(arrived.quantityScaled).toBe('15000000');
  await post(a,'/api/commands',{id:orderId,version:3,key:uid(),command:'complete'},201);
  const measurementId=await measure(a,orderId,arrived.executionEntryId,'350,0000');
  const list=await a.request.get(base+'/api/transport');
  expect(list.status()).toBe(200);
  expect((await list.json()).items.some(x=>x.id===transportId&&x.status==='completed'&&x.executionEntryId===arrived.executionEntryId)).toBe(true);
  const foreign=await b.request.get(base+'/api/transport');
  expect(foreign.status()).toBe(200);
  expect((await foreign.json()).items.some(x=>x.id===transportId)).toBe(false);
  log('HML-TRANSPORT-OWNER-A',{clientId:c.id,orderId,vehicleId,driverId,transportId,
   vehicleAllocationId,driverAllocationId,measurementId,scheduled:true,replayed:true,
   doubleBooking409:true,crossTenant404:true,travelDistanceMilli:15000000,
   measurementPersisted:true,limit:'No automatic fiscal issuance'});
 }finally{await a.close();await b.close();}
});
