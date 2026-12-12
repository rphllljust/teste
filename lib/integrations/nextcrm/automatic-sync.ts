import {createHash,randomUUID} from 'node:crypto';
import type {Pool,PoolClient} from 'pg';
import {getNextcrmBridgeConfig} from './config.ts';
import {createNextcrmHttpAccountVerifier,NextcrmAccountLookupUnavailable,
 type NextcrmAccountEvidence} from './nextcrm-http-account-verifier.ts';
import {canonicalCrmRelationshipSnapshot,digestCrmRelationshipSnapshot} from './crm-profile-mirror.ts';

const UUID=/^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;
const MAX_ATTEMPTS=5;
const allowedErrors=new Set(['IDENTITY_MAPPING_REQUIRED','ACCOUNT_MAPPING_CONFLICT',
 'CLIENT_INACTIVE','CLIENT_NOT_FOUND','NEXTCRM_UNAVAILABLE','NEXTCRM_ACCOUNT_MISSING',
 'NEXTCRM_PROFILE_MISSING','OUTBOX_STALE','OWNER_MAPPING_REVOKED','UNEXPECTED_ERROR']);
type OutboxRow={id:string;erp_client_id:string;erp_owner_id:string;event_kind:string;source_version:number;attempts:number};
export type SyncSummary={attempted:number;completed:number;blocked:number;retried:number;dead:number;polled:number;mirrored:number;pollErrors:number};
const sha=(x:unknown)=>createHash('sha256').update(JSON.stringify(x)).digest('hex');
const verified=(id:string)=>UUID.test(id);

export function nextcrmSyncRuntimeAllowed():boolean {
 const u=process.env.DATABASE_URL;
 if(!u)return false;
 try {
  const url=new URL(u);
  if(process.env.RAILWAY_ENVIRONMENT_NAME==='production')
   return process.env.CISNE_NEXTCRM_SYNC_WORKER==='enabled' &&
     (url.protocol==='postgresql:'||url.protocol==='postgres:');
  if(process.env.RAILWAY_ENVIRONMENT_NAME==='homologation'){
   return process.env.CISNE_HML_RELEASE_CHANNEL==='superlote28' &&
      process.env.CISNE_NEXTCRM_SYNC_WORKER==='enabled' &&
      (url.protocol==='postgresql:'||url.protocol==='postgres:') &&
      url.hostname==='postgres.railway.internal';
  }
  return process.env.NODE_ENV==='test' &&
    (url.hostname==='127.0.0.1'||url.hostname==='localhost') &&
    url.pathname==='/cisne_test';
 } catch {return false;}
}
async function claim(db:Pool):Promise<OutboxRow[]> {
 const conn=await db.connect();
 try {
  await conn.query('BEGIN');
  await conn.query(`UPDATE nextcrm_erp_sync_outbox SET status='dead',
    last_error_code='LEASE_EXPIRED',lease_until=NULL
    WHERE status='processing' AND lease_until<now() AND attempts>=5`);
  const rows=await conn.query<OutboxRow>(`
   SELECT id,erp_client_id,erp_owner_id,event_kind,source_version,attempts
   FROM nextcrm_erp_sync_outbox
   WHERE attempts<5 AND ((status='pending' AND available_at<=now())
     OR (status='processing' AND lease_until<now()))
   ORDER BY occurred_at,id LIMIT 12 FOR UPDATE SKIP LOCKED`);
  if(rows.rows.length){
   await conn.query(`UPDATE nextcrm_erp_sync_outbox
     SET status='processing',attempts=attempts+1,lease_until=now()+interval '40 seconds'
     WHERE id=ANY($1::text[])`,[rows.rows.map(x=>x.id)]);
  }
  await conn.query('COMMIT');
  return rows.rows.map(x=>({...x,attempts:Number(x.attempts)+1}));
 }catch(e){await conn.query('ROLLBACK');throw e;}finally{conn.release();}
}

class SyncBlock extends Error {
 constructor(readonly code:string){super(code);}
}
const block=(code:string):never=>{throw new SyncBlock(code);};

type Identity={erp_client_id:string;owner_id:string;legal_name:string;row_version:number;
 subject_id:string;account_id:string|null;client_status:string;
 account_active:boolean|null;account_instance:string|null;account_owner:string|null;
 account_verified_at:Date|string|null};
