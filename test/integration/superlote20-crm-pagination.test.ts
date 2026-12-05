import test,{after} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {Pool} from 'pg';
import {closeDatabase} from '../../db/raw';
import {setTestIdentity} from '../../lib/api/test-identity.mjs';
import {GET as crmList} from '../../app/api/crm/route';

if(process.env.NODE_ENV!=='test'||!process.env.DATABASE_URL)throw Error('SUPERLOTE20_REQUIRES_DISPOSABLE_POSTGRES');
if(!['localhost','127.0.0.1','::1'].includes(new URL(process.env.DATABASE_URL).hostname))
 throw Error('SUPERLOTE20_SHARED_DATABASE_FORBIDDEN');
const db=new Pool({connectionString:process.env.DATABASE_URL});
after(async()=>{await db.end();await closeDatabase();});
const owner=randomUUID(),other=randomUUID();
type Page={leads:Array<{id:string}>;opportunities:Array<{id:string;leadCompanyName:string}>;
 clients:Array<{id:string}>;totals:{leads:number;opportunities:number;clients:number;qualified:number};
 pageInfo:{page:number;total:number;pageSize:number;hasMore:boolean};error?:string};
const fetchPage=async(view:'leads'|'opportunities'|'clients',page:number,actor=owner,q='')=>{
 const search=new URLSearchParams({view,page:String(page),pageSize:'50',q});
 const response=await crmList(setTestIdentity(new Request('http://localhost/api/crm?'+search),actor));
 const body=await response.json() as Page;
 assert.equal(response.status,200,JSON.stringify(body));
 return body;
};
test('CRM exposes 305 leads, clients and opportunities through owner-scoped stable server pages',async()=>{
 const count=305,leadIds=Array.from({length:count},()=>randomUUID());
 const oppIds=Array.from({length:count},()=>randomUUID()),clientIds=Array.from({length:count},()=>randomUUID());
 const now=new Date().toISOString();
 await db.query(`INSERT INTO clients(id,owner_id,legal_name,created_at,updated_at)
  SELECT x.id,$2,'Cliente SL20 '||lpad(x.ord::text,4,'0'),$3,$3
  FROM unnest($1::text[]) WITH ORDINALITY AS x(id,ord)`,[clientIds,owner,now]);
 await db.query(`INSERT INTO crm_leads(id,owner_id,contact_name,company_name,status,created_at,updated_at)
  SELECT x.id,$2,'Contato SL20','Empresa SL20','qualified',$3,$3
  FROM unnest($1::text[]) AS x(id)`,[leadIds,owner,now]);
 await db.query(`INSERT INTO crm_opportunities(id,owner_id,lead_id,title,amount_cents,stage,created_at,updated_at)
  SELECT x.id,$3,x.lead_id,'Oportunidade SL20 '||x.ord,x.ord*100,'discovery',$4,$4
  FROM unnest($1::text[],$2::text[]) WITH ORDINALITY AS x(id,lead_id,ord)`,
  [oppIds,leadIds,owner,now]);
 const sources:[ 'leads'|'opportunities'|'clients',number][]=[
  ['leads',count],['opportunities',count],['clients',count]];
 for(const [view,total] of sources){
  const visited=new Set<string>();
  for(let page=1;page<=7;page++){
   const body=await fetchPage(view,page);
   const items=body[view];
   assert.equal(body.pageInfo.total,total);
   assert.equal(items.length,page===7?5:50);
   assert.equal(body.pageInfo.hasMore,page<7);
   for(const item of items){assert.equal(visited.has(item.id),false,'duplicate across ordered pages');visited.add(item.id);}
  }
  assert.equal(visited.size,count);
  const outsider=await fetchPage(view,1,other);
  assert.equal(outsider.pageInfo.total,0);
  assert.equal(outsider[view].length,0,'other organization must not see owner data');
 }
 const searched=await fetchPage('opportunities',7,owner,'Empresa SL20');
 assert.equal(searched.opportunities.length,5,'join lead company is searched on server');
 assert.ok(searched.opportunities.every(x=>x.leadCompanyName==='Empresa SL20'));
 const first=await fetchPage('leads',1);
 assert.equal(first.totals.qualified,count);
 assert.equal(first.totals.clients,count);
 assert.equal(first.totals.opportunities,count);
 const countCheck=await db.query('SELECT count(*)::int AS n FROM crm_leads WHERE owner_id=$1',[owner]);
 assert.equal(countCheck.rows[0].n,count,'source PostgreSQL count must match API');
});

test('CRM rejects unexpected query parameters and does not expose another tenant',async()=>{
 for(const search of ['?view=leads&page=0','?view=clients&pageSize=1000','?view=leads&sort=unknown','?view=clients&actorId='+owner]){
  const response=await crmList(setTestIdentity(new Request('http://localhost/api/crm'+search),other));
  assert.equal(response.status,400,search);
 }
});
