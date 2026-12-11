import test,{after} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {Pool} from 'pg';
import {closeDatabase} from '../../db/raw';
import {setTestIdentity} from '../../lib/api/test-identity.mjs';
import {POST as inventory} from '../../app/api/inventory/route';
import {POST as osCommand} from '../../app/api/commands/route';
if(process.env.NODE_ENV!=='test'||!process.env.DATABASE_URL)
 throw Error('OS_MATERIAL_CLOSEOUT_REQUIRES_ISOLATED_POSTGRES');
if(!['localhost','127.0.0.1','::1'].includes(new URL(process.env.DATABASE_URL).hostname))
 throw Error('OS_MATERIAL_CLOSEOUT_SHARED_DB_FORBIDDEN');
const pool=new Pool({connectionString:process.env.DATABASE_URL});
after(async()=>{await closeDatabase();await pool.end();});
const owner=randomUUID(),other=randomUUID(),order=randomUUID(),item=randomUUID(),reservation=randomUUID();
const req=(url:string,body:unknown,who=owner)=>setTestIdentity(new Request('http://localhost'+url,{
 method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)}),who);
test('OS complete releases only unconsumed material capacity, not stock, with immutable evidence and exact replay',async()=>{
 assert.equal((await pool.query("SELECT id FROM _cisne_schema_migrations WHERE id='0047_order_inventory_closeout'")).rowCount,1);
 const now=new Date().toISOString();
 await pool.query(`INSERT INTO service_orders(id,owner_id,title,client,category,description,status,created_at)
  VALUES($1,$2,'OS Material CI','Cliente CI','Serviços','Material antes da conclusão','authorized',$3)`,[order,owner,now]);
 for(const [body,desc] of [[{type:'create',id:item,sku:'CI-'+item.slice(0,8),name:'Material CI',unit:'un',minimum:'0'},'create'],
  [{type:'move',id:randomUUID(),itemId:item,direction:'in',quantity:'10',reference:'Estoque inicial CI',orderId:null},'initial movement'],
  [{type:'reserve',id:reservation,itemId:item,sourceDocumentType:'service-order',sourceDocumentId:order,
    quantity:'6',reference:'Reserva OS CI'},'reserve']] as Array<[unknown,string]>){
  const res=await inventory(req('/api/inventory',body));
  assert.equal(res.status,201,desc+' '+JSON.stringify(await res.clone().json()));
 }
 assert.equal((await osCommand(req('/api/commands',{id:order,version:1,key:randomUUID(),command:'start'}))).status,201);
 const consume=await inventory(req('/api/inventory',{type:'consume',id:randomUUID(),
  itemId:item,orderId:order,reservationId:reservation,quantity:'2',reference:'Consumo real CI'}));
 assert.equal(consume.status,201,JSON.stringify(await consume.clone().json()));
 const finish={id:order,version:2,key:randomUUID(),command:'complete'};
 const denied=await osCommand(req('/api/commands',finish,other));
 assert.equal(denied.status,404);
 const closed=await osCommand(req('/api/commands',finish));
 assert.equal(closed.status,201,JSON.stringify(await closed.clone().json()));
 const replay=await osCommand(req('/api/commands',finish));
 assert.equal(replay.status,200);
 assert.equal((await pool.query('SELECT status FROM service_orders WHERE id=$1',[order])).rows[0].status,'completed');
 assert.deepEqual((await pool.query('SELECT status,quantity,consumed_quantity FROM inventory_reservations WHERE id=$1',[reservation])).rows[0],
  {status:'released',quantity:6000,consumed_quantity:2000});
 assert.equal((await pool.query('SELECT SUM(delta)::int AS n FROM inventory_movements WHERE item_id=$1',[item])).rows[0].n,8000);
 const events=await pool.query(`SELECT command_key,action,released_quantity_milli,consumed_quantity_milli
   FROM inventory_reservation_closeout_events WHERE owner_id=$1 AND order_id=$2`,[owner,order]);
 assert.equal(events.rowCount,1);
 assert.equal(events.rows[0].command_key,finish.key);
 assert.equal(events.rows[0].action,'release_on_complete');
 assert.equal(Number(events.rows[0].released_quantity_milli),4000);
 assert.equal(Number(events.rows[0].consumed_quantity_milli),2000);
 await assert.rejects(pool.query('DELETE FROM inventory_reservation_closeout_events WHERE order_id=$1',[order]),/CISNE_SERVICE_NEED_APPEND_ONLY/);
 const late=await inventory(req('/api/inventory',{type:'reserve',id:randomUUID(),itemId:item,
  sourceDocumentType:'service-order',sourceDocumentId:order,quantity:'1',reference:'Late CI'}));
 assert.equal(late.status,409);
});
