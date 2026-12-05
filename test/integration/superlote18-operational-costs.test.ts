import test,{after} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {Pool} from 'pg';
import {closeDatabase} from '../../db/raw';
import {setTestIdentity} from '../../lib/api/test-identity.mjs';
import {POST as rentalCommand} from '../../app/api/rentals/route';
import {POST as inspect} from '../../app/api/rentals/inspections/route';
import {POST as transportCommand} from '../../app/api/transport/route';
import {POST as occurrence} from '../../app/api/transport/occurrences/route';
import {POST as osCommand} from '../../app/api/commands/route';
import {POST as centerCommand} from '../../app/api/accounting/cost-centers/route';
import {POST as costCommand,GET as costList} from '../../app/api/accounting/operational-costs/route';
import {POST as journalCommand} from '../../app/api/accounting/journals/route';
import {GET as chain} from '../../app/api/enterprise/operational-chain/route';
if(process.env.NODE_ENV!=='test'||!process.env.DATABASE_URL)
 throw Error('SUPERLOTE18_OPERATIONS_TEST_REQUIRES_DISPOSABLE_POSTGRES');
if(!['localhost','127.0.0.1','::1'].includes(new URL(process.env.DATABASE_URL).hostname))
 throw Error('SUPERLOTE18_SHARED_DATABASE_FORBIDDEN');
const pool=new Pool({connectionString:process.env.DATABASE_URL});
after(async()=>{await pool.end();await closeDatabase();});
const owner=randomUUID(),other=randomUUID(),now=new Date().toISOString();
const send=(path:string,body:unknown,handler:(request:Request)=>Promise<Response>,actor=owner)=>
 handler(setTestIdentity(new Request('http://localhost'+path,{method:'POST',
  headers:{'content-type':'application/json'},body:JSON.stringify(body)}),actor));
