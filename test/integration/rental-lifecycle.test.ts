import test,{after} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {Pool} from 'pg';
import {closeDatabase} from '../../db/raw';
import {setTestIdentity} from '../../lib/api/test-identity.mjs';
import {GET,POST} from '../../app/api/rentals/route';
import {POST as osCommand} from '../../app/api/commands/route';
import {POST as createMeasurement} from '../../app/api/orders/[id]/measurements/route';
if(process.env.NODE_ENV!=='test'||!process.env.DATABASE_URL)
 throw Error('RENTAL_LIFECYCLE_NEEDS_DISPOSABLE_POSTGRES');
if(!['localhost','127.0.0.1','::1'].includes(new URL(process.env.DATABASE_URL).hostname))
 throw Error('RENTAL_LIFECYCLE_SHARED_DB_FORBIDDEN');
const pool=new Pool({connectionString:process.env.DATABASE_URL});
after(async()=>{await pool.end();await closeDatabase();});
const actor=randomUUID(),foreign=randomUUID(),client=randomUUID(),proposal=randomUUID(),
 contract=randomUUID(),order=randomUUID(),asset=randomUUID(),rental=randomUUID(),alloc=randomUUID();
const send=(body:unknown,who=actor)=>POST(setTestIdentity(new Request('http://localhost/api/rentals',{
 method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)}),who));
const orderPost=(body:unknown)=>osCommand(setTestIdentity(new Request('http://localhost/api/commands',{
 method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)}),actor));
