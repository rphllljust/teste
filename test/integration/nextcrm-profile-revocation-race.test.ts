import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {randomBytes,randomUUID} from 'node:crypto';
import {Pool} from 'pg';
import {setTestIdentity} from '../../lib/api/test-identity.mjs';
import {closeDatabase} from '../../db/raw';
import {PATCH,POST} from '../../app/api/clients/[id]/nextcrm/profile/route';
import {
  NEXTCRM_ACCOUNT_LOOKUP_PATH,NEXTCRM_ACCOUNT_UPDATE_PATH,
  verifyBridgeRequestForPath,signBridgeResponseForPath,
} from '../../lib/integrations/nextcrm/bridge-protocol';

if(process.env.NODE_ENV!=='test'||!process.env.DATABASE_URL)
  throw Error('NO_GO: test requires isolated CI PostgreSQL');
const url=new URL(process.env.DATABASE_URL);
if(!['127.0.0.1','localhost'].includes(url.hostname)||
   !['/cisne_test','/cisne_ci'].includes(url.pathname))
  throw Error('NO_GO: never inject concurrency tests into HML or production');

test('SYNC-08: real PostgreSQL row lock serializes signed CRM mutation and revocation',async()=>{
 const owner=randomUUID(),outsider=randomUUID(),clientId=randomUUID();
 const subject=randomUUID(),account=randomUUID(),instance='cisne-s30-profile-ci';
 const secret=randomBytes(32).toString('hex');
 const pool=new Pool({connectionString:process.env.DATABASE_URL,max:4});
 const previous={
  base:process.env.CISNE_NEXTCRM_BASE_URL,
  secret:process.env.CISNE_NEXTCRM_BRIDGE_SECRET,
  instance:process.env.CISNE_NEXTCRM_INSTANCE_KEY,
 };
 let updateCalls=0,remoteWebsite='https://before.invalid';
 let pauseLookup=false;
 let beginUpdate=()=>{},releaseUpdate=()=>{},beginLookup=()=>{},releaseLookup=()=>{};
 const updateSeen=new Promise<void>(resolve=>{beginUpdate=()=>resolve();});
 const updateGate=new Promise<void>(resolve=>{releaseUpdate=()=>resolve();});
 let lookupSeen=new Promise<void>(resolve=>{beginLookup=()=>resolve();});
 let lookupGate=new Promise<void>(resolve=>{releaseLookup=()=>resolve();});
 const server=createServer(async(req,res)=>{
  try{
   const chunks:Buffer[]=[];
   for await (const chunk of req)chunks.push(Buffer.from(chunk));
   const body=Buffer.concat(chunks).toString('utf8');
   const proof={
    timestamp:String(req.headers['x-cisne-bridge-timestamp']??''),
    nonce:String(req.headers['x-cisne-bridge-nonce']??''),
    signature:String(req.headers['x-cisne-bridge-signature']??''),
   };
   const route=String(req.url);
   if(req.method!=='POST'||
      ![NEXTCRM_ACCOUNT_LOOKUP_PATH,NEXTCRM_ACCOUNT_UPDATE_PATH].includes(route)||
      !verifyBridgeRequestForPath(secret,body,proof,route)){
    res.writeHead(401);res.end();return;
   }
   const d=JSON.parse(body);
   if(d.subjectId!==subject||d.erpClientId!==clientId||
      d.tenantKey!==instance||(route===NEXTCRM_ACCOUNT_UPDATE_PATH&&d.accountId!==account)){
    const denied=JSON.stringify({authorized:false});
    res.writeHead(404,{'content-type':'application/json',
      'x-cisne-bridge-response-signature':signBridgeResponseForPath(secret,denied,404,proof,route)});
    res.end(denied);return;
   }
   if(route===NEXTCRM_ACCOUNT_LOOKUP_PATH&&pauseLookup){
    beginLookup();await lookupGate;pauseLookup=false;
   }
   if(route===NEXTCRM_ACCOUNT_UPDATE_PATH){
    beginUpdate();await updateGate;
    updateCalls++;
    remoteWebsite=d.changes.website;
   }
   const result=route===NEXTCRM_ACCOUNT_LOOKUP_PATH?
    {authorized:true,accountId:account,erpClientId:clientId,tenantKey:instance,accountCount:1,
     profile:{name:'CI synthetic business',website:remoteWebsite}}:
    {authorized:true,accountId:account,erpClientId:clientId,tenantKey:instance,
     receiptEventId:'cisne-'+'a'.repeat(64)};
   const raw=JSON.stringify(result);
   res.writeHead(200,{'content-type':'application/json',
    'x-cisne-bridge-response-signature':signBridgeResponseForPath(secret,raw,200,proof,route)});
   res.end(raw);
  }catch{
   res.writeHead(500);res.end();
  }
 });
 await new Promise<void>(resolve=>server.listen(0,'127.0.0.1',()=>resolve()));
 const address=server.address();
 if(!address||typeof address==='string')throw Error('Missing loopback port');
 process.env.CISNE_NEXTCRM_BASE_URL='http://127.0.0.1:'+address.port;
 process.env.CISNE_NEXTCRM_INSTANCE_KEY=instance;
 process.env.CISNE_NEXTCRM_BRIDGE_SECRET=secret;
 const resource={params:Promise.resolve({id:clientId})};
 const call=(actor:string)=>PATCH(setTestIdentity(new Request(
   'http://localhost/api/clients/'+clientId+'/nextcrm/profile',{
    method:'PATCH',headers:{'Content-Type':'application/json'},
    body:JSON.stringify({key:randomUUID(),changes:{website:'https://after.invalid'}}),
   }),actor),resource);
 const callCreate=(actor:string)=>POST(setTestIdentity(new Request(
   'http://localhost/api/clients/'+clientId+'/nextcrm/profile',{
    method:'POST',headers:{'Content-Type':'application/json'},
    body:JSON.stringify({key:randomUUID(),changes:{website:'https://after.invalid'}}),
   }),actor),resource);
 const maxDelay=<T>(p:Promise<T>,ms:number):Promise<T>=>Promise.race([p,new Promise<never>((_,reject)=>
  setTimeout(()=>reject(Error('SYNC08_CI_TIMEOUT')),ms))]);
 try{
  const now=new Date().toISOString();
  await pool.query('INSERT INTO clients(id,owner_id,legal_name,created_at,updated_at) VALUES($1,$2,$3,$4,$4)',
   [clientId,owner,'S30 mapped CI client',now]);
  await pool.query('INSERT INTO nextcrm_erp_identity_mappings (erp_actor_id,nextcrm_subject_id,instance_key,verified_source,verified_by,verified_at,active) VALUES($1,$2,$3,$4,$5,now(),true)',
   [owner,subject,instance,'s30-ci-signed-approval','reviewer']);
  await pool.query('INSERT INTO nextcrm_erp_client_account_mappings (erp_client_id,erp_owner_id,nextcrm_account_id,instance_key,verified_source,verified_by,verified_at,active) VALUES($1,$2,$3,$4,$5,$6,now(),true)',
   [clientId,owner,account,instance,'s30-ci-signed-approval','reviewer']);
  // Network update is deliberately paused AFTER ERP took the row lock.
  const first=call(owner);
  await maxDelay(updateSeen,6000);
  let revokeCommitted=false;
  const revoke=pool.query('UPDATE nextcrm_erp_client_account_mappings SET active=false WHERE erp_client_id=$1',
   [clientId]).then(()=>{revokeCommitted=true});
  const pending=await Promise.race([revoke.then(()=> 'committed'),
   new Promise(resolve=>setTimeout(()=>resolve('blocked'),160))]);
  assert.equal(pending,'blocked','revocation may NOT commit while signed CRM mutation is in flight');
  assert.equal(revokeCommitted,false);
  releaseUpdate();
  const response=await maxDelay(first,7500);
  assert.equal(response.status,200);
  await maxDelay(revoke,7500);
  assert.equal(updateCalls,1);
  assert.equal(remoteWebsite,'https://after.invalid');
  const active=await pool.query('SELECT active FROM nextcrm_erp_client_account_mappings WHERE erp_client_id=$1',
   [clientId]);
  assert.equal(active.rows[0].active,false);
  assert.equal((await call(owner)).status,409,'mutation after committed revocation must deny before HMAC');
  assert.equal((await call(outsider)).status,409);
  assert.equal(updateCalls,1,'no second remote mutation after revocation');

  // Inverse race: revocation commits during a read-only preflight, BEFORE
  // ERP acquires the exclusive mapping lock. Only a fresh, locked state may write.
  await pool.query('UPDATE nextcrm_erp_client_account_mappings SET active=true WHERE erp_client_id=$1',
   [clientId]);
  pauseLookup=true;
  const second=call(owner);
  await maxDelay(lookupSeen,6000);
  await pool.query('UPDATE nextcrm_erp_client_account_mappings SET active=false WHERE erp_client_id=$1',
   [clientId]);
  releaseLookup();
  const denied=await maxDelay(second,7500);
  assert.equal(denied.status,409);
  assert.equal(updateCalls,1,'revocation between preflight and lock MUST NOT call remote update');

  // Existing-account POST performs its remote attestation UNDER a shared
  // mapping lock. Revocation must not commit until that response completes.
  // Before the lock, however, a committed revoke must still deny the POST.
  await pool.query('UPDATE nextcrm_erp_client_account_mappings SET active=true WHERE erp_client_id=$1',
   [clientId]);
  lookupSeen=new Promise<void>(resolve=>{beginLookup=()=>resolve();});
  lookupGate=new Promise<void>(resolve=>{releaseLookup=()=>resolve();});
  pauseLookup=true;
  const createWhileRevoking=callCreate(owner);
  await maxDelay(lookupSeen,6000);
  let postRevokeCommitted=false;
  const revokeDuringPost=pool.query(
   'UPDATE nextcrm_erp_client_account_mappings SET active=false WHERE erp_client_id=$1',
   [clientId]).then(()=>{postRevokeCommitted=true;});
  const postRace=await Promise.race([
   revokeDuringPost.then(()=> 'committed'),
   new Promise(resolve=>setTimeout(()=>resolve('blocked'),160)),
  ]);
  assert.equal(postRace,'blocked','POST attestation must hold the mapping lock');
  assert.equal(postRevokeCommitted,false);
  releaseLookup();
  const beforeRevocation=await maxDelay(createWhileRevoking,7500);
  assert.equal(beforeRevocation.status,200,'a verified read precedes the waiting revocation');
  await maxDelay(revokeDuringPost,7500);
  const afterRevocation=await callCreate(owner);
  assert.equal(afterRevocation.status,403,'POST after committed revocation must not claim synchronized');
  assert.equal(updateCalls,1,'read-only CRM assertion may not bypass revocation');
  console.log('S30 SYNC-08 PostgreSQL isolation: PATCH/POST serialized, every post-revoke call denied');
 }finally{
  releaseUpdate();releaseLookup();
  await pool.query('DELETE FROM nextcrm_erp_client_profile_snapshots WHERE erp_client_id=$1',[clientId]).catch(()=>{});
  await pool.query('DELETE FROM nextcrm_erp_client_account_mappings WHERE erp_client_id=$1',[clientId]).catch(()=>{});
  await pool.query('DELETE FROM nextcrm_erp_identity_mappings WHERE erp_actor_id=$1',[owner]).catch(()=>{});
  await pool.query('DELETE FROM clients WHERE id=$1',[clientId]).catch(()=>{});
  await pool.end();
  await closeDatabase();
  await new Promise<void>((resolve,reject)=>server.close(err=>err?reject(err):resolve()));
  for(const [name,value] of [
   ['CISNE_NEXTCRM_BASE_URL',previous.base],
   ['CISNE_NEXTCRM_BRIDGE_SECRET',previous.secret],
   ['CISNE_NEXTCRM_INSTANCE_KEY',previous.instance],
  ] as const){
   if(value===undefined)delete process.env[name];else process.env[name]=value;
  }
 }
});