const os=(data:unknown)=>send('/api/commands',data,osCommand);
const rental=(data:unknown)=>send('/api/rentals',data,rentalCommand);
const rentalInspection=(data:unknown,actor=owner)=>send('/api/rentals/inspections',data,inspect,actor);
const transport=(data:unknown)=>send('/api/transport',data,transportCommand);
const event=(data:unknown)=>send('/api/transport/occurrences',data,occurrence);
const cost=(data:unknown,actor=owner)=>send('/api/accounting/operational-costs',data,costCommand,actor);
async function center(){
 const id=randomUUID(),result=await send('/api/accounting/cost-centers',{
  action:'create',key:randomUUID(),id,code:'CTR-'+id.slice(0,8),name:'Centro de custo de execução'},centerCommand);
 assert.equal(result.status,201,JSON.stringify(await result.clone().json()));
 return id;
}
test('rental delivery/return inspections and real cost attribution link to a posted balanced journal',async()=>{
 const client=randomUUID(),proposal=randomUUID(),contract=randomUUID(),order=randomUUID(),
 asset=randomUUID(),rentalId=randomUUID(),allocationId=randomUUID();
 await pool.query(`INSERT INTO clients(id,owner_id,legal_name,status,created_at,updated_at)
 VALUES($1,$2,'Cliente E18 Locação','active',$3,$3)`,[client,owner,now]);
 await pool.query(`INSERT INTO proposals(id,owner_id,client_id,title,scope,valid_until,status,total,created_at,updated_at)
 VALUES($1,$2,$3,'Proposta E18','Locação conferida','2097-12-31','accepted',500000,$4,$4)`,
 [proposal,owner,client,now]);
 await pool.query(`INSERT INTO contracts(id,owner_id,client_id,proposal_id,reference,scope,starts_on,status,signed_reference,created_at,updated_at)
 VALUES($1,$2,$3,$4,'CONTRATO-E18','Locação conferida','2097-01-01','active','ASSINADO-E18',$5,$5)`,
 [contract,owner,client,proposal,now]);
 await pool.query(`INSERT INTO service_orders(id,owner_id,contract_id,client_id,title,client,category,description,status,created_at)
 VALUES($1,$2,$3,$4,'OS E18 Locação','Cliente E18','Locação','Equipamento locado','authorized',$5)`,
 [order,owner,contract,client,now]);
 await pool.query(`INSERT INTO assets(id,owner_id,code,name,kind,status,created_at,updated_at)
 VALUES($1,$2,$3,'Equipamento E18','equipment','active',$4,$4)`,
 [asset,owner,'EQUIP-'+asset.slice(0,8),now]);
 const reserve={action:'reserve',key:randomUUID(),id:rentalId,allocationId,contractId:contract,
  orderId:order,assetId:asset,startsAt:'2097-01-05T12:00:00.000Z',
  endsAt:'2097-01-08T12:00:00.000Z',hourlyRateScaled:50000};
 assert.equal((await rental(reserve)).status,201);
 assert.equal((await os({command:'start',id:order,key:randomUUID(),version:1})).status,201);
 assert.equal((await rental({action:'deliver',key:randomUUID(),id:rentalId,expectedVersion:1,meterMilli:12500})).status,200);
 const delivery={key:randomUUID(),rentalId,expectedRentalVersion:2,stage:'delivery',
  condition:'good',notes:'Equipamento entregue em plenas condições',damageEstimateScaled:0};
 assert.equal((await rentalInspection(delivery)).status,201);
 assert.equal((await rentalInspection(delivery)).status,200);
 assert.equal((await rental({action:'return',key:randomUUID(),id:rentalId,expectedVersion:2,meterMilli:15500})).status,200);
 const returned={key:randomUUID(),rentalId,expectedRentalVersion:3,stage:'return',
  condition:'damaged',notes:'Avarias identificadas no recebimento final',damageEstimateScaled:12000};
 assert.equal((await rentalInspection(returned)).status,201);
 assert.equal((await rentalInspection({...returned,key:randomUUID()})).status,409);
 assert.equal((await rentalInspection({...returned,key:randomUUID()},other)).status,404);
 const centerId=await center(),key=randomUUID(),allocation={action:'allocate',key,sourceKind:'rental',
  sourceId:rentalId,costCenterId:centerId,effectiveOn:'2097-01-08'};
 const posted=await cost(allocation);
 const postedBody=await posted.json() as {resource:{amountScaled:string}};
 assert.equal(posted.status,201,JSON.stringify(postedBody));
 assert.equal((await cost(allocation)).status,200);
 assert.equal((await cost({...allocation,key:randomUUID()})).status,409);
 const a=randomUUID(),b=randomUUID(),journal=randomUUID();
 await pool.query(`INSERT INTO chart_accounts(id,code,name,type,created_at,actor_id,request_hash)
 VALUES($1,$1,'Custo operacional E18','expense',$3,$4,'e18'),
       ($2,$2,'Contra custo E18','liability',$3,$4,'e18')`,[a,b,now,owner]);
 const debit=postedBody;
 assert.equal(debit.resource.amountScaled,'150000');
 const entry=await send('/api/accounting/journals',{id:journal,effectiveDate:'2097-01-08',
  sourceReference:'E18-LOC-'+rentalId,description:'Apropriação contábil da locação E18',
  lines:[{id:randomUUID(),accountId:a,costCenterId:centerId,debit:'150000',credit:'0'},
   {id:randomUUID(),accountId:b,debit:'0',credit:'150000'}]},journalCommand);
 assert.equal(entry.status,201,JSON.stringify(await entry.clone().json()));
 const linked=await cost({action:'linkJournal',key:randomUUID(),allocationId:key,journalId:journal});
 assert.equal(linked.status,200,JSON.stringify(await linked.clone().json()));
 assert.equal((await cost({action:'reverse',key:randomUUID(),allocationId:key,effectiveOn:'2097-01-09',
  reason:'Estorno sem retificação do diário'})).status,409);
 const portfolio=await costList(setTestIdentity(new Request('http://localhost/api/accounting/operational-costs'),owner));
 const items=(await portfolio.json()) as {items:Array<{journalId:string;amountScaled:string}>};
 assert.equal(items.items.find(x=>x.journalId===journal)?.amountScaled,'150000');
});
test('transport events and real mileage cost persist, then reverse without inventing a GL fact',async()=>{
 const order=randomUUID(),vehicle=randomUUID(),driver=randomUUID(),job=randomUUID();
 await pool.query(`INSERT INTO service_orders(id,owner_id,title,client,category,description,status,created_at)
 VALUES($1,$2,'OS E18 Transporte','Cliente E18','Transporte','Viagem registrada','authorized',$3)`,
 [order,owner,now]);
 await pool.query(`INSERT INTO assets(id,owner_id,code,name,kind,status,created_at,updated_at)
 VALUES($1,$2,$3,'Veículo E18','vehicle','active',$4,$4)`,
 [vehicle,owner,'VEI-'+vehicle.slice(0,8),now]);
 await pool.query(`INSERT INTO professionals(id,owner_id,name,registration,specialty,department,status,created_at,updated_at)
 VALUES($1,$2,'Motorista E18',$3,'Transporte','Operações','active',$4,$4)`,
 [driver,owner,'MOT-'+driver.slice(0,8),now]);
 const schedule={action:'schedule',key:randomUUID(),id:job,orderId:order,vehicleId:vehicle,driverId:driver,
  vehicleAllocationId:randomUUID(),driverAllocationId:randomUUID(),origin:'Porto Velho',
  destination:'Ariquemes',plannedStartAt:'2097-02-01T10:00:00Z',plannedEndAt:'2097-02-02T10:00:00Z',
  costPerKmScaled:85000};
 const sched=await transport(schedule);
 assert.equal(sched.status,201,JSON.stringify(await sched.clone().json()));
 const incident={key:randomUUID(),transportId:job,expectedVersion:1,kind:'delay',
  severity:'high',description:'Atraso logístico por bloqueio da via',estimatedCostScaled:20000};
 assert.equal((await event(incident)).status,201);
 assert.equal((await event(incident)).status,200);
 assert.equal((await os({command:'start',id:order,key:randomUUID(),version:1})).status,201);
 assert.equal((await transport({action:'depart',key:randomUUID(),id:job,expectedVersion:1,odometerMilli:100000})).status,200);
 assert.equal((await transport({action:'arrive',key:randomUUID(),id:job,expectedVersion:2,odometerMilli:115000})).status,200);
 const centerId=await center(),key=randomUUID();
 const posted=await cost({action:'allocate',key,sourceKind:'transport',sourceId:job,
  costCenterId:centerId,effectiveOn:'2097-02-02'});
 assert.equal(posted.status,201,JSON.stringify(await posted.clone().json()));
 assert.equal(((await posted.json()) as {resource:{amountScaled:string}}).resource.amountScaled,'1275000');
 const reversed=await cost({action:'reverse',key:randomUUID(),allocationId:key,
  effectiveOn:'2097-02-03',reason:'Correção contábil da apropriação'});
 assert.equal(reversed.status,200,JSON.stringify(await reversed.clone().json()));
 const chainResponse=await chain(setTestIdentity(new Request(
  'http://localhost/api/enterprise/operational-chain?orderId='+order),owner));
 assert.equal(chainResponse.status,200,JSON.stringify(await chainResponse.clone().json()));
 const dossier=(await chainResponse.json()) as {items:Array<{transports:number;transportOccurrences:number;
  allocatedOperationalCostScaled:string}>};
 assert.equal(dossier.items[0].transports,1);
 assert.equal(dossier.items[0].transportOccurrences,1);
 assert.equal(dossier.items[0].allocatedOperationalCostScaled,'0');
 assert.equal((await pool.query('SELECT COUNT(*)::int n FROM transport_occurrences WHERE transport_id=$1',
 [job])).rows[0].n,1);
});