test('contract rental locks real asset; delivery, return, execution and OS measurement persist atomically',async()=>{
 assert.equal((await pool.query("SELECT id FROM _cisne_schema_migrations WHERE id='0044_rental_service_lifecycle'")).rowCount,1);
 const now=new Date().toISOString();
 await pool.query(`INSERT INTO clients(id,owner_id,legal_name,status,created_at,updated_at)
 VALUES($1,$2,'Locatária Teste','active',$3,$3)`,[client,actor,now]);
 await pool.query(`INSERT INTO proposals(id,owner_id,client_id,title,scope,valid_until,status,total,created_at,updated_at)
 VALUES($1,$2,$3,'Equipamento CI','Uso contratado','2027-12-31','accepted',600000,$4,$4)`,
 [proposal,actor,client,now]);
 await pool.query(`INSERT INTO contracts(id,owner_id,client_id,proposal_id,reference,scope,starts_on,status,signed_reference,created_at,updated_at)
 VALUES($1,$2,$3,$4,'CONTRATO CI','Locação de equipamentos','2027-01-01','active','ASSINATURA-TESTE',$5,$5)`,
 [contract,actor,client,proposal,now]);
 await pool.query(`INSERT INTO service_orders(id,owner_id,contract_id,client_id,title,client,category,description,status,created_at)
 VALUES($1,$2,$3,$4,'OS Rental CI','Locatária Teste','Locação','Jornada locação','authorized',$5)`,
 [order,actor,contract,client,now]);
 await pool.query(`INSERT INTO assets(id,owner_id,code,name,kind,status,created_at,updated_at)
 VALUES($1,$2,'EQUIP-TESTE','Equipamento CI','equipment','active',$3,$3)`,[asset,actor,now]);
 const base={action:'reserve',key:randomUUID(),id:rental,allocationId:alloc,contractId:contract,orderId:order,assetId:asset,
  startsAt:'2027-01-01T12:00:00.000Z',endsAt:'2027-01-08T12:00:00.000Z',hourlyRateScaled:50000};
 const [first,replayed]=await Promise.all([send(base),send(base)]);
 assert.deepEqual([first.status,replayed.status],[201,201]);
 assert.equal((await pool.query('SELECT COUNT(*)::int n FROM rental_jobs WHERE id=$1',[rental])).rows[0].n,1);
 assert.equal((await pool.query('SELECT COUNT(*)::int n FROM resource_allocations WHERE id=$1',[alloc])).rows[0].n,1);
 const over=await send({...base,key:randomUUID(),id:randomUUID(),allocationId:randomUUID()});
 assert.equal(over.status,409,'a concurrent window cannot double-book asset');
 const forbidden=await send({...base,key:randomUUID(),id:randomUUID(),allocationId:randomUUID()},foreign);
 assert.equal(forbidden.status,404);
 assert.equal((await orderPost({command:'cancel',id:order,key:randomUUID(),version:1})).status,409,
  'OS cancellation must never strand reserved rental');
 assert.equal((await orderPost({command:'start',id:order,key:randomUUID(),version:1})).status,201);
 const deliveryKey=randomUUID();
 const delivery={action:'deliver',key:deliveryKey,id:rental,expectedVersion:1,meterMilli:12500};
 assert.equal((await send(delivery)).status,200);
 assert.equal((await send(delivery)).status,200,'delivery is idempotent with exact command key');
 assert.equal((await orderPost({command:'complete',id:order,key:randomUUID(),version:2})).status,409,
  'OS completion requires the asset actually returned');
 const excessive=await send({action:'return',key:randomUUID(),id:rental,expectedVersion:2,
  meterMilli:12500+2147484});
 assert.equal(excessive.status,400,'oversized INT4 report must be rejected before any write');
 assert.equal((await pool.query('SELECT status FROM rental_jobs WHERE id=$1',[rental])).rows[0].status,'delivered');
 assert.equal((await pool.query('SELECT status FROM resource_allocations WHERE id=$1',[alloc])).rows[0].status,'active');
 const returned=await send({action:'return',key:randomUUID(),id:rental,expectedVersion:2,meterMilli:15500});
 assert.equal(returned.status,200,JSON.stringify(await returned.clone().json()));
 const receipt=(await returned.json()) as {executionEntryId:string;usageQuantityScaled:string};
 assert.equal(receipt.executionEntryId.length,36);
 assert.equal(receipt.usageQuantityScaled,'3000000');
 assert.equal((await pool.query('SELECT status,row_version FROM resource_allocations WHERE id=$1',[alloc])).rows[0].status,'released');
 assert.equal((await pool.query('SELECT status,row_version FROM rental_jobs WHERE id=$1',[rental])).rows[0].row_version,3);
 assert.equal((await pool.query('SELECT quantity,reference FROM execution_entries WHERE id=$1',[receipt.executionEntryId])).rows[0].quantity,3000000);
 assert.equal((await orderPost({command:'complete',id:order,key:randomUUID(),version:2})).status,201);
 const measurement=await createMeasurement(setTestIdentity(new Request('http://localhost/api/orders/'+order+'/measurements',{
 method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({
  key:randomUUID(),executionId:receipt.executionEntryId,description:'Medição de locação CI',amount:'150,0000',
 })}),actor),{params:Promise.resolve({id:order})});
 assert.equal(measurement.status,201,JSON.stringify(await measurement.clone().json()));
 const duplicate=await createMeasurement(setTestIdentity(new Request('http://localhost/api/orders/'+order+'/measurements',{
 method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({
  key:randomUUID(),executionId:receipt.executionEntryId,description:'Duplicar medição',amount:'150,0000',
 })}),actor),{params:Promise.resolve({id:order})});
 assert.equal(duplicate.status,409,'one real execution report cannot be measured twice');
 const own=await GET(setTestIdentity(new Request('http://localhost/api/rentals'),actor));
 assert.equal(own.status,200);assert.equal(((await own.json()) as {items:Array<{executionEntryId:string}>}).items[0].executionEntryId,receipt.executionEntryId);
 const outsider=await GET(setTestIdentity(new Request('http://localhost/api/rentals'),foreign));
 assert.equal(outsider.status,200);assert.equal(((await outsider.json()) as {items:unknown[]}).items.length,0);
 assert.equal((await pool.query('SELECT count(*)::int n FROM rental_job_events WHERE rental_id=$1',[rental])).rows[0].n,3);
 await assert.rejects(pool.query('DELETE FROM rental_job_events WHERE rental_id=$1',[rental]),/CISNE_SERVICE_NEED_APPEND_ONLY/);
});
