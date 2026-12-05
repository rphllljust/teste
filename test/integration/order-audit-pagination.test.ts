import test,{after} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {Pool} from 'pg';
import {closeDatabase} from '../../db/raw';
import {setTestIdentity} from '../../lib/api/test-identity.mjs';
import {GET as getAudit} from '../../app/api/orders/[id]/audit/route';

if(process.env.NODE_ENV!=='test'||!process.env.DATABASE_URL)
 throw Error('Audit integration requires disposable PostgreSQL');
const url=new URL(process.env.DATABASE_URL);
if(!['localhost','127.0.0.1'].includes(url.hostname)||
 !['/cisne_ci','/cisne_test'].includes(url.pathname)||
 !['cisne_ci','cisne_test'].includes(url.username))
 throw Error('NO_GO: audit fixtures must never touch a non-disposable DB');

const pool=new Pool({connectionString:process.env.DATABASE_URL,max:2});
const actor=randomUUID(),outsider=randomUUID(),order=randomUUID();
const base=Date.parse('2026-12-04T20:00:00.000Z');
const events=Array.from({length:22},(_,i)=>{
 const date=new Date(base-i*1000).toISOString();
 return {id:randomUUID(),at:i%2===0?date:date.replace('T',' ').replace('.000Z','+00'),actual:date};
});
const measurementId=randomUUID(),measurementEventId=randomUUID();
const midway=new Date(base-3500).toISOString();
const path='/api/orders/'+order+'/audit';
const read=(who:string,query='')=>getAudit(setTestIdentity(new Request('http://localhost'+path+query),who),{params:Promise.resolve({id:order})});
after(async()=>{await closeDatabase();await pool.end();});

test('mixed SQL and ISO timestamps are chronologically paginated without duplicate/lost audit events',async()=>{
 await pool.query(
  "INSERT INTO service_orders(id,owner_id,title,client,category,description,status,version,created_at) VALUES($1,$2,'Audit timeline','Synthetic CI client','Serviços','Test only','completed',1,$3)",
  [order,actor,new Date(base).toISOString()],
 );
 for(const e of events)await pool.query(
  "INSERT INTO order_events(id,order_id,command,version,created_at,actor_id) VALUES($1,$2,'start',1,$3,$4)",
  [e.id,order,e.at,actor]);
 await pool.query(
  "INSERT INTO measurements(id,order_id,description,amount,status,version,created_at) VALUES($1,$2,'CI measurement',10000,'draft',1,$3)",
  [measurementId,order,midway]);
 await pool.query(
  "INSERT INTO field_measurement_events(id,measurement_id,order_id,command,version,actor_id,request_hash,result,correlation_id,created_at) VALUES($1,$2,$3,'create',1,$4,$5,'{}',$6,$7)",
  [measurementEventId,measurementId,order,actor,'test-'+randomUUID(),randomUUID(),midway]);
 const expected=[...events.map(e=>({id:e.id,at:e.actual})),{id:measurementEventId,at:midway}]
   .sort((a,b)=>b.at.localeCompare(a.at)).map(x=>x.id);
 const actual:string[]=[];
 let cursor:undefined|{cursorAt:string;cursorId:string;cursorSource:string};
 let calls=0;
 do{
  const params=new URLSearchParams({pageSize:'10'});
  if(cursor){
   params.set('cursorAt',cursor.cursorAt);
   params.set('cursorId',cursor.cursorId);
   params.set('cursorSource',cursor.cursorSource);
  }
  const response=await read(actor,'?'+params);
  assert.equal(response.status,200);
  const body=await response.json() as {items:Array<{id:string;createdAt:string}>;
   pageInfo:{nextCursor:{cursorAt:string;cursorId:string;cursorSource:string}|null;hasMore:boolean}};
  assert.ok(body.items.every(e=>/^2026-12-04T\d\d:\d\d:\d\d\.\d{6}Z$/.test(e.createdAt)));
  actual.push(...body.items.map(e=>e.id));
  cursor=body.pageInfo.nextCursor??undefined;
  calls++;
  assert.equal(Boolean(cursor),body.pageInfo.hasMore);
  assert.ok(calls<=4,'cursor loop');
 }while(cursor);
 assert.equal(calls,3);
 assert.deepEqual(actual,expected,'events and measurement must be ordered by instant, not text format');
 assert.equal(new Set(actual).size,23,'no event repetition');
 const alien=await read(outsider);
 assert.equal(alien.status,404,'cross-actor order event trace denied');
});