async function resolveIdentity(db:Pool,row:OutboxRow,instance:string):Promise<Identity>{
 const q=await db.query<Identity>(`
  SELECT c.id AS erp_client_id,c.owner_id,c.legal_name,c.row_version,
   c.status AS client_status,i.nextcrm_subject_id AS subject_id,
   m.nextcrm_account_id AS account_id,m.active AS account_active,
   m.instance_key AS account_instance,m.erp_owner_id AS account_owner,
   m.verified_at AS account_verified_at
  FROM clients c
  LEFT JOIN nextcrm_erp_identity_mappings i
   ON i.erp_actor_id=c.owner_id AND i.instance_key=$3
   AND i.active=true AND i.verified_at IS NOT NULL
  -- Do not hide revoked or conflicting mappings behind a filtered JOIN:
  -- treating one as absent would invoke external account creation before
  -- bindAccount can reject the old row. Existing mapping always wins.
  LEFT JOIN nextcrm_erp_client_account_mappings m ON m.erp_client_id=c.id
  WHERE c.id=$1 AND c.owner_id=$2 LIMIT 1`,[row.erp_client_id,row.erp_owner_id,instance]);
 const v=q.rows[0];
 if(!v)block('CLIENT_NOT_FOUND');
 if(v.client_status!=='active')block('CLIENT_INACTIVE');
 if(!v.subject_id||!verified(v.subject_id))block('IDENTITY_MAPPING_REQUIRED');
 if(v.account_id){
  if(v.account_instance!==instance||v.account_owner!==v.owner_id)
   block('ACCOUNT_MAPPING_CONFLICT');
  if(v.account_active!==true||!v.account_verified_at)
   block('OWNER_MAPPING_REVOKED');
 }
 if(Number(v.row_version)<row.source_version)block('OUTBOX_STALE');
 return v;
}

async function bindAccount(db:Pool,v:Identity,instance:string,accountId:string):Promise<void>{
 if(!verified(accountId))block('NEXTCRM_ACCOUNT_MISSING');
 const conn=await db.connect();
 try{
  await conn.query('BEGIN');
  const state=await conn.query(`
    SELECT c.id,c.status,i.nextcrm_subject_id
    FROM clients c JOIN nextcrm_erp_identity_mappings i
      ON i.erp_actor_id=c.owner_id AND i.instance_key=$3
    WHERE c.id=$1 AND c.owner_id=$2 AND c.status='active'
      AND i.active=true AND i.verified_at IS NOT NULL
      FOR SHARE OF c,i`,[v.erp_client_id,v.owner_id,instance]);
  if(state.rows[0]?.nextcrm_subject_id!==v.subject_id)block('OWNER_MAPPING_REVOKED');
  const current=await conn.query(`
   SELECT nextcrm_account_id,instance_key,erp_owner_id,active
   FROM nextcrm_erp_client_account_mappings WHERE erp_client_id=$1 FOR UPDATE`,[v.erp_client_id]);
  if(current.rows.length){
   const old=current.rows[0];
   if(old.nextcrm_account_id!==accountId||old.instance_key!==instance||
       old.erp_owner_id!==v.owner_id||old.active!==true)block('ACCOUNT_MAPPING_CONFLICT');
  }else {
   await conn.query(`
    INSERT INTO nextcrm_erp_client_account_mappings
     (erp_client_id,erp_owner_id,nextcrm_account_id,instance_key,active,
      verified_source,verified_by,verified_at)
    VALUES($1,$2,$3,$4,true,'nextcrm-bridge-account-create-automatic',$5,now())`,
    [v.erp_client_id,v.owner_id,accountId,instance,v.subject_id]);
  }
  await conn.query('COMMIT');
 }catch(e){await conn.query('ROLLBACK').catch(()=>{});throw e;}finally{conn.release();}
}

