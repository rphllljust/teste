import test,{after} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {Pool} from 'pg';
import {closeDatabase} from '../../db/raw';
import {setTestIdentity} from '../../lib/api/test-identity.mjs';
import {GET as collectionList} from '../../app/api/finance/collections/route';

const conn=process.env.DATABASE_URL;
if(process.env.NODE_ENV!=='test'||!conn)throw Error('SUPERLOTE20_REQUIRES_DISPOSABLE_POSTGRES');
const u=new URL(conn);
if(!['localhost','127.0.0.1'].includes(u.hostname)||!['/cisne_ci','/cisne_test'].includes(u.pathname))
 throw Error('SUPERLOTE20_REFUSE_SHARED_COLLECTION_DATABASE');
const db=new Pool({connectionString:conn,max:2});
after(async()=>{await closeDatabase();await db.end();});
const owner=randomUUID(),other=randomUUID(),N=125;
const orderIds=Array.from({length:N},()=>randomUUID()),
 measurementIds=Array.from({length:N},()=>randomUUID()),
 invoiceIds=Array.from({length:N},()=>randomUUID()),
 receivableIds=Array.from({length:N},()=>randomUUID());
const list=async(candidatePage:number,actor=owner,candidateQ='')=>{
 const query=new URLSearchParams({candidatePage:String(candidatePage),candidateQ});
 const response=await collectionList(setTestIdentity(new Request('http://localhost/api/finance/collections?'+query),actor));
 const data=await response.json() as {candidates:Array<{receivableId:string;client:string}>;candidatePageInfo:{page:number;hasMore:boolean};error?:string};
 assert.equal(response.status,200,JSON.stringify(data));return data;
};
test('collection candidate search reaches 125 persisted receivables beyond first 50 and excludes other organization',async()=>{
 const now=new Date().toISOString();
 await db.query(`INSERT INTO service_orders(id,owner_id,title,client,category,description,created_at)
  SELECT x.id,$2,'OS-COL-SL20-'||x.ord,'ClienteCob SL20 '||lpad(x.ord::text,4,'0'),
   'Services','Cobrança interna sem transmissão externa',$3
  FROM unnest($1::text[]) WITH ORDINALITY AS x(id,ord)`,[orderIds,owner,now]);
 await db.query(`INSERT INTO measurements(id,order_id,description,amount,status,created_at)
  SELECT m.id,m.order_id,'Medição SL20',100000,'approved',$3 FROM unnest($1::text[],$2::text[]) AS m(id,order_id)`,
  [measurementIds,orderIds,now]);
 await db.query(`INSERT INTO invoices(id,measurement_id,order_id,amount,due_date,created_at)
  SELECT i.id,i.measurement_id,i.order_id,100000,'2026-11-01',$4
  FROM unnest($1::text[],$2::text[],$3::text[]) AS i(id,measurement_id,order_id)`,
  [invoiceIds,measurementIds,orderIds,now]);
 await db.query(`INSERT INTO receivables(id,invoice_id,amount,due_date,created_at)
  SELECT r.id,r.invoice_id,100000,'2026-11-01',$3 FROM unnest($1::text[],$2::text[]) AS r(id,invoice_id)`,
  [receivableIds,invoiceIds,now]);
 const seen=new Set<string>();
 for(let page=1;page<=3;page++){
  const data=await list(page);
  assert.equal(data.candidates.length,page===3?25:50);
  assert.equal(data.candidatePageInfo.hasMore,page<3);
  for(const row of data.candidates){assert.equal(seen.has(row.receivableId),false);seen.add(row.receivableId);}
 }
 assert.equal(seen.size,N);
 assert.equal(seen.has(receivableIds[124]),true);
 const filtered=await list(1,owner,'ClienteCob SL20 0125');
 assert.equal(filtered.candidates.length,1);
 assert.equal(filtered.candidates[0].receivableId,receivableIds[124]);
 const outsider=await list(1,other);
 assert.equal(outsider.candidates.length,0);
 assert.equal(outsider.candidatePageInfo.hasMore,false);
});
test('collection candidate lookups reject unrecognized actor filters and invalid page',async()=>{
 for(const s of ['?candidatePage=0','?candidatePage=1&actorId='+owner,'?candidatePage=2.5']){
  const r=await collectionList(setTestIdentity(new Request('http://localhost/api/finance/collections'+s),owner));
  assert.equal(r.status,400,s);
 }
});
