import test,{after} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {Pool} from 'pg';
import {closeDatabase} from '../../db/raw';
import {setTestIdentity} from '../../lib/api/test-identity.mjs';
import {GET as audit} from '../../app/api/enterprise/transaction-integrity/route';

if(process.env.NODE_ENV!=='test'||!process.env.DATABASE_URL)
 throw Error('Transaction-integrity integration requires ephemeral PostgreSQL in test mode');
const url=new URL(process.env.DATABASE_URL);
if(!['localhost','127.0.0.1'].includes(url.hostname)||
 !['/cisne_test','/cisne_ci'].includes(url.pathname)||!['cisne_test','cisne_ci'].includes(url.username))
 throw Error('NO-GO: refusing enterprise audit fixtures on a non-disposable PostgreSQL database');
const pool=new Pool({connectionString:process.env.DATABASE_URL,max:3});
after(async()=>{await closeDatabase();await pool.end();});
const owner=randomUUID(),outsider=randomUUID(),item=randomUUID(),reservation=randomUUID(),item2=randomUUID(),movement=randomUUID();
const request=(who:string)=>setTestIdentity(new Request('http://localhost/api/enterprise/transaction-integrity'),who);
type Result={status:string;readOnly:boolean;summary:{checks:number;criticalRecords:number};
 findings:Array<{code:string;affected:number;domain:string;severity:string}>};
const finding=(data:Result,code:string)=>{const x=data.findings.find(f=>f.code===code);assert.ok(x,'missing '+code);return x.affected;};
test('16 cross-module PostgreSQL checks: real shortages, tenant isolation and read-only snapshots',async()=>{
 const before=await audit(request(owner));assert.equal(before.status,200);
 const initial=await before.json() as Result;assert.equal(initial.summary.checks,16);
 assert.equal(initial.summary.criticalRecords,0);
 const created=new Date().toISOString();
 try{
  for(const [id,who] of [[item,owner],[item2,outsider]]){
   await pool.query(`INSERT INTO inventory_items(id,owner_id,sku,name,unit,minimum,created_at,request_hash)
    VALUES($1,$2,$3,'CI-AUDIT-ONLY','un',0,$4,$5)`,[id,who,'AUD-'+id.slice(0,8),created,'synthetic']);
  }
  // A reservation has no physical receipt, and must never count as available stock.
  await pool.query(`INSERT INTO inventory_reservations
   (id,item_id,owner_id,source_document_type,source_document_id,source_reference,
    quantity,consumed_quantity,status,created_at,request_hash,correlation_id)
   VALUES($1,$2,$3,'purchase-order',$4,'SYNTHETIC',2000,0,'reserved',$5,'synthetic','synthetic')`,
   [reservation,item,owner,randomUUID(),created]);
  // Foreign negative stock must remain invisible to the owner.
  await pool.query(`INSERT INTO inventory_movements(id,item_id,owner_id,delta,reference,
   created_at,request_hash,correlation_id)
   VALUES($1,$2,$3,-1000,'SYNTHETIC NEGATIVE STOCK',$4,'synthetic','synthetic')`,
   [movement,item2,outsider,created]);
  const current=await audit(request(owner));assert.equal(current.status,200);
  const result=await current.json() as Result;
  assert.equal(result.readOnly,true);assert.equal(result.status,'CRITICAL_GAPS');
  assert.equal(finding(result,'STOCK_RESERVATION_EXCEEDS_PHYSICAL'),1);
  assert.equal(finding(result,'STOCK_NEGATIVE'),0,'foreign deficits cannot leak into an owner audit');
  assert.equal(finding(result,'POSTED_JOURNAL_UNBALANCED'),0);
  const other=await audit(request(outsider));assert.equal(other.status,200);
  const foreign=await other.json() as Result;
  assert.equal(finding(foreign,'STOCK_NEGATIVE'),1);
  assert.equal(finding(foreign,'STOCK_RESERVATION_EXCEEDS_PHYSICAL'),1);
  assert.equal(finding(foreign,'PO_RECEIPT_STOCK_DIVERGENCE'),0);
  // Real corrective stock posting clears the reservation deficit without modifying the reservation.
  await pool.query(`INSERT INTO inventory_movements(id,item_id,owner_id,delta,reference,
   created_at,request_hash,correlation_id)
   VALUES($1,$2,$3,3000,'SYNTHETIC REPLENISHMENT',$4,'synthetic','synthetic')`,
   [randomUUID(),item,owner,created]);
  const corrected=await (await audit(request(owner))).json() as Result;
  assert.equal(finding(corrected,'STOCK_RESERVATION_EXCEEDS_PHYSICAL'),0);
  assert.equal(corrected.summary.criticalRecords,0);
 }finally{
  await pool.query('DELETE FROM inventory_reservations WHERE id=$1',[reservation]);
  await pool.query('DELETE FROM inventory_movements WHERE item_id IN ($1,$2)',[item,item2]);
  await pool.query('DELETE FROM inventory_items WHERE id IN ($1,$2)',[item,item2]);
 }
});
