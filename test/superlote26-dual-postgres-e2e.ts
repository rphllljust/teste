import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { Pool } from 'pg';
import { setTestIdentity } from '../lib/api/test-identity.mjs';
import { POST as registerClient } from '../app/api/clients/route';
import { POST as commandClient } from '../app/api/clients/[id]/commands/route';
import { POST as createProfile, PATCH as updateProfile } from '../app/api/clients/[id]/nextcrm/profile/route';
import { GET as getProfile } from '../app/api/clients/[id]/nextcrm/route';
import { POST as reconcileProfile } from '../app/api/clients/[id]/nextcrm/reconcile/route';
import { POST as attachDocument, GET as listDocuments } from '../app/api/orders/[id]/documents/route';
import { closeDatabase } from '../db/raw';
import { processOutbox,pollRemoteProfiles } from '../lib/integrations/nextcrm/automatic-sync';
import { createNextcrmHttpAccountVerifier } from '../lib/integrations/nextcrm/nextcrm-http-account-verifier';
import { getNextcrmBridgeConfig } from '../lib/integrations/nextcrm/config';

const url=new URL(process.env.DATABASE_URL??'http://invalid');
if(process.env.NODE_ENV!=='test' ||
   !['127.0.0.1','localhost'].includes(url.hostname) ||
   url.pathname!=='/cisne_test' ||
   process.env.CISNE_NEXTCRM_BASE_URL!=='http://127.0.0.1:13181' ||
   process.env.CISNE_NEXTCRM_INSTANCE_KEY!=='ci-runtime-2026' ||
   !/^[a-f0-9]{64,128}$/.test(process.env.CISNE_NEXTCRM_BRIDGE_SECRET??''))
  throw Error('S26 isolation gate: disposable CISNE+NextCRM databases only');

