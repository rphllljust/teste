import test,{after} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {Pool} from 'pg';
import {closeDatabase} from '../../db/raw';
import {setTestIdentity} from '../../lib/api/test-identity.mjs';
import {GET as listPayables} from '../../app/api/payables/route';
import {GET as listPaymentRuns} from '../../app/api/finance/payment-runs/route';

const conn=process.env.DATABASE_URL;
if(process.env.NODE_ENV!=='test'||!conn)throw Error('SUPERLOTE20_REQUIRES_DISPOSABLE_POSTGRES');
const uri=new URL(conn);
if(!['localhost','127.0.0.1'].includes(uri.hostname)||!['/cisne_ci','/cisne_test'].includes(uri.pathname))
 throw Error('SUPERLOTE20_REFUSE_SHARED_FINANCE_DATABASE');
const db=new Pool({connectionString:conn,max:2});
after(async()=>{await closeDatabase();await db.end();});
const owner=randomUUID(),other=randomUUID();
const get=async(page:number,actor=owner)=>{
 const search=new URLSearchParams({state:'outstanding',page:String(page),pageSize:'50'});
 const response=await listPayables(setTestIdentity(new Request('http://localhost/api/payables?'+search),actor));
 const body=await response.json() as {items:Array<{id:string;outstandingScaled:string}>;
  pageInfo:{total:number;hasMore:boolean};error?:string};
 assert.equal(response.status,200,JSON.stringify(body));return body;
};

test('payment-run payable selector has 135 persisted payable options across 50-row API pages, tenant isolated',async()=>{
 const ids=Array.from({length:135},()=>randomUUID()),now=new Date().toISOString();
 await db.query(`INSERT INTO payables(id,supplier,source_reference,description,amount,due_date,created_at,actor_id,request_hash,correlation_id)
  SELECT x.id,'SL20 Fornecedor '||lpad(x.ord::text,4,'0'), 'SL20-AP-'||lpad(x.ord::text,4,'0'),
   'Carteira validada em PostgreSQL',20000,'2029-02-20',$2,$3,'fixture','sl20'
  FROM unnest($1::text[]) WITH ORDINALITY AS x(id,ord)`,[ids,now,owner]);
 const idsSeen=new Set<string>();
 for(let page=1;page<=3;page++){
  const response=await get(page);
  assert.equal(response.pageInfo.total,135);
  assert.equal(response.pageInfo.hasMore,page<3);
  assert.equal(response.items.length,page===3?35:50);
  for(const item of response.items){assert.equal(idsSeen.has(item.id),false);idsSeen.add(item.id);}
 }
 assert.equal(idsSeen.size,135);assert.ok(idsSeen.has(ids[134]));
 const isolated=await get(1,other);
 assert.equal(isolated.pageInfo.total,0);assert.equal(isolated.items.length,0);
 const paymentRunResponse=await listPaymentRuns(setTestIdentity(new Request('http://localhost/api/finance/payment-runs?page=1'),owner));
 assert.equal(paymentRunResponse.status,200);
 const runs=await paymentRunResponse.json() as {items:unknown[];pageInfo:{hasMore:boolean;total:number}};
 assert.ok(Array.isArray(runs.items));assert.equal(typeof runs.pageInfo.hasMore,'boolean');
});
