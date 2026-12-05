import test,{after} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {Pool} from 'pg';
import {closeDatabase} from '../../db/raw';
import {setTestIdentity} from '../../lib/api/test-identity.mjs';
import {GET as catalog} from '../../app/api/procurement/options/route';

if(process.env.NODE_ENV!=='test'||!process.env.DATABASE_URL)
 throw Error('SUPERLOTE20_PROCUREMENT_REQUIRES_DISPOSABLE_POSTGRES');
if(!['localhost','127.0.0.1','::1'].includes(new URL(process.env.DATABASE_URL).hostname))
 throw Error('SUPERLOTE20_PROCUREMENT_SHARED_DATABASE_FORBIDDEN');
const pool=new Pool({connectionString:process.env.DATABASE_URL});
after(async()=>{await pool.end();await closeDatabase();});
const owner=randomUUID(),outsider=randomUUID();
const ids=Array.from({length:125},()=>randomUUID());
const itemIds=Array.from({length:125},()=>randomUUID());
const fetchCatalog=async(kind:'suppliers'|'inventoryItems',page:number,actor=owner,q='')=>{
 const params=new URLSearchParams({kind,page:String(page),q});
 const response=await catalog(setTestIdentity(new Request('http://localhost/api/procurement/options?'+params),actor));
 const data=await response.json() as {items:Array<{id:string;sku?:string;legalName?:string}>;pageInfo:{page:number;total:number;hasMore:boolean};error?:string};
 assert.equal(response.status,200,JSON.stringify(data));return data;
};
test('authorized supplier and inventory catalogs support 125 records with stable PostgreSQL pages',async()=>{
 const now=new Date().toISOString();
 await pool.query(`INSERT INTO suppliers(id,owner_id,legal_name,document,email,status,created_at,updated_at,request_hash)
  SELECT s.id,$2,'Fornecedor SL20 '||lpad(s.ord::text,4,'0'),
   'DOC-SL20-'||lpad(s.ord::text,4,'0'),NULL,'active',$3,$3,'fixture'
  FROM unnest($1::text[]) WITH ORDINALITY AS s(id,ord)`,[ids,owner,now]);
 await pool.query(`INSERT INTO inventory_items(id,owner_id,sku,name,unit,minimum,created_at,request_hash)
  SELECT i.id,$2,'SKU-SL20-'||lpad(i.ord::text,4,'0'),
   'Material SL20 '||lpad(i.ord::text,4,'0'),'un',0,$3,'fixture'
  FROM unnest($1::text[]) WITH ORDINALITY AS i(id,ord)`,[itemIds,owner,now]);
 for(const kind of ['suppliers','inventoryItems'] as const){
  const all=new Set<string>();
  for(let page=1;page<=3;page++){
   const data=await fetchCatalog(kind,page);
   assert.equal(data.pageInfo.total,125);
   assert.equal(data.items.length,page===3?25:50);
   assert.equal(data.pageInfo.hasMore,page<3);
   for(const item of data.items){assert.equal(all.has(item.id),false);all.add(item.id);}
  }
  assert.equal(all.size,125);
  const other=await fetchCatalog(kind,1,outsider);
  assert.equal(other.pageInfo.total,0);assert.equal(other.items.length,0);
 }
 const supplier=await fetchCatalog('suppliers',1,owner,'DOC-SL20-0125');
 assert.equal(supplier.items.length,1);
 assert.equal(supplier.items[0].id,ids[124]);
 const material=await fetchCatalog('inventoryItems',1,owner,'SKU-SL20-0125');
 assert.equal(material.items.length,1);assert.equal(material.items[0].id,itemIds[124]);
});
test('unknown catalog kind and unrecognized actor selectors return validation failures',async()=>{
 for(const search of ['?kind=invalid','?kind=suppliers&page=0','?kind=inventoryItems&ownerId='+owner]){
  const r=await catalog(setTestIdentity(new Request('http://localhost/api/procurement/options'+search),owner));
  assert.equal(r.status,400,search);
 }
});