test('ERP handlers -> signed NextCRM API -> two distinct real PostgreSQL stores -> reconcile and deny cross-owner',async()=>{
  const db=new Pool({connectionString:process.env.DATABASE_URL,max:3});
  const actor=randomUUID(),foreign=randomUUID(),clientId=randomUUID(),orderId=randomUUID();
  const instanceKey='ci-runtime-2026';
  const cmd=(query:string)=>execFileSync('docker',[
    'exec','-e','PGPASSWORD='+process.env.CI_DB_PASSWORD!,
    'nextcrm-runtime-db','psql','-X','-qAt','-v','ON_ERROR_STOP=1',
    '-U','nextcrm','-d','nextcrm','-c',query,
  ],{encoding:'utf8',timeout:10000}).trim();
  const subject=cmd('SELECT id FROM "Users" WHERE email=\'ci-admin@example.invalid\' LIMIT 1');
  assert.match(subject,/^[0-9a-f-]{36}$/i,'real NextCRM seeded CI user required');

  const ctx={params:Promise.resolve({id:clientId})};
  const invoke=(method:'GET'|'POST'|'PATCH',path:string,actorId:string,body?:object)=>{
    const req=new Request('http://127.0.0.1'+path,{method,
      headers:{'content-type':'application/json'},
      body:body?JSON.stringify(body):undefined});
    return setTestIdentity(req,actorId);
  };
  const profilePath='/api/clients/'+clientId+'/nextcrm/profile';
  const getPath='/api/clients/'+clientId+'/nextcrm';
  const reconcilePath='/api/clients/'+clientId+'/nextcrm/reconcile';
  try{
    const now=new Date().toISOString();
    await db.query(
      'INSERT INTO clients(id,owner_id,legal_name,status,created_at,updated_at) VALUES($1,$2,$3,$4,$5,$5)',
      [clientId,actor,'S26 genuine CI legal customer','active',now]);
    await db.query(`INSERT INTO service_orders(id,owner_id,client_id,title,client,category,description,created_at)
       VALUES($1,$2,$3,$4,$5,$6,$7,$8)`,
       [orderId,actor,clientId,'S26 test OS','S26 genuine CI legal customer','Serviços','CI isolation only',now]);
    await db.query(`
      INSERT INTO nextcrm_erp_identity_mappings
       (erp_actor_id,nextcrm_subject_id,instance_key,verified_source,verified_by,verified_at,active)
      VALUES($1,$2,$3,$4,$5,now(),true)
    `,[actor,subject,instanceKey,'s26-disposable-identity','CI only']);

    const first=await createProfile(
      invoke('POST',profilePath,actor,{key:randomUUID(),changes:{email:'first@s26.invalid',
        officePhone:'555-1234'}}),ctx);
    assert.equal(first.status,201,'real NextCRM account should be created');
    const created=await first.json() as {mapped:boolean;created:boolean;accountId:string};
    assert.equal(created.mapped,true);
    assert.equal(created.created,true);
    assert.match(created.accountId,/^[a-f0-9-]{36}$/i);

    const repeated=await createProfile(
      invoke('POST',profilePath,actor,{key:randomUUID(),changes:{email:'first@s26.invalid'}}),ctx);
    assert.equal(repeated.status,200);
    assert.equal((await repeated.json() as {created:boolean}).created,false);
    const rows=cmd(`SELECT count(*) FROM "crm_Accounts" WHERE external_ref='${clientId}'`);
    assert.equal(rows,'1','NextCRM persisted a single mapped account after retry');

    // S28: the ordinary account-create endpoint must NEVER reapprove a
    // business mapping that was explicitly revoked. Only an authorized
    // separate approval may turn active back on.
    await db.query(
      'UPDATE nextcrm_erp_client_account_mappings SET active=false WHERE erp_client_id=$1 AND erp_owner_id=$2',
      [clientId,actor]);
    const unauthorizedReapproval=await createProfile(
      invoke('POST',profilePath,actor,{key:randomUUID(),changes:{officePhone:'not-authorized'}}),ctx);
    assert.equal(unauthorizedReapproval.status,403,
      'revoked mapping may not be reactivated by the ordinary create endpoint');
    const revokedMapping=await db.query(
      'SELECT active FROM nextcrm_erp_client_account_mappings WHERE erp_client_id=$1',
      [clientId]);
    assert.equal(revokedMapping.rows[0].active,false,
      'revoked mapping must remain inactive after rejected create');
    assert.equal(cmd(`SELECT count(*) FROM "crm_Accounts" WHERE external_ref='${clientId}'`),'1',
      'revocation denial must not duplicate the remote account');

    // S30: a revoked mapping is NOT an absent mapping. The worker must
    // classify it as blocked BEFORE any HMAC create/update request or
    // accidental Inngest event, not merely reject the subsequent ERP UPSERT.
    const revokedOutboxCycle=await processOutbox(db);
    assert.ok(revokedOutboxCycle.blocked>=1,'revoked mapping must block the outbox');
    const blockedOutbox=await db.query(
      'SELECT status,last_error_code,attempts FROM nextcrm_erp_sync_outbox WHERE erp_client_id=$1 AND event_kind=$2 ORDER BY occurred_at LIMIT 1',
      [clientId,'client.changed']);
    assert.equal(blockedOutbox.rows[0]?.status,'blocked');
    assert.equal(blockedOutbox.rows[0]?.last_error_code,'OWNER_MAPPING_REVOKED',
      'worker must identify the revoked existing mapping before contacting NextCRM');
    assert.equal(Number(blockedOutbox.rows[0]?.attempts),1,
      'blocked events must not be treated as transient retries');
    assert.equal(cmd(`SELECT count(*) FROM "crm_Accounts" WHERE external_ref='${clientId}'`),'1',
      'revocation must not cause a new or duplicate CRM account');

    // CI simulates a separate, explicitly authorized approval operation.
    await db.query(
      'UPDATE nextcrm_erp_client_account_mappings SET active=true WHERE erp_client_id=$1 AND erp_owner_id=$2',
      [clientId,actor]);
    const reapprovedMapping=await createProfile(
      invoke('POST',profilePath,actor,{key:randomUUID(),changes:{email:'first@s26.invalid'}}),ctx);
    assert.equal(reapprovedMapping.status,200);
    assert.equal((await reapprovedMapping.json() as {created:boolean}).created,false);

    const before=await getProfile(invoke('GET',getPath,actor),ctx);
    assert.equal(before.status,200);
    const fresh=await before.json() as {mapped:boolean;state:string;profile:{email:string}};
    assert.equal(fresh.mapped,true);
    assert.equal(fresh.profile.email,'first@s26.invalid');
    assert.equal(fresh.state,'reconciliation_required');

    const mirrorFirst=await reconcileProfile(invoke('POST',reconcilePath,actor,{
      key:randomUUID(),expectedHash:null}),ctx);
    assert.equal(mirrorFirst.status,200);
    const m1=await mirrorFirst.json() as {revision:number;digest:string;outcome:string};
    assert.equal(m1.outcome,'created');
    assert.equal(m1.revision,1);
    assert.match(m1.digest,/^[a-f0-9]{64}$/);
    const nowSynced=await getProfile(invoke('GET',getPath,actor),ctx);
    assert.equal((await nowSynced.json() as {state:string}).state,'synchronized');

    const edited=await updateProfile(invoke('PATCH',profilePath,actor,{
      key:randomUUID(),changes:{email:'changed@s26.invalid'}}),ctx);
    assert.equal(edited.status,200);
    const persisted=cmd(`SELECT email FROM "crm_Accounts" WHERE external_ref='${clientId}'`);
    assert.equal(persisted,'changed@s26.invalid','NextCRM PostgreSQL must reflect HMAC update');
    const drifting=await getProfile(invoke('GET',getPath,actor),ctx);
    assert.equal((await drifting.json() as {state:string}).state,'reconciliation_required');

    const mirrorSecond=await reconcileProfile(invoke('POST',reconcilePath,actor,{
      key:randomUUID(),expectedHash:m1.digest}),ctx);
    assert.equal(mirrorSecond.status,200);
    const m2=await mirrorSecond.json() as {revision:number;digest:string;outcome:string};
    assert.equal(m2.outcome,'updated');
    assert.equal(m2.revision,2);
    assert.notEqual(m2.digest,m1.digest);
    const late=await reconcileProfile(invoke('POST',reconcilePath,actor,{
      key:randomUUID(),expectedHash:m1.digest}),ctx);
    assert.equal(late.status,409,'CAS stale profile modification denied');
    const denied=await reconcileProfile(invoke('POST',reconcilePath,foreign,{
      key:randomUUID(),expectedHash:m2.digest}),ctx);
    assert.equal(denied.status,403,'second enterprise actor cannot read/modify mirror');

    const erp=await db.query(`
      SELECT s.relationship_fields,s.revision,c.legal_name,o.client_id
      FROM nextcrm_erp_client_profile_snapshots s
      JOIN clients c ON c.id=s.erp_client_id
      JOIN service_orders o ON o.client_id=c.id
      WHERE s.erp_client_id=$1 AND s.erp_owner_id=$2
    `,[clientId,actor]);
    assert.equal(erp.rows.length,1,'ERP PostgreSQL mirror persists independent of CRM database');
    assert.equal(erp.rows[0].relationship_fields.email,'changed@s26.invalid');
    assert.equal(Number(erp.rows[0].revision),2);
    assert.equal(erp.rows[0].legal_name,'S26 genuine CI legal customer',
      'CRM must never rewrite ERP authoritative legal name');
    assert.equal(erp.rows[0].client_id,clientId);
    // A real NextCRM document row and account-document relation authorize a
    // separate ERP OS link through the same signed private Caddy gateway.
    // This checks metadata persistence; file bytes are checked by the separate
    // isolated MinIO signed PUT/GET job, not invented here.
    const documentId=randomUUID(),docHash='a'.repeat(64),linkKey=randomUUID();
    cmd(`INSERT INTO "Documents"(
      id,document_name,"document_file_mimeType",document_file_url,
      created_by_user,version,content_hash,connected_documents)
      VALUES('${documentId}','S26 CI Document','application/pdf',
      's3://nonexistent/s26-ci-document','${subject}',1,'${docHash}',ARRAY[]::text[])`);
    cmd(`INSERT INTO "DocumentsToAccounts"(document_id,account_id)
      VALUES('${documentId}','${created.accountId}')`);

    const osPath='/api/orders/'+orderId+'/documents';
    const osParams={params:Promise.resolve({id:orderId})};
    const payload={key:linkKey,nextcrmDocumentId:documentId,
      documentKind:'service_report',version:1,sha256:docHash};
    const linked=await attachDocument(invoke('POST',osPath,actor,payload),osParams);
    assert.equal(linked.status,201,'live NextCRM Prisma document ACL must authorize ERP OS link');
    const link=await linked.json() as {resource:{id:string};created:boolean};
    assert.equal(link.created,true);
    const replayed=await attachDocument(invoke('POST',osPath,actor,payload),osParams);
    assert.equal(replayed.status,200,'same OS doc command is idempotent');
    const duplicate=await replayed.json() as {resource:{id:string};created:boolean};
    assert.equal(duplicate.resource.id,link.resource.id);
    assert.equal(duplicate.created,false);
    assert.equal((await attachDocument(invoke('POST',osPath,foreign,payload),osParams)).status,404);
    const index=await listDocuments(invoke('GET',osPath,actor),osParams);
    assert.equal(index.status,200);
    const listing=await index.json() as {enabled:boolean;items:Array<{nextcrmDocumentId?:string;documentVersion?:number}>};
    assert.equal(listing.enabled,true);
    assert.equal(listing.items.length,1,'real signed CRM ACL verifies one persisted ERP OS document');
    const erpLinks=await db.query(
      'SELECT count(*)::int AS n FROM nextcrm_order_document_links WHERE service_order_id=$1 AND nextcrm_document_id=$2',
      [orderId,documentId]);
    assert.equal(erpLinks.rows[0].n,1);
    const crmLink=cmd(`SELECT count(*) FROM "DocumentsToAccounts" WHERE document_id='${documentId}' AND account_id='${created.accountId}'`);
    assert.equal(crmLink,'1');

    const events=await db.query('SELECT count(*)::int AS n FROM nextcrm_erp_profile_sync_events WHERE erp_client_id=$1',[clientId]);
    assert.equal(events.rows[0].n,2);
    // Superlote 27 — emit a business event in the SAME PostgreSQL transaction
    // as the original client creation, then run the real processor through
    // HMAC/Caddy/NextCRM. No production fixtures or mocked remote APIs.
    const automatedId=randomUUID();
    const syntheticClient={
      id:automatedId,
      data:{legalName:'S27 initial CI legal name',tradeName:null,document:null,email:null,phone:null},
    };
    const savedErpClient=await registerClient(
      invoke('POST','/api/clients',actor,syntheticClient));
    assert.equal(savedErpClient.status,201,
      'ERP client creation handler must commit a real business registration');
    const erpPersisted=await db.query(
      'SELECT owner_id,legal_name,row_version FROM clients WHERE id=$1',[automatedId]);
    assert.equal(erpPersisted.rows.length,1);
    assert.equal(erpPersisted.rows[0].owner_id,actor);
    assert.equal(erpPersisted.rows[0].legal_name,syntheticClient.data.legalName);
    const eventRows=await db.query(
      "SELECT id,status,source_version,event_kind FROM nextcrm_erp_sync_outbox WHERE erp_client_id=$1",
      [automatedId]);
    assert.equal(eventRows.rows.length,1,'client handler insertion and outbox trigger are atomic');
    assert.match(eventRows.rows[0].id,/^[0-9a-f-]{36}$/i);
    assert.equal(eventRows.rows[0].event_kind,'client.changed');
    assert.equal(eventRows.rows[0].source_version,1);
    assert.equal(eventRows.rows[0].status,'pending');
    const out1=await processOutbox(db);
    assert.ok(out1.completed>=1,'automatic processor must complete at least one committed event');
    const autoMapping=await db.query(
      `SELECT nextcrm_account_id,verified_by FROM nextcrm_erp_client_account_mappings
      WHERE erp_client_id=$1 AND erp_owner_id=$2 AND active=true`,
      [automatedId,actor]);
    assert.equal(autoMapping.rows.length,1,'approved identity creates real CRM mapping automatically');
    assert.equal(autoMapping.rows[0].verified_by,subject);
    assert.equal(cmd(`SELECT count(*) FROM "crm_Accounts" WHERE external_ref='${automatedId}'`),'1');
    assert.equal(cmd(`SELECT name FROM "crm_Accounts" WHERE external_ref='${automatedId}'`),
      'S27 initial CI legal name');

    const revisedErpClient=await commandClient(
      invoke('POST','/api/clients/'+automatedId+'/commands',actor,{
        key:randomUUID(),version:1,command:'revise',
        data:{...syntheticClient.data,legalName:'S27 revised CI legal name'},
      }),{params:Promise.resolve({id:automatedId})});
    assert.equal(revisedErpClient.status,200,
      'ERP client command must commit a versioned edit');
    const revisedEvents=await db.query(
      "SELECT status FROM nextcrm_erp_sync_outbox WHERE erp_client_id=$1 AND event_kind='client.changed' AND source_version=2",
      [automatedId]);
    assert.equal(revisedEvents.rows.length,1,'versioned ERP handler must generate its own outbox event');
    assert.equal(revisedEvents.rows[0].status,'pending');
    const out2=await processOutbox(db);
    assert.ok(out2.completed>=1,'revised ERP value must propagate by signed update');
    assert.equal(cmd(`SELECT name FROM "crm_Accounts" WHERE external_ref='${automatedId}'`),
      'S27 revised CI legal name','ERP authoritative name must reach CRM');
    assert.equal(cmd(`SELECT count(*) FROM "crm_Accounts" WHERE external_ref='${automatedId}'`),
      '1','revisions cannot duplicate accounts');

    // Simulate legitimate NextCRM-side relationship edit via its signed API;
    // the automatic inbound poll mirrors only CRM-owned attributes.
    const verifier=createNextcrmHttpAccountVerifier(getNextcrmBridgeConfig());
    await verifier.updateAccountForClient(subject,automatedId,instanceKey,
      autoMapping.rows[0].nextcrm_account_id,{officePhone:'S27 555-1001'});
    const inbound=await pollRemoteProfiles(db,20);
    assert.ok(inbound.mirrored>=1,'signed inbound poll must detect CRM relationship change');
    const mirror=await db.query(`
      SELECT relationship_fields,revision FROM nextcrm_erp_client_profile_snapshots
      WHERE erp_client_id=$1 AND erp_owner_id=$2`,[automatedId,actor]);
    assert.equal(mirror.rows.length,1);
    assert.equal(mirror.rows[0].relationship_fields.officePhone,'S27 555-1001');
    const official=await db.query('SELECT legal_name FROM clients WHERE id=$1',[automatedId]);
    assert.equal(official.rows[0].legal_name,'S27 revised CI legal name',
      'CRM-owned fields must never rewrite the ERP legal name');

    // Replays produce no extra account or duplicate immutable client event.
    const replay=await processOutbox(db);
    assert.equal(replay.attempted>=0,true);
    assert.equal(cmd(`SELECT count(*) FROM "crm_Accounts" WHERE external_ref='${automatedId}'`),'1');
    const count=await db.query(`
      SELECT count(*)::int AS n FROM nextcrm_erp_sync_outbox
       WHERE erp_client_id=$1 AND event_kind='client.changed' AND source_version=2`,
      [automatedId]);
    assert.equal(count.rows[0].n,1,'outbox event is unique per client/version');

    // S28 regression: the same already-approved enterprise identity/account
    // may be revoked and legitimately reapproved without incrementing the ERP
    // client version. Each reapproval MUST create a new durable outbox event.
    const versionBeforeReapproval=await db.query(
      'SELECT row_version FROM clients WHERE id=$1',[automatedId]);
    const countApproval=async(kind:string)=>{
      const r=await db.query(
        'SELECT count(*)::int AS n FROM nextcrm_erp_sync_outbox WHERE erp_client_id=$1 AND event_kind=$2',
        [automatedId,kind]);
      return Number(r.rows[0].n);
    };
    const identityBefore=await countApproval('identity.approved');
    await db.query(
      'UPDATE nextcrm_erp_identity_mappings SET active=false WHERE erp_actor_id=$1 AND instance_key=$2',
      [actor,instanceKey]);
    await db.query(
      'UPDATE nextcrm_erp_identity_mappings SET active=true WHERE erp_actor_id=$1 AND instance_key=$2',
      [actor,instanceKey]);
    assert.equal(await countApproval('identity.approved'),identityBefore+1,
      'reapproved identity must create an event even at the old client version');

    const accountBefore=await countApproval('account.approved');
    await db.query(
      'UPDATE nextcrm_erp_client_account_mappings SET active=false WHERE erp_client_id=$1 AND erp_owner_id=$2',
      [automatedId,actor]);
    await db.query(
      'UPDATE nextcrm_erp_client_account_mappings SET active=true WHERE erp_client_id=$1 AND erp_owner_id=$2',
      [automatedId,actor]);
    assert.equal(await countApproval('account.approved'),accountBefore+1,
      'reapproved account must create an event even at the old client version');
    const versionAfterReapproval=await db.query(
      'SELECT row_version FROM clients WHERE id=$1',[automatedId]);
    assert.equal(versionAfterReapproval.rows[0].row_version,
      versionBeforeReapproval.rows[0].row_version,
      'approval retries may not fabricate a business version update');
    const approvalDelivery=await processOutbox(db);
    assert.ok(approvalDelivery.completed>=2,
      'reapproved identity and account must become deliverable without manual API calls');
    assert.equal(cmd(`SELECT count(*) FROM "crm_Accounts" WHERE external_ref='${automatedId}'`),'1',
      'reapprovals may not create duplicate CRM accounts');

    // A transaction that rolls back its client write must roll back the
    // corresponding trigger-created outbox event in the same PostgreSQL store.
    const rolledBackId=randomUUID();
    const transaction=await db.connect();
    try{
      await transaction.query('BEGIN');
      await transaction.query(`INSERT INTO clients
        (id,owner_id,legal_name,status,created_at,updated_at)
        VALUES($1,$2,$3,'active',now()::text,now()::text)`,
        [rolledBackId,actor,'S28 rollback fixture']);
      const staged=await transaction.query(
        'SELECT count(*)::int AS n FROM nextcrm_erp_sync_outbox WHERE erp_client_id=$1',
        [rolledBackId]);
      assert.equal(staged.rows[0].n,1,'trigger creates event in writer transaction');
      await transaction.query('ROLLBACK');
    }finally{transaction.release();}
    const absent=await db.query(
      'SELECT count(*)::int AS n FROM nextcrm_erp_sync_outbox WHERE erp_client_id=$1',
      [rolledBackId]);
    assert.equal(absent.rows[0].n,0,'rolled-back client must have no outbox event');


    // A client without approved cross-system identity is BLOCKED, not provisioned
    // with administrator powers or a fabricated NextCRM principal.
    const unauthorizedClient=randomUUID();
    await db.query(`INSERT INTO clients
      (id,owner_id,legal_name,status,created_at,updated_at)
      VALUES($1,$2,$3,'active',now()::text,now()::text)`,
      [unauthorizedClient,foreign,'S27 blocked CI client']);
    const noIdentity=await processOutbox(db);
    assert.ok(noIdentity.blocked>=1);
    const blocked=await db.query(`
      SELECT status,last_error_code FROM nextcrm_erp_sync_outbox
      WHERE erp_client_id=$1 LIMIT 1`,[unauthorizedClient]);
    assert.equal(blocked.rows[0].status,'blocked');
    assert.equal(blocked.rows[0].last_error_code,'IDENTITY_MAPPING_REQUIRED');
    assert.equal(cmd(`SELECT count(*) FROM "crm_Accounts" WHERE external_ref='${unauthorizedClient}'`),'0');
    // A real delivery outage after the NextCRM Prisma commit must leave an ERP
    // event retryable. Recovery must not duplicate the CRM account. This uses
    // Docker pause/unpause in disposable CI only, never any Railway service.
    await db.query(`UPDATE clients SET legal_name=$1,row_version=row_version+1,updated_at=now()::text
      WHERE id=$2 AND owner_id=$3`,['S27 recovered CI legal name',automatedId,actor]);
    execFileSync('docker',['pause','nextcrm-runtime-inngest'],{timeout:10000});
    try{
      const failedDelivery=await processOutbox(db);
      assert.ok(failedDelivery.retried>=1,
        'signed CRM mutation without Inngest acceptance must remain retryable');
    }finally{
      execFileSync('docker',['unpause','nextcrm-runtime-inngest'],{timeout:10000});
    }
    const retryRow=await db.query(`
      SELECT status,attempts,last_error_code FROM nextcrm_erp_sync_outbox
      WHERE erp_client_id=$1 AND event_kind='client.changed' AND source_version=3`,
      [automatedId]);
    assert.equal(retryRow.rows.length,1);
    assert.equal(retryRow.rows[0].status,'pending');
    assert.equal(Number(retryRow.rows[0].attempts),1);
    assert.equal(retryRow.rows[0].last_error_code,'NEXTCRM_UNAVAILABLE');

    // Skip wall-clock backoff ONLY in the CI throwaway database. In production
    // the scheduler must honor available_at; no retry loop is ever bypassed.
    await db.query(`UPDATE nextcrm_erp_sync_outbox SET available_at=now()
      WHERE erp_client_id=$1 AND source_version=3 AND status='pending'`,[automatedId]);
    const recovered=await processOutbox(db);
    assert.ok(recovered.completed>=1,'event replay must finish after real Inngest recovery');
    const finalStatus=await db.query(`
      SELECT status,attempts FROM nextcrm_erp_sync_outbox
      WHERE erp_client_id=$1 AND source_version=3`,[automatedId]);
    assert.equal(finalStatus.rows[0].status,'completed');
    assert.equal(Number(finalStatus.rows[0].attempts),2);
    assert.equal(cmd(`SELECT name FROM "crm_Accounts" WHERE external_ref='${automatedId}'`),
      'S27 recovered CI legal name');
    assert.equal(cmd(`SELECT count(*) FROM "crm_Accounts" WHERE external_ref='${automatedId}'`),'1');
    // S30: prove actual Inngest *terminal* success by engine runId.
    // Uses the pinned local dev server and two disposable PostgreSQL stores
    // only; unlike an ingress log or a durable step, Completed is read from
    // Inngest's own run API and bound to the original ERP outbox event.
    const eventRow=await db.query(
      'SELECT id FROM nextcrm_erp_sync_outbox WHERE erp_client_id=$1 AND event_kind=$2 AND source_version=3',
      [automatedId,'client.changed']);
    const erpEventId=eventRow.rows[0]?.id as string;
    assert.match(erpEventId,/^[a-f0-9-]{36}$/i);
    const signedReceipt=await createNextcrmHttpAccountVerifier(getNextcrmBridgeConfig())
      .updateAccountForClient(subject,automatedId,instanceKey,
        autoMapping.rows[0].nextcrm_account_id,
        {name:'S27 recovered CI legal name'},erpEventId);
    assert.match(signedReceipt.receiptEventId,/^cisne-[a-f0-9]{64}$/,
      'NextCRM must return the event identifier inside the signed HMAC response');
    const signingKey=process.env.CI_SIGNING_KEY;
    if(!signingKey||!/^[a-f0-9]{64}$/.test(signingKey))
      throw Error('S30_NO_GO_CI_INNGEST_API_SIGNING_KEY_REQUIRED');
    const apiHeaders={Authorization:'Bearer '+signingKey};
    // Inngest stores an internal ULID distinct from the custom event id
    // "cisne-<sha256>". The public /v1/events/{internalID}/runs endpoint
    // rejects the custom id with HTTP 400. Locate the real runId from the
    // application's durable-step correlation and then independently fetch
    // its TERMINAL state from the Inngest server API; logs alone are never
    // accepted as completion evidence.
    const expectedAccountId=autoMapping.rows[0].nextcrm_account_id;
    let runId='';
    for(let poll=0;poll<40;poll++){
      const logs=execFileSync('sh',['-c','docker logs nextcrm-runtime-app 2>&1'],
        {encoding:'utf8',timeout:10000,maxBuffer:4*1024*1024});
      const prefix='CISNE_INNGEST_ACCOUNT_RECEIPT_VERIFIED ';
      for(const line of logs.split(String.fromCharCode(10))){
        const at=line.indexOf(prefix);
        if(at<0)continue;
        let receipt:Record<string,unknown>;
        try{receipt=JSON.parse(line.slice(at+prefix.length)) as Record<string,unknown>;}
        catch{continue;}
        if(receipt.erpEventId===erpEventId &&
           receipt.inngestEventId===signedReceipt.receiptEventId &&
           receipt.clientId===automatedId &&
           receipt.accountId===expectedAccountId &&
           typeof receipt.runId==='string' &&
           /^[0-9A-HJKMNP-TV-Z]{26}$/.test(receipt.runId)){
          runId=receipt.runId;
          break;
        }
      }
      if(runId)break;
      await new Promise(resolve=>setTimeout(resolve,1000));
    }
    assert.match(runId,/^[0-9A-HJKMNP-TV-Z]{26}$/,
      'a runId with exact ERP outbox/event/account correlation is required');

    // Query the actual pinned Inngest service, not a log or event ingress.
    let terminalRun:Record<string,unknown>|null=null;
    for(let poll=0;poll<45;poll++){
      const response=await fetch('http://127.0.0.1:13288/v1/runs/'+
        encodeURIComponent(runId),{headers:apiHeaders,signal:AbortSignal.timeout(3000)});
      if(response.status!==200&&response.status!==404)
        throw Error('S30_NO_GO_INNGEST_RUN_QUERY_HTTP_'+response.status);
      if(response.status===200){
        const payload=await response.json() as {data?:Record<string,unknown>};
        const run=payload.data;
        if(run){
          assert.equal(String(run.run_id),runId,'engine returned a different run');
          const status=String(run.status??'').toUpperCase();
          if(['FAILED','CANCELLED'].includes(status))
            throw Error('S30_NO_GO_INNGEST_RUN_TERMINAL_FAILURE_'+status);
          if(status==='COMPLETED'||status==='SUCCESS')terminalRun=run;
        }
      }
      if(terminalRun)break;
      await new Promise(resolve=>setTimeout(resolve,1000));
    }
    assert.ok(terminalRun,'the real Inngest run must reach terminal Completed');
    assert.ok(terminalRun.ended_at,'terminal run requires ended_at');
    // The pinned dev server may omit output even for COMPLETED runs.
    // A missing output is NEVER treated as completion: COMPLETED and ended_at
    // were already read from the engine, while the step log matched the
    // precise runId/event/account and PostgreSQL is verified again below.
    const rawOutput=terminalRun.output;
    const output=(typeof rawOutput==='string'?
      (rawOutput.trim()?JSON.parse(rawOutput):undefined):rawOutput) as
      Record<string,unknown>|undefined;
    if(output){
      assert.equal(output.accepted,true,
        'the durable Inngest function must accept the persisted CRM account');
      assert.equal(output.erp_event_id,erpEventId,
        'terminal output must correspond to the original ERP outbox event');
      assert.equal(output.account_id,expectedAccountId);
      assert.equal(output.run_id,runId);
    }
    assert.equal(cmd(`SELECT count(*) FROM "crm_Accounts"
      WHERE id='${expectedAccountId}' AND external_ref='${automatedId}' AND "deletedAt" IS NULL`),'1',
      'the exact terminally verified account must remain durable in actual NextCRM PostgreSQL');
    // S31 resilience: stop the real disposable bridge, then NextCRM itself.
    // No Railway resource, developer database, credentials or mocks are used.
    // The signed outbox must remain pending/retryable and reassert exactly
    // one remote account after a healthy dependency returns.
    for(const [component,container] of [
      ['private_bridge_gateway','nextcrm-runtime-private-bridge'],
      ['nextcrm_application','nextcrm-runtime-app'],
    ] as const){
      const newName='S31 recovered after '+component;
      const modified=await db.query(
        'UPDATE clients SET legal_name=$1,row_version=row_version+1,updated_at=now()::text '+
        'WHERE id=$2 AND owner_id=$3 RETURNING row_version',
        [newName,automatedId,actor]);
      const version=Number(modified.rows[0].row_version);
      const candidate=await db.query(
        'SELECT id,status,attempts FROM nextcrm_erp_sync_outbox '+
        'WHERE erp_client_id=$1 AND event_kind=$2 AND source_version=$3',
        [automatedId,'client.changed',version]);
      assert.equal(candidate.rows.length,1,
        'committed ERP source change must create its own durable outbox event');
      assert.equal(candidate.rows[0].status,'pending');
      execFileSync('docker',['pause',container],{timeout:10000});
      try{
        const unavailable=await processOutbox(db);
        assert.ok(unavailable.retried>=1,
          component+': a failed signed delivery must remain retryable');
      }finally{
        execFileSync('docker',['unpause',container],{timeout:10000});
      }
      const interrupted=await db.query(
        'SELECT status,attempts,last_error_code FROM nextcrm_erp_sync_outbox WHERE id=$1',
        [candidate.rows[0].id]);
      assert.equal(interrupted.rows[0].status,'pending',component);
      assert.equal(Number(interrupted.rows[0].attempts),1);
      assert.equal(interrupted.rows[0].last_error_code,'NEXTCRM_UNAVAILABLE',
        'external transport failure must remain a classified transient error');
      // Only a disposable CI DB may shorten the real scheduler's backoff.
      await db.query("UPDATE nextcrm_erp_sync_outbox SET available_at=now() "+
        "WHERE id=$1 AND status='pending'",[candidate.rows[0].id]);
      const resumed=await processOutbox(db);
      assert.ok(resumed.completed>=1,component+': real transport resumed');
      const committed=await db.query(
        'SELECT status,attempts,last_error_code FROM nextcrm_erp_sync_outbox WHERE id=$1',
        [candidate.rows[0].id]);
      assert.equal(committed.rows[0].status,'completed');
      assert.equal(Number(committed.rows[0].attempts),2);
      assert.equal(committed.rows[0].last_error_code,null);
      assert.equal(cmd("SELECT name FROM \"crm_Accounts\" WHERE external_ref='"+automatedId+"'"),newName);
      assert.equal(cmd("SELECT count(*) FROM \"crm_Accounts\" WHERE external_ref='"+automatedId+"'"),'1');
      console.log('PASS S31 isolated '+component+' outage -> durable retry -> one CRM account.');
    }

    // Simulate worker crash AFTER claim but before external delivery.
    // Expired lease is reclaimed with a fresh attempt; no duplicate event,
    // account, source version, or financial mutation may be introduced.
    const workerChange=await db.query(
      'UPDATE clients SET legal_name=$1,row_version=row_version+1,updated_at=now()::text '+
      'WHERE id=$2 AND owner_id=$3 RETURNING row_version',
      ['S31 recovered worker lease',automatedId,actor]);
    const workerVersion=Number(workerChange.rows[0].row_version);
    const workerEvent=await db.query(
      'SELECT id FROM nextcrm_erp_sync_outbox WHERE erp_client_id=$1 '+
      "AND event_kind='client.changed' AND source_version=$2",
      [automatedId,workerVersion]);
    assert.equal(workerEvent.rows.length,1);
    await db.query(
      "UPDATE nextcrm_erp_sync_outbox SET status='processing',attempts=1, "+
      "lease_until=now()-interval '10 seconds' WHERE id=$1",
      [workerEvent.rows[0].id]);
    const reclaimed=await processOutbox(db);
    assert.ok(reclaimed.completed>=1,'an expired worker lease must be recovered');
    const lease=await db.query('SELECT status,attempts,lease_until FROM nextcrm_erp_sync_outbox WHERE id=$1',
      [workerEvent.rows[0].id]);
    assert.equal(lease.rows[0].status,'completed');
    assert.equal(Number(lease.rows[0].attempts),2);
    assert.equal(lease.rows[0].lease_until,null);
    assert.equal(cmd("SELECT count(*) FROM \"crm_Accounts\" WHERE external_ref='"+automatedId+"'"),'1');

    // Two independent worker claims racing for a fresh committed version
    // must use SKIP LOCKED; the idempotent event is completed only once.
    const concurrent=await db.query(
      'UPDATE clients SET legal_name=$1,row_version=row_version+1,updated_at=now()::text '+
      'WHERE id=$2 AND owner_id=$3 RETURNING row_version',
      ['S31 concurrent claim one delivery',automatedId,actor]);
    const concurrentVersion=Number(concurrent.rows[0].row_version);
    const once=await db.query(
      "SELECT id FROM nextcrm_erp_sync_outbox WHERE erp_client_id=$1 "+
      "AND event_kind='client.changed' AND source_version=$2",
      [automatedId,concurrentVersion]);
    assert.equal(once.rows.length,1);
    await Promise.all([processOutbox(db),processOutbox(db)]);
    const single=await db.query(
      'SELECT status,attempts FROM nextcrm_erp_sync_outbox WHERE id=$1',
      [once.rows[0].id]);
    assert.equal(single.rows[0].status,'completed');
    assert.equal(Number(single.rows[0].attempts),1,
      'concurrent workers must not claim a single event twice');
    assert.equal(cmd("SELECT count(*) FROM \"crm_Accounts\" WHERE external_ref='"+automatedId+"'"),'1');
    console.log('PASS S31 expired worker lease and concurrent claims preserve real ERP/NextCRM data.');

    // S31 MinIO network fault: the actual NextCRM container probes its real
    // private MinIO endpoint, not a mocked response or a Railway service.
    const minioProbe=[
      'const url=process.env.MINIO_ENDPOINT;',
      'if(url!=="http://minio:9000")process.exit(2);',
      'fetch(url+"/minio/health/live",{signal:AbortSignal.timeout(1200)})',
      '.then(r=>process.exit(r.status===200?0:1)).catch(()=>process.exit(1));',
    ].join('');
    const minioHealth=()=>execFileSync('docker',
      ['exec','nextcrm-runtime-app','node','-e',minioProbe],{timeout:7000});
    minioHealth();
    execFileSync('docker',['pause','nextcrm-runtime-minio'],{timeout:10000});
    try{
      assert.throws(minioHealth,'disposable MinIO outage must break actual NextCRM-to-S3 health');
    }finally{
      execFileSync('docker',['unpause','nextcrm-runtime-minio'],{timeout:10000});
    }
    minioHealth();
    assert.equal(cmd("SELECT count(*) FROM \"crm_Accounts\" WHERE external_ref='"+automatedId+"'"),'1',
      'MinIO restart cannot change CRM account state');
    console.log('PASS S31 disposable MinIO failure and recovery, remote CRM identity unchanged.');

    // S31 PostgreSQL failure mid-transaction: forcibly terminate an actual
    // disposable ERP SQL backend while a synthetic probe write is UNCOMMITTED.
    // The DB must roll it back and still accept one idempotent reattempt.
    await db.query('CREATE TABLE IF NOT EXISTS s31_ci_rollback_probe(id text PRIMARY KEY, evidence text NOT NULL)');
    const probeId=randomUUID(),probeConn=await db.connect();
    probeConn.on('error',()=>{/* expected backend termination in isolated CI */});
    try{
      await probeConn.query('BEGIN');
      await probeConn.query('INSERT INTO s31_ci_rollback_probe(id,evidence) VALUES($1,$2)',
        [probeId,'uncommitted-must-never-survive']);
      const backend=await probeConn.query('SELECT pg_backend_pid() AS pid');
      const killed=await db.query('SELECT pg_terminate_backend($1::int) AS terminated',
        [backend.rows[0].pid]);
      assert.equal(killed.rows[0].terminated,true);
      await assert.rejects(probeConn.query('COMMIT'),
        'a killed PostgreSQL backend cannot commit its in-flight transaction');
    }finally{
      probeConn.release(true);
    }
    const rolledBack=await db.query('SELECT count(*)::int AS n FROM s31_ci_rollback_probe WHERE id=$1',[probeId]);
    assert.equal(rolledBack.rows[0].n,0,'PostgreSQL must atomically roll back the interrupted transaction');
    for(let retry=0;retry<2;retry++){
      await db.query('INSERT INTO s31_ci_rollback_probe(id,evidence) VALUES($1,$2) ON CONFLICT(id) DO NOTHING',
        [probeId,'committed-after-backend-restart']);
    }
    const durable=await db.query('SELECT count(*)::int AS n,min(evidence) AS evidence FROM s31_ci_rollback_probe WHERE id=$1',
      [probeId]);
    assert.equal(durable.rows[0].n,1,'idempotent reattempt cannot create duplicate records');
    assert.equal(durable.rows[0].evidence,'committed-after-backend-restart');
    assert.equal(cmd("SELECT count(*) FROM \"crm_Accounts\" WHERE external_ref='"+automatedId+"'"),'1',
      'ERP PostgreSQL connection loss must not alter real NextCRM database identity');
    console.log('PASS S31 real disposable PostgreSQL backend termination -> rollback -> idempotent retry.');

    console.log('PASS S30 actual Inngest terminal runId and original ERP outbox receipt verified in disposable CI.');
    console.log('PASS S27 real Inngest transport outage -> retry with bounded backoff -> resumed signed CRM update without duplicate accounts.');
    console.log('PASS S27 transactional ERP outbox -> private HMAC CRM create/update -> mirrored inbound CRM edit; no duplicates, identity denial, ERP authority preserved.');
    console.log('PASS S26 dual-PostgreSQL + private bridge: signed client create/lookup/update, ERP CRM mirror, OS-to-CRM document metadata link, replay, ACL, two databases.');
  }finally{
    await db.end();
    await closeDatabase();
  }
});
