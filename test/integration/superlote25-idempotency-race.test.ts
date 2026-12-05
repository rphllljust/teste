import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {Pool} from 'pg';
import {database,closeDatabase} from '../../db/raw';
import {lockIdempotencyKey} from '../../lib/api/transaction-idempotency';

if(process.env.NODE_ENV!=='test'||!process.env.DATABASE_URL)
 throw Error('Concurrency test requires NODE_ENV=test and disposable PostgreSQL');
const endpoint=new URL(process.env.DATABASE_URL);
if(!['localhost','127.0.0.1'].includes(endpoint.hostname)||
   !['/cisne_test','/cisne_ci'].includes(endpoint.pathname))
 throw Error('NO-GO: never execute concurrency writes on a persistent database');

test('PostgreSQL serializes concurrent first writers, replays receipts and releases on rollback',async()=>{
 const pool=new Pool({connectionString:process.env.DATABASE_URL,max:4});
 const table='cisne_test_race_'+randomUUID().replaceAll('-','');
 const key=randomUUID();
 let actualInserts=0;
 try {
  await pool.query('CREATE TABLE '+table+' (id text PRIMARY KEY, request_hash text NOT NULL, result text NOT NULL)');
  const command=async (hash:string)=>database().transaction(async query=>{
   await lockIdempotencyKey(query,'business_commands',key);
   const existing=await query('SELECT request_hash,result FROM '+table+' WHERE id=$1',[key]);
   if(existing.rows.length){
    if(existing.rows[0].request_hash!==hash)throw Error('IDEMPOTENCY_CONFLICT');
    return {receipt:existing.rows[0].result,replayed:true};
   }
   await query('SELECT pg_sleep(0.05)');
   const receipt='posted-'+key;
   await query('INSERT INTO '+table+' (id,request_hash,result) VALUES($1,$2,$3)',[key,hash,receipt]);
   actualInserts++;
   return {receipt,replayed:false};
  });
  const outcomes=await Promise.all(Array.from({length:16},()=>command('same-hash')));
  assert.equal(actualInserts,1);
  assert.equal(outcomes.filter(row=>!row.replayed).length,1);
  assert.ok(outcomes.every(row=>row.receipt==='posted-'+key));
  assert.equal((await pool.query('SELECT count(*)::integer AS n FROM '+table)).rows[0].n,1);
  await assert.rejects(command('different-hash'),/IDEMPOTENCY_CONFLICT/);
  assert.equal((await pool.query('SELECT count(*)::integer AS n FROM '+table)).rows[0].n,1);
  const abortedKey=randomUUID();
  await assert.rejects(database().transaction(async query=>{
   await lockIdempotencyKey(query,'business_commands',abortedKey);
   await query('INSERT INTO '+table+' (id,request_hash,result) VALUES($1,$2,$3)',[abortedKey,'x','never-commit']);
   throw Error('deliberate-rollback');
  }),/deliberate-rollback/);
  assert.equal((await pool.query('SELECT count(*)::integer AS n FROM '+table+' WHERE id=$1',[abortedKey])).rows[0].n,0);
  await database().transaction(async query=>{
   await lockIdempotencyKey(query,'business_commands',abortedKey);
   await query('INSERT INTO '+table+' (id,request_hash,result) VALUES($1,$2,$3)',[abortedKey,'x','after-rollback']);
  });
  assert.equal((await pool.query('SELECT result FROM '+table+' WHERE id=$1',[abortedKey])).rows[0].result,'after-rollback');
 }finally {
  await pool.query('DROP TABLE IF EXISTS '+table);
  await closeDatabase();
  await pool.end();
 }
});
