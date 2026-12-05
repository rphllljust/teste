import test,{after} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {Pool} from 'pg';
import {closeDatabase} from '../../db/raw';
import {setTestIdentity} from '../../lib/api/test-identity.mjs';
import {GET as fiscalOrigins} from '../../app/api/fiscal/origins/route';

if(process.env.NODE_ENV!=='test'||!process.env.DATABASE_URL)
 throw Error('SUPERLOTE20_FISCAL_REQUIRES_DISPOSABLE_POSTGRES');
if(!['localhost','127.0.0.1','::1'].includes(new URL(process.env.DATABASE_URL).hostname))
 throw Error('SUPERLOTE20_FISCAL_SHARED_DATABASE_FORBIDDEN');
const pool=new Pool({connectionString:process.env.DATABASE_URL});
after(async()=>{await pool.end();await closeDatabase();});
const owner=randomUUID(),outsider=randomUUID();
const get=async(page:number,q:string,actor=owner)=>{
 const request=setTestIdentity(new Request('http://localhost/api/fiscal/origins?'+new URLSearchParams({page:String(page),q})),actor);
 const response=await fiscalOrigins(request);
 const body=await response.json() as {clients:Array<{id:string;legal_name:string}>;orders:unknown[];contracts:unknown[];
  invoices:unknown[];receivables:unknown[];payables:unknown[];pageInfo:{page:number;hasMore:boolean};error?:string};
 return {response,body};
};

test('manual fiscal catalog pages beyond 100 without crossing organizations',async()=>{
 const clientIds=Array.from({length:112},()=>randomUUID()),now=new Date().toISOString();
 await pool.query(`INSERT INTO clients(id,owner_id,legal_name,created_at,updated_at)
  SELECT x.id,$2,'Fiscal SL20 '||lpad(x.ord::text,4,'0'),$3,$3
  FROM unnest($1::text[]) WITH ORDINALITY AS x(id,ord)`,[clientIds,owner,now]);
 const first=await get(1,'Fiscal SL20');
 assert.equal(first.response.status,200,JSON.stringify(first.body));
 assert.equal(first.body.clients.length,100);
 assert.equal(first.body.pageInfo.hasMore,true);
 const second=await get(2,'Fiscal SL20');
 assert.equal(second.response.status,200,JSON.stringify(second.body));
 assert.equal(second.body.clients.length,12);
 assert.equal(second.body.pageInfo.hasMore,false);
 const ids=new Set([...first.body.clients,...second.body.clients].map(x=>x.id));
 assert.equal(ids.size,112);
 assert.equal(ids.has(clientIds[111]),true);
 const other=await get(1,'Fiscal SL20',outsider);
 assert.equal(other.response.status,200);
 assert.equal(other.body.clients.length,0);
 assert.equal(other.body.invoices.length,0);
 const filtered=await get(1,'Fiscal SL20 0112');
 assert.equal(filtered.body.clients.length,1);
 assert.equal(filtered.body.clients[0].legal_name,'Fiscal SL20 0112');
});

test('manual fiscal source rejects unsupported query fields or invalid pages',async()=>{
 for(const params of ['?page=0','?page=1&ownerId='+owner,'?page=2.5']){
  const response=await fiscalOrigins(setTestIdentity(new Request('http://localhost/api/fiscal/origins'+params),owner));
  assert.equal(response.status,400,params);
 }
});
