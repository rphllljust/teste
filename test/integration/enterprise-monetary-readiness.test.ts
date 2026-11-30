import test,{after} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {Pool} from 'pg';
import {closeDatabase} from '../../db/raw';
import {setTestIdentity} from '../../lib/api/test-identity.mjs';
import {GET} from '../../app/api/enterprise/monetary-readiness/route';

if(process.env.NODE_ENV!=='test'||!process.env.DATABASE_URL)throw Error('NO-GO: PostgreSQL test only');
const url=new URL(process.env.DATABASE_URL);
if(!['localhost','127.0.0.1'].includes(url.hostname)||
 !['/cisne_ci','/cisne_test'].includes(url.pathname)||
 !['cisne_ci','cisne_test'].includes(url.username))
 throw Error('NO-GO: no external financial fixtures');
const pool=new Pool({connectionString:process.env.DATABASE_URL,max:2});
const owner=randomUUID(),other=randomUUID(),client=randomUUID(),proposal=randomUUID();
const now=new Date().toISOString();
after(async()=>{
 await pool.query('DELETE FROM proposals WHERE id=$1',[proposal]);
 await pool.query('DELETE FROM clients WHERE id=$1',[client]);
 await closeDatabase();await pool.end();
});
const read=(actor:string)=>GET(setTestIdentity(new Request('http://localhost/api/enterprise/monetary-readiness'),actor));
type Report={status:string;enterpriseMonetaryReady:boolean;checkedColumns:number;
 columns:Array<{column:string;dataType:string;maxObservedScaled:string;safeFor64Bit:boolean}>;
 blockers:string[];externalReconciliationVerified:boolean};
test('monetary readiness reports exact PostgreSQL column capacities and tenant-owned maxima',async()=>{
 await pool.query('INSERT INTO clients(id,owner_id,legal_name,created_at,updated_at) VALUES($1,$2,$3,$4,$4)',
  [client,owner,'CI high-value owner',now]);
 await pool.query("INSERT INTO proposals(id,owner_id,client_id,title,scope,valid_until,total,status,created_at,updated_at) "+
  "VALUES($1,$2,$3,'CI ledger capacity','Isolated synthetic','2099-12-31',1234500,'draft',$4,$4)",
  [proposal,owner,client,now]);
 const one=await read(owner),two=await read(other);
 assert.equal(one.status,200);assert.equal(two.status,200);
 const mine=await one.json() as Report,foreign=await two.json() as Report;
 assert.equal(mine.checkedColumns,9);
 assert.equal(mine.externalReconciliationVerified,false);
 const item=mine.columns.find(x=>x.column==='proposals.total');
 assert.equal(item?.maxObservedScaled,'1234500');
 assert.equal(foreign.columns.find(x=>x.column==='proposals.total')?.maxObservedScaled,'0');
 assert.equal(item?.safeFor64Bit,['bigint','numeric','decimal'].includes(item?.dataType??''));
 assert.equal(mine.enterpriseMonetaryReady,mine.blockers.length===0);
 assert.equal(mine.status,mine.enterpriseMonetaryReady?'SCHEMA_CAPACITY_READY':'NOT_READY');
 assert.equal(mine.columns.every(x=>/^\d+$/.test(x.maxObservedScaled)),true);
 assert.equal(JSON.stringify(mine).includes(client),false,'no document IDs leak');
});