/** Verify authorization after every remote lookup, and keep ERP authoritative records untouched. */
export async function mirrorAccount(db:Pool,actorId:string,erpClientId:string,
 instance:string,subjectId:string,accountId:string,evidence:NextcrmAccountEvidence,
 correlationId:string):Promise<boolean>{
 if(!verified(subjectId)||!verified(accountId)||!verified(erpClientId)||
    evidence.accountId!==accountId||evidence.erpClientId!==erpClientId||
    evidence.tenantKey!==instance||!evidence.profile)block('NEXTCRM_PROFILE_MISSING');
 const snapshot=canonicalCrmRelationshipSnapshot(evidence.profile);
 const digest=digestCrmRelationshipSnapshot(snapshot);
 const conn=await db.connect();
 try{
  await conn.query('BEGIN');
  await conn.query('SELECT pg_advisory_xact_lock(hashtext($1))',[instance+':'+actorId+':'+erpClientId]);
  const approved=await conn.query(`
   SELECT m.nextcrm_account_id,i.nextcrm_subject_id
   FROM clients c JOIN nextcrm_erp_client_account_mappings m
     ON m.erp_client_id=c.id AND m.erp_owner_id=c.owner_id
   JOIN nextcrm_erp_identity_mappings i
     ON i.erp_actor_id=c.owner_id AND i.instance_key=m.instance_key
   WHERE c.id=$1 AND c.owner_id=$2 AND c.status='active' AND m.instance_key=$3
    AND m.active=true AND m.verified_at IS NOT NULL
    AND i.active=true AND i.verified_at IS NOT NULL
   FOR SHARE OF c,m,i`,[erpClientId,actorId,instance]);
  const mapped=approved.rows[0];
  if(mapped?.nextcrm_account_id!==accountId||mapped?.nextcrm_subject_id!==subjectId)
    block('OWNER_MAPPING_REVOKED');
  const current=await conn.query(`
   SELECT erp_owner_id,nextcrm_account_id,fields_sha256,revision
   FROM nextcrm_erp_client_profile_snapshots
   WHERE erp_client_id=$1 AND instance_key=$2 FOR UPDATE`,[erpClientId,instance]);
  const old=current.rows[0];
  if(old&&(old.erp_owner_id!==actorId||old.nextcrm_account_id!==accountId))
    block('ACCOUNT_MAPPING_CONFLICT');
  let revision=old?Number(old.revision):1;
  const changed=!old||old.fields_sha256!==digest;
  if(!old){
   await conn.query(`
    INSERT INTO nextcrm_erp_client_profile_snapshots
      (erp_client_id,erp_owner_id,instance_key,nextcrm_account_id,
       relationship_fields,fields_sha256,revision,last_correlation_id)
    VALUES($1,$2,$3,$4,$5::jsonb,$6,1,$7)`,
   [erpClientId,actorId,instance,accountId,JSON.stringify(snapshot),digest,correlationId]);
  }else if(changed){
   revision++;
   await conn.query(`
    UPDATE nextcrm_erp_client_profile_snapshots
    SET relationship_fields=$1::jsonb,fields_sha256=$2,revision=$3,
        last_synced_at=now(),last_correlation_id=$4
    WHERE erp_client_id=$5 AND erp_owner_id=$6 AND instance_key=$7
      AND nextcrm_account_id=$8`,
   [JSON.stringify(snapshot),digest,revision,correlationId,erpClientId,actorId,instance,accountId]);
  }
  if(changed){
   const kind=old?'updated':'created',requestHash=sha([actorId,erpClientId,instance,accountId,digest,kind]);
   await conn.query(`
    INSERT INTO nextcrm_erp_profile_sync_events
     (command_id,erp_client_id,erp_actor_id,instance_key,nextcrm_account_id,
      request_hash,previous_hash,synced_hash,outcome,revision,correlation_id)
    VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
    [randomUUID(),erpClientId,actorId,instance,accountId,requestHash,
     old?.fields_sha256??null,digest,kind,revision,correlationId]);
  }
  await conn.query('COMMIT');
  return changed;
 }catch(e){await conn.query('ROLLBACK').catch(()=>{});throw e;}finally{conn.release();}
}

export async function processOutbox(db:Pool):Promise<SyncSummary>{
 if(!nextcrmSyncRuntimeAllowed())throw Error('CISNE27_SYNC_RUNTIME_NOT_ALLOWED');
 const config=getNextcrmBridgeConfig();
 const verifier=createNextcrmHttpAccountVerifier(config);
 const summary:SyncSummary={attempted:0,completed:0,blocked:0,retried:0,dead:0,polled:0,mirrored:0,pollErrors:0};
 for(const row of await claim(db)){
  // Claims are acquired in a batch. A late row may have passed its original
  // 40-second lease while earlier remote calls were running. Extend it with
  // a compare-and-set on the claim attempt before any external side effect.
  // If another worker already reclaimed it, this worker does no CRM writes.
  const lease=await db.query(`UPDATE nextcrm_erp_sync_outbox
    SET lease_until=now()+interval '120 seconds'
    WHERE id=$1 AND status='processing' AND attempts=$2
    RETURNING id`,[row.id,row.attempts]);
  if(lease.rowCount!==1)continue;
  summary.attempted++;
  try {
   const v=await resolveIdentity(db,row,config.instanceKey);
   // A superseded event cannot replay older ERP data. The newest version will
   // produce its own trigger record in the same committed business transaction.
   if(v.row_version>row.source_version&&row.event_kind==='client.changed'){
    const staleAck=await db.query(`UPDATE nextcrm_erp_sync_outbox SET status='completed',
     processed_at=now(),last_error_code='OUTBOX_STALE',lease_until=NULL
     WHERE id=$1 AND status='processing' AND attempts=$2 RETURNING id`,[row.id,row.attempts]);
    if(staleAck.rowCount===1)summary.completed++;
    continue;
   }
   let remote=await verifier.lookupAccountForClient(v.subject_id,v.erp_client_id,config.instanceKey);
   if(v.account_id){
    if(!remote||remote.accountId!==v.account_id)throw new SyncBlock('ACCOUNT_MAPPING_CONFLICT');
   }else{
    const created=await verifier.createAccountForClient(v.subject_id,v.erp_client_id,
      config.instanceKey,v.legal_name,{description:null},row.id);
    remote=await verifier.lookupAccountForClient(v.subject_id,v.erp_client_id,config.instanceKey);
    if(!remote||remote.accountId!==created.accountId)throw new SyncBlock('NEXTCRM_ACCOUNT_MISSING');
    await bindAccount(db,v,config.instanceKey,remote.accountId);
   }
   // Every committed outbox event sends a signed, idempotent name assertion.
   // A previous CRM update may have committed while Inngest acknowledgement
   // failed. Retrying only when names differ would lose the async receipt.
   // Reasserting the same ERP-owned name is safe, and the NextCRM event id
   // deduplicates the associated Inngest receipt.
   if(!remote)throw new SyncBlock('NEXTCRM_ACCOUNT_MISSING');
   const delivery=await verifier.updateAccountForClient(v.subject_id,v.erp_client_id,
     config.instanceKey,remote.accountId,{name:v.legal_name},row.id);
   remote=await verifier.lookupAccountForClient(v.subject_id,v.erp_client_id,config.instanceKey);
   if(!remote||remote.profile?.name!==v.legal_name)
     throw new SyncBlock('NEXTCRM_ACCOUNT_MISSING');
   if(await mirrorAccount(db,v.owner_id,v.erp_client_id,config.instanceKey,v.subject_id,
        remote.accountId,remote,row.id))summary.mirrored++;
   const completedAck=await db.query(`UPDATE nextcrm_erp_sync_outbox SET status='completed',
     processed_at=now(),last_error_code=NULL,lease_until=NULL
     WHERE id=$1 AND status='processing' AND attempts=$2 RETURNING id`,[row.id,row.attempts]);
   // Never claim successful completion when another worker took the lease.
   if(completedAck.rowCount!==1)continue;
   summary.completed++;
   // Correlation IDs only: no contact fields, tokens, HMAC secrets or document contents.
   console.info('CISNE_SYNC_OUTBOX_COMPLETED',JSON.stringify({
     erpEventId:row.id,clientId:v.erp_client_id,accountId:remote.accountId,
     eventKind:row.event_kind,sourceVersion:row.source_version,
     inngestEventId:delivery.receiptEventId,
   }));
  }catch(error){
   const code=error instanceof SyncBlock?error.code:
     error instanceof NextcrmAccountLookupUnavailable?'NEXTCRM_UNAVAILABLE':'UNEXPECTED_ERROR';
   const isBlock=error instanceof SyncBlock && code!=='NEXTCRM_ACCOUNT_MISSING';
   const dead=!isBlock&&row.attempts>=MAX_ATTEMPTS;
   const delay=Math.min(3600,30*Math.pow(2,Math.min(row.attempts,5)));
   const disposition=await db.query(`UPDATE nextcrm_erp_sync_outbox
     SET status=$1,last_error_code=$2,lease_until=NULL,
       available_at=now()+$3::int * interval '1 second'
     WHERE id=$4 AND status='processing' AND attempts=$5 RETURNING id`,
    [isBlock?'blocked':dead?'dead':'pending',
     allowedErrors.has(code)?code:'UNEXPECTED_ERROR',delay,row.id,row.attempts]);
   if(disposition.rowCount!==1)continue;
   console.warn('CISNE_SYNC_OUTBOX_DISPOSITION',JSON.stringify({
     erpEventId:row.id,attempt:row.attempts,code:allowedErrors.has(code)?code:'UNEXPECTED_ERROR',
     disposition:isBlock?'blocked':dead?'dead':'retry',
   }));
   if(isBlock)summary.blocked++;else if(dead)summary.dead++;else summary.retried++;
  }
 }
 return summary;
}

/** An inbound signed pull is permitted only for existing, approved identity+account mappings. */
export async function pollRemoteProfiles(db:Pool,limit=12):Promise<SyncSummary>{
 if(!nextcrmSyncRuntimeAllowed())throw Error('CISNE27_SYNC_RUNTIME_NOT_ALLOWED');
 const config=getNextcrmBridgeConfig();
 const verifier=createNextcrmHttpAccountVerifier(config);
 const summary:SyncSummary={attempted:0,completed:0,blocked:0,retried:0,dead:0,polled:0,mirrored:0,pollErrors:0};
 const rows=await db.query<{
  client_id:string;owner_id:string;subject_id:string;account_id:string;
 }>(`SELECT c.id AS client_id,c.owner_id,i.nextcrm_subject_id AS subject_id,
  m.nextcrm_account_id AS account_id
  FROM clients c
  JOIN nextcrm_erp_identity_mappings i ON i.erp_actor_id=c.owner_id
    AND i.instance_key=$1 AND i.active=true AND i.verified_at IS NOT NULL
  JOIN nextcrm_erp_client_account_mappings m
    ON m.erp_client_id=c.id AND m.erp_owner_id=c.owner_id
    AND m.instance_key=$1 AND m.active=true AND m.verified_at IS NOT NULL
  LEFT JOIN nextcrm_erp_sync_poll_cursors p
    ON p.erp_client_id=c.id AND p.instance_key=$1
  WHERE c.status='active'
  ORDER BY p.last_checked_at ASC NULLS FIRST,c.id
  LIMIT $2`,[config.instanceKey,Math.min(20,Math.max(1,limit))]);
 for(const row of rows.rows){
  summary.polled++;
  try{
   const remote=await verifier.lookupAccountForClient(row.subject_id,row.client_id,config.instanceKey);
   if(!remote||remote.accountId!==row.account_id)throw new SyncBlock('ACCOUNT_MAPPING_CONFLICT');
   if(await mirrorAccount(db,row.owner_id,row.client_id,config.instanceKey,row.subject_id,
     row.account_id,remote,randomUUID()))summary.mirrored++;
   const digest=remote.profile?digestCrmRelationshipSnapshot(canonicalCrmRelationshipSnapshot(remote.profile)):null;
   await db.query(`INSERT INTO nextcrm_erp_sync_poll_cursors
    (erp_client_id,instance_key,erp_owner_id,nextcrm_account_id,last_checked_at,last_digest,last_error_code)
    VALUES($1,$2,$3,$4,now(),$5,NULL)
    ON CONFLICT(erp_client_id,instance_key) DO UPDATE
     SET last_checked_at=now(),last_digest=EXCLUDED.last_digest,last_error_code=NULL,
         nextcrm_account_id=EXCLUDED.nextcrm_account_id,erp_owner_id=EXCLUDED.erp_owner_id`,
    [row.client_id,config.instanceKey,row.owner_id,row.account_id,digest]);
  }catch(error){
   const code=error instanceof SyncBlock?error.code:
    error instanceof NextcrmAccountLookupUnavailable?'NEXTCRM_UNAVAILABLE':'UNEXPECTED_ERROR';
   await db.query(`INSERT INTO nextcrm_erp_sync_poll_cursors
    (erp_client_id,instance_key,erp_owner_id,nextcrm_account_id,last_checked_at,last_error_code)
    VALUES($1,$2,$3,$4,now(),$5)
    ON CONFLICT(erp_client_id,instance_key) DO UPDATE
      SET last_checked_at=now(),last_error_code=EXCLUDED.last_error_code`,
    [row.client_id,config.instanceKey,row.owner_id,row.account_id,
     allowedErrors.has(code)?code:'UNEXPECTED_ERROR']);
   summary.pollErrors++;
  }
 }
 return summary;
}
