import test,{after} from 'node:test';
import assert from 'node:assert/strict';
import {database,closeDatabase} from '../../db/raw';

if(process.env.NODE_ENV!=='test'||!process.env.DATABASE_URL)
 throw Error('PostgreSQL query serialization requires isolated CI database');
const u=new URL(process.env.DATABASE_URL);
if(!['localhost','127.0.0.1'].includes(u.hostname)||
   !['/cisne_ci','/cisne_test'].includes(u.pathname)||
   !['cisne_ci','cisne_test'].includes(u.username))
 throw Error('NO_GO:PG_TRANSACTION_SERIALIZATION_REQUIRES_DISPOSABLE_POSTGRES');

after(closeDatabase);

test('REL-11: 24 concurrently submitted SQL statements never overlap on one pg client',async()=>{
 const warnings:string[]=[];
 const listener=(w:Error)=>{if(/client\.query\(\) when the client is already executing/.test(w.message))warnings.push(w.message);};
 process.on('warning',listener);
 try{
  const seen=await database().transaction(async query=>{
   const jobs=Array.from({length:24},(_,i)=>query(
    'SELECT pg_backend_pid()::text AS backend, pg_sleep(0.003) AS waited, $1::int AS ordinal',[i]));
   return Promise.all(jobs);
  });
  assert.equal(seen.length,24);
  assert.deepEqual(seen.map(x=>x.rows[0].ordinal),Array.from({length:24},(_,i)=>i));
  assert.equal(new Set(seen.map(x=>x.rows[0].backend)).size,1);
  await new Promise(resolve=>setImmediate(resolve));
  assert.deepEqual(warnings,[],'pg@8 concurrency warning means pg@9 incompatibility');
 }finally{process.off('warning',listener);}
});

test('REL-11: detached failing SQL cannot COMMIT a false-success transaction',async()=>{
 const earlier=await database().transaction(query=>query('SELECT 1::int AS ok'));
 assert.equal(earlier.rows[0].ok,1);
 await assert.rejects(()=>database().transaction(async query=>{
  // Work returns before the queued error. Transaction must still notice it.
  void query('SELECT 1/0').catch(()=>{});
  return {falselySuccessful:true};
 }),/division by zero/);
 // Failed statement and ROLLBACK did not poison the pooled connection.
 const afterRollback=await database().transaction(query=>query('SELECT 2::int AS ok'));
 assert.equal(afterRollback.rows[0].ok,2);
});
