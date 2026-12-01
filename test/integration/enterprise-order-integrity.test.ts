/* eslint-disable @typescript-eslint/no-explicit-any -- route JSON projection and fixture rows */
import test,{after} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {Pool} from 'pg';
import {closeDatabase} from '../../db/raw';
import {setTestIdentity} from '../../lib/api/test-identity.mjs';
import {GET as dossier} from '../../app/api/enterprise/journeys/[id]/route';
import {POST as inventory} from '../../app/api/inventory/route';
if(process.env.NODE_ENV!=='test'||!process.env.DATABASE_URL)throw Error('Disposable PG required');
const u=new URL(process.env.DATABASE_URL);
if(!['localhost','127.0.0.1'].includes(u.hostname)||!['/cisne_ci','/cisne_test'].includes(u.pathname))
 throw Error('Refusing non-CI business fixture');
const pool=new Pool({connectionString:process.env.DATABASE_URL,max:2});
after(async()=>{await closeDatabase();await pool.end();});
const owner=randomUUID(),foreign=randomUUID(),orderId=randomUUID(),item=randomUUID();
const req=(who:string,url:string,body?:unknown)=>setTestIdentity(new Request('http://localhost'+url,{
 method:body===undefined?'GET':'POST',headers:{'content-type':'application/json'},
 ...(body===undefined?{}:{body:JSON.stringify(body)}),
}),who);
test('OS single-snapshot dossier audits inventory commitment and GL lineage without leaking foreign owner',async()=>{
 await pool.query(`INSERT INTO service_orders(id,owner_id,title,client,category,description,created_at,status,version)
 VALUES($1,$2,'Cross-domain integration OS','Synthetic client','Field','Integrated audit',now(),'authorized',1)`,[orderId,owner]);
 assert.equal((await inventory(req(owner,'/api/inventory',{
  type:'create',id:item,sku:'INTEG-'+item.slice(0,8),name:'Cross domain SKU',unit:'un',minimum:'0'
 }))).status,201);
 assert.equal((await inventory(req(owner,'/api/inventory',{
  type:'move',id:randomUUID(),itemId:item,direction:'in',quantity:'2',reference:'Fixture inbound',orderId:null,
 }))).status,201);
 const before=await dossier(req(owner,'/api/enterprise/journeys/'+orderId),{params:Promise.resolve({id:orderId})});
 assert.equal(before.status,200);
 const a=await before.json() as any;
 assert.equal(a.integrity.summary.blocked,0);
 assert.equal(a.integrity.goDecision,'PENDING_HUMAN_ACCEPTANCE');
 assert.equal(a.integrity.dimensions.find((x:any)=>x.code==='STOCK_COMMITMENT').state,'NOT_APPLICABLE');
 assert.equal(a.integrity.dimensions.find((x:any)=>x.code==='ACCOUNTING').state,'NOT_APPLICABLE');
 assert.equal((await dossier(req(foreign,'/api/enterprise/journeys/'+orderId),{params:Promise.resolve({id:orderId})})).status,404);
 assert.equal((await inventory(req(owner,'/api/inventory',{
  type:'reserve',id:randomUUID(),itemId:item,sourceDocumentType:'service-order',
  sourceDocumentId:orderId,quantity:'1',reference:'Documented OS stock commitment',
 }))).status,201);
 const next=await dossier(req(owner,'/api/enterprise/journeys/'+orderId),{params:Promise.resolve({id:orderId})});
 assert.equal(next.status,200);
 const b=await next.json() as any;
 assert.equal(b.integrity.dimensions.find((x:any)=>x.code==='STOCK_COMMITMENT').state,'VERIFIED');
 assert.equal(b.integrity.dimensions.find((x:any)=>x.code==='STOCK_COMMITMENT').sourceCount,1);
 assert.equal(b.provenance.consistency,'repeatable_read');
});
