import test,{after} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {Pool} from 'pg';
import {closeDatabase} from '../../db/raw';
import {setTestIdentity} from '../../lib/api/test-identity.mjs';
import {GET as listOrders} from '../../app/api/orders/route';

if(process.env.NODE_ENV!=='test'||!process.env.DATABASE_URL)throw Error('SUPERLOTE20_OS_REQUIRES_DISPOSABLE_POSTGRES');
if(!['localhost','127.0.0.1','::1'].includes(new URL(process.env.DATABASE_URL).hostname))
 throw Error('SUPERLOTE20_OS_SHARED_DATABASE_FORBIDDEN');
const pool=new Pool({connectionString:process.env.DATABASE_URL});
after(async()=>{await pool.end();await closeDatabase();});
const owner=randomUUID(),other=randomUUID();
const get=async(page:number,actor=owner)=>{
 const params=new URLSearchParams({q:'OS-SL20',page:String(page),pageSize:'50',view:'Todas as ordens',sort:'createdAt.desc'});
 const r=await listOrders(setTestIdentity(new Request('http://localhost/api/orders?'+params),actor));
 const data=await r.json() as {orders:Array<{id:string;title:string}>;pageInfo:{total:number;hasMore:boolean;limit:number};error?:string};
 assert.equal(r.status,200,JSON.stringify(data));return data;
};
test('operational OS server list returns 305 documents over seven pages and isolates organizations',async()=>{
 const ids=Array.from({length:305},()=>randomUUID()),now=new Date().toISOString();
 await pool.query(`INSERT INTO service_orders(id,owner_id,title,client,category,description,status,created_at)
  SELECT x.id,$2,'OS-SL20-'||lpad(x.ord::text,4,'0'),'Cliente SL20',
   'Serviços','Ordem operacional com consulta completa','draft',$3
  FROM unnest($1::text[]) WITH ORDINALITY AS x(id,ord)`,[ids,owner,now]);
 const visited=new Set<string>();
 for(let page=1;page<=7;page++){
  const row=await get(page);
  assert.equal(row.pageInfo.total,305);
  assert.equal(row.orders.length,page===7?5:50);
  assert.equal(row.pageInfo.hasMore,page<7);
  for(const item of row.orders){assert.equal(visited.has(item.id),false);visited.add(item.id);}
 }
 assert.equal(visited.size,305);assert.equal(visited.has(ids[304]),true);
 const outsider=await get(1,other);
 assert.equal(outsider.pageInfo.total,0);
 assert.equal(outsider.orders.length,0);
});
