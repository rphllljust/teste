import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { randomBytes,randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { setTestIdentity } from '../../lib/api/test-identity.mjs';
import { POST } from '../../app/api/clients/[id]/nextcrm/reconcile/route';
import {
  NEXTCRM_ACCOUNT_LOOKUP_PATH,verifyBridgeRequestForPath,signBridgeResponseForPath,
} from '../../lib/integrations/nextcrm/bridge-protocol.ts';

const dburl = new URL(process.env.DATABASE_URL ?? 'https://invalid');
if (process.env.NODE_ENV!=='test' ||
    !['localhost','127.0.0.1'].includes(dburl.hostname) ||
    !['/cisne_test','/cisne_ci'].includes(dburl.pathname))
  throw Error('NO-GO: Superlote25 integration may use disposable PostgreSQL only.');

test('S25 real PostgreSQL CRM pull mirror enforces mapping, idempotency, CAS, revocation and owner isolation',async()=>{
  const pool=new Pool({connectionString:process.env.DATABASE_URL,max:4});
  const owner=randomUUID(),stranger=randomUUID(),clientId=randomUUID();
  const subject=randomUUID(),account=randomUUID(),secret=randomBytes(32).toString('hex');
  const instanceKey='cisne-superlote25-ci';
  const previous={secret:process.env.CISNE_NEXTCRM_BRIDGE_SECRET,
    instance:process.env.CISNE_NEXTCRM_INSTANCE_KEY,
    base:process.env.CISNE_NEXTCRM_BASE_URL};
  let remoteEmail='relationship@example.invalid';
  let forgedResponse=false;
  let lookups=0;
  const server=createServer(async(req,res)=>{
    lookups++;
    const chunks:Buffer[]=[];
    for await(const x of req)chunks.push(Buffer.from(x));
    const body=Buffer.concat(chunks).toString('utf8');
    const proof={
      timestamp:String(req.headers['x-cisne-bridge-timestamp']??''),
      nonce:String(req.headers['x-cisne-bridge-nonce']??''),
      signature:String(req.headers['x-cisne-bridge-signature']??''),
    };
    if(req.method!=='POST'||req.url!==NEXTCRM_ACCOUNT_LOOKUP_PATH||
       !verifyBridgeRequestForPath(secret,body,proof,NEXTCRM_ACCOUNT_LOOKUP_PATH)){
      res.writeHead(401);res.end();return;
    }
    const payload=JSON.parse(body) as {subjectId:string;erpClientId:string;tenantKey:string};
    const valid=payload.subjectId===subject&&payload.erpClientId===clientId&&payload.tenantKey===instanceKey;
    const status=valid?200:404;
    const result=JSON.stringify(valid?{
      authorized:true,accountId:account,tenantKey:instanceKey,erpClientId:clientId,
      profile:{name:'Original ERP legal name must remain untouched',email:remoteEmail,
        officePhone:'555-0000',description:'CRM-owned relationship'},
    }:{authorized:false});
    res.writeHead(status,{'content-type':'application/json',
      'x-cisne-bridge-response-signature':forgedResponse?'v1='+'0'.repeat(64):
        signBridgeResponseForPath(secret,result,status,proof,NEXTCRM_ACCOUNT_LOOKUP_PATH)});
    res.end(result);
  });
  await new Promise<void>(resolve=>server.listen(0,'127.0.0.1',resolve));
  const address=server.address();
  if(!address||typeof address==='string')throw Error('No loopback');
  process.env.CISNE_NEXTCRM_BASE_URL='http://127.0.0.1:'+address.port;
  process.env.CISNE_NEXTCRM_INSTANCE_KEY=instanceKey;
  process.env.CISNE_NEXTCRM_BRIDGE_SECRET=secret;
  const resource={params:Promise.resolve({id:clientId})};
  const call=(actor:string,payload:{key:string;expectedHash:string|null})=>{
    const request=setTestIdentity(new Request('http://127.0.0.1/api/clients/'+clientId+'/nextcrm/reconcile',
      {method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(payload)}),actor);
    return POST(request,resource);
  };

  try{
    const now=new Date().toISOString();
    await pool.query('INSERT INTO clients(id,owner_id,legal_name,status,created_at,updated_at) VALUES($1,$2,$3,$4,$5,$5)',
      [clientId,owner,'CISNE corporate legal name','active',now]);
    const noId=await call(owner,{key:randomUUID(),expectedHash:null});
    assert.equal(noId.status,403);
    assert.equal(lookups,0,'No bridge network request without approved identity');
    await pool.query(`INSERT INTO nextcrm_erp_identity_mappings
      (erp_actor_id,nextcrm_subject_id,instance_key,verified_source,verified_by,verified_at)
      VALUES($1,$2,$3,$4,$5,now())`,[owner,subject,instanceKey,'superlote25-test-signed','ci-reviewer']);
    await pool.query(`INSERT INTO nextcrm_erp_client_account_mappings
      (erp_client_id,erp_owner_id,nextcrm_account_id,instance_key,verified_source,verified_by,verified_at)
      VALUES($1,$2,$3,$4,$5,$6,now())`,
      [clientId,owner,account,instanceKey,'superlote25-test-signed','ci-reviewer']);
    assert.equal((await call(owner,{key:randomUUID(),expectedHash:null})).status,403,
      'Mappings default inactive');
    assert.equal(lookups,0);
    await pool.query('UPDATE nextcrm_erp_identity_mappings SET active=true WHERE erp_actor_id=$1',[owner]);
    await pool.query('UPDATE nextcrm_erp_client_account_mappings SET active=true WHERE erp_client_id=$1',[clientId]);
    const key=randomUUID();
    const first=await call(owner,{key,expectedHash:null});
    assert.equal(first.status,200);
    const created=await first.json() as {outcome:string;revision:number;digest:string;replayed:boolean};
    assert.equal(created.outcome,'created');
    assert.equal(created.revision,1);
    assert.match(created.digest,/^[a-f0-9]{64}$/);
    assert.equal(created.replayed,false);
    const replay=await (await call(owner,{key,expectedHash:null})).json() as {replayed:boolean;digest:string};
    assert.equal(replay.replayed,true);
    assert.equal(replay.digest,created.digest);

    const unchanged=await (await call(owner,{key:randomUUID(),expectedHash:created.digest})).json() as {outcome:string;revision:number};
    assert.equal(unchanged.outcome,'unchanged');
    assert.equal(unchanged.revision,1);
    assert.equal((await call(stranger,{key:randomUUID(),expectedHash:created.digest})).status,403);

    remoteEmail='updated@example.invalid';
    const changedResponse=await call(owner,{key:randomUUID(),expectedHash:created.digest});
    assert.equal(changedResponse.status,200);
    const changed=await changedResponse.json() as {outcome:string;revision:number;digest:string};
    assert.equal(changed.outcome,'updated');
    assert.equal(changed.revision,2);
    assert.notEqual(changed.digest,created.digest);
    assert.equal((await call(owner,{key:randomUUID(),expectedHash:created.digest})).status,409,
      'Stale digest must fail closed');

    const snap=await pool.query('SELECT revision,relationship_fields,fields_sha256 FROM nextcrm_erp_client_profile_snapshots WHERE erp_client_id=$1',[clientId]);
    assert.equal(Number(snap.rows[0].revision),2);
    assert.equal(snap.rows[0].relationship_fields.email,'updated@example.invalid');
    assert.equal(snap.rows[0].fields_sha256,changed.digest);
    const legal=await pool.query('SELECT legal_name FROM clients WHERE id=$1',[clientId]);
    assert.equal(legal.rows[0].legal_name,'CISNE corporate legal name');
    const events=await pool.query('SELECT count(*)::int AS n FROM nextcrm_erp_profile_sync_events WHERE erp_client_id=$1',[clientId]);
    assert.equal(events.rows[0].n,3);

    forgedResponse=true;
    assert.equal((await call(owner,{key:randomUUID(),expectedHash:changed.digest})).status,503);
    forgedResponse=false;
    await pool.query('UPDATE nextcrm_erp_identity_mappings SET active=false WHERE erp_actor_id=$1',[owner]);
    assert.equal((await call(owner,{key:randomUUID(),expectedHash:changed.digest})).status,403);
    assert.equal((await pool.query('SELECT count(*)::int AS n FROM nextcrm_erp_profile_sync_events WHERE erp_client_id=$1',[clientId])).rows[0].n,3);
  }finally{
    await pool.query('DELETE FROM nextcrm_erp_profile_sync_events WHERE erp_client_id=$1',[clientId]).catch(()=>{});
    await pool.query('DELETE FROM nextcrm_erp_client_profile_snapshots WHERE erp_client_id=$1',[clientId]).catch(()=>{});
    await pool.query('DELETE FROM nextcrm_erp_client_account_mappings WHERE erp_client_id=$1',[clientId]).catch(()=>{});
    await pool.query('DELETE FROM nextcrm_erp_identity_mappings WHERE erp_actor_id=$1',[owner]).catch(()=>{});
    await pool.query('DELETE FROM clients WHERE id=$1',[clientId]).catch(()=>{});
    await pool.end();
    await new Promise<void>((resolve,reject)=>server.close(e=>e?reject(e):resolve()));
    for(const [name,value] of [
      ['CISNE_NEXTCRM_BRIDGE_SECRET',previous.secret],
      ['CISNE_NEXTCRM_INSTANCE_KEY',previous.instance],
      ['CISNE_NEXTCRM_BASE_URL',previous.base],
    ] as const){
      if(value===undefined)delete process.env[name];else process.env[name]=value;
    }
  }
});
