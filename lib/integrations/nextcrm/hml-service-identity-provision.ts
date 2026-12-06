import {randomUUID} from 'node:crypto';
import type {Pool} from 'pg';
import {getNextcrmBridgeConfig} from './config.ts';
import {
  NEXTCRM_HML_SERVICE_IDENTITY_PATH,signBridgeRequestForPath,
  verifyBridgeResponseForPath,
} from './bridge-protocol.ts';

const CONFIRM='HML_ONLY_SYNTHETIC_NEXTCRM_SERVICE_IDENTITY';
const UUID=/^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;

export async function provisionS28HmlServiceIdentity(db:Pool):
  Promise<{state:'disabled'|'verified';newLinks?:number;requeued?:number}>{
  const approval=process.env.CISNE_HML_NEXTCRM_SYNTHETIC_SERVICE_CONFIRM;
  if(!approval)return {state:'disabled'};
  if(approval!==CONFIRM||
    process.env.RAILWAY_ENVIRONMENT_NAME!=='homologation'||
    process.env.CISNE_HML_RELEASE_CHANNEL!=='superlote28'||
    process.env.CISNE_NEXTCRM_SYNC_WORKER!=='enabled')
    throw Error('S28_HML_SERVICE_IDENTITY_FORBIDDEN');
  const config=getNextcrmBridgeConfig();
  const body=JSON.stringify({tenantKey:config.instanceKey,requestId:randomUUID(),
    purpose:'cisne-s28-hml-synthetic-only'});
  const proof=signBridgeRequestForPath(config.secret,body,NEXTCRM_HML_SERVICE_IDENTITY_PATH);
  let response:Response;
  try{
    response=await fetch(new URL(NEXTCRM_HML_SERVICE_IDENTITY_PATH,config.baseUrl),{
      method:'POST',redirect:'error',cache:'no-store',
      signal:AbortSignal.timeout(5000),
      headers:{'Content-Type':'application/json',
        'X-Cisne-Bridge-Timestamp':proof.timestamp,
        'X-Cisne-Bridge-Nonce':proof.nonce,
        'X-Cisne-Bridge-Signature':proof.signature},
      body,
    });
  }catch{throw Error('S28_HML_NEXTCRM_SERVICE_ATTESTATION_UNAVAILABLE');}
  const raw=await response.text();
  if(response.status!==200||Buffer.byteLength(raw,'utf8')>2048||
    !verifyBridgeResponseForPath(config.secret,raw,response.status,proof,
      response.headers.get('x-cisne-bridge-response-signature')||'',
      NEXTCRM_HML_SERVICE_IDENTITY_PATH))
    throw Error('S28_HML_NEXTCRM_SERVICE_ATTESTATION_INVALID');
  let attested:Record<string,unknown>;
  try{attested=JSON.parse(raw);}catch{throw Error('S28_HML_SERVICE_ATTESTATION_MALFORMED');}
  if(attested.authorized!==true||attested.tenantKey!==config.instanceKey||
     attested.purpose!=='cisne-s28-hml-synthetic-only'||
     typeof attested.serviceSubjectId!=='string'||!UUID.test(attested.serviceSubjectId))
    throw Error('S28_HML_SERVICE_ATTESTATION_REJECTED');
  const subjectId=attested.serviceSubjectId;
  const conn=await db.connect();
  try{
    await conn.query('BEGIN');
    await conn.query('SELECT pg_advisory_xact_lock($1)',[510230330]);
    const owners=await conn.query<{
      owner_key:string;actor_id:string;tenant_id:string;
    }>(`
      SELECT d.owner_key,d.identity_actor_id AS actor_id,t.id AS tenant_id
      FROM cisne_erp_owner_declarations d
      JOIN enterprise_tenant_memberships m
       ON m.actor_id=d.identity_actor_id AND m.role='owner' AND m.status='active'
      JOIN enterprise_tenants t
       ON t.id=m.tenant_id AND t.slug='cisne-s28-hml-uat-synthetic' AND t.status='active'
      WHERE d.owner_key IN ('abrahim','rafael') AND d.identity_state='verified'
      ORDER BY d.owner_key
      FOR SHARE OF d,m,t`);
    const rows=owners.rows;
    if(rows.length!==2||rows[0].owner_key!=='abrahim'||rows[1].owner_key!=='rafael'||
       rows[0].actor_id===rows[1].actor_id||rows[0].tenant_id!==rows[1].tenant_id)
      throw Error('S28_HML_SERVICE_OWNER_SCOPE_AMBIGUOUS');
    const ids=rows.map(row=>row.actor_id);
    const preexisting=await conn.query<{
      erp_actor_id:string;nextcrm_subject_id:string;instance_key:string;active:boolean;verified_at:string|null
    }>(`SELECT erp_actor_id,nextcrm_subject_id,instance_key,active,verified_at
         FROM nextcrm_erp_identity_mappings WHERE erp_actor_id=ANY($1::text[])
         FOR UPDATE`,[ids]);
    for(const m of preexisting.rows){
      // Never overwrite or reactivate a revoked, real or conflicting mapping.
      if(m.nextcrm_subject_id!==subjectId||m.instance_key!==config.instanceKey||
         !m.active||!m.verified_at)
        throw Error('S28_HML_SERVICE_EXISTING_IDENTITY_CONFLICT');
    }
    let newLinks=0;
    for(const id of ids){
      if(preexisting.rows.some(m=>m.erp_actor_id===id))continue;
      const saved=await conn.query(`
        INSERT INTO nextcrm_erp_identity_mappings
         (erp_actor_id,nextcrm_subject_id,instance_key,active,verified_source,verified_by,verified_at)
        VALUES($1,$2,$3,true,'nextcrm-hmac-synthetic-service-attestation',
          'cisne-s28-hml-bridge',now())
        ON CONFLICT (erp_actor_id) DO NOTHING RETURNING erp_actor_id`,
        [id,subjectId,config.instanceKey]);
      if(saved.rowCount!==1)throw Error('S28_HML_SERVICE_IDENTITY_CONCURRENT_CONFLICT');
      newLinks++;
    }
    const revived=await conn.query(`
      UPDATE nextcrm_erp_sync_outbox o SET status='pending',available_at=now(),
       attempts=0,last_error_code=NULL,lease_until=NULL
      FROM clients c
      WHERE o.erp_client_id=c.id AND o.erp_owner_id=c.owner_id
       AND o.erp_owner_id=ANY($1::text[]) AND o.status='blocked'
       AND o.last_error_code='IDENTITY_MAPPING_REQUIRED'`,[ids]);
    await conn.query('COMMIT');
    return {state:'verified',newLinks,requeued:revived.rowCount??0};
  }catch(e){await conn.query('ROLLBACK').catch(()=>{});throw e;
  }finally{conn.release();}
}
