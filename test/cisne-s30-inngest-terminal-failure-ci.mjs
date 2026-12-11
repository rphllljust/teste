import assert from 'node:assert/strict';
import {randomUUID,createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';

if(process.env.CI!=='true'||process.env.GITHUB_ACTIONS!=='true')
 throw Error('S30_INNGEST_FAILURE_PROOF_DISPOSABLE_CI_ONLY');
const {CI_DB_PASSWORD:dbPassword,CI_EVENT_KEY:eventKey,CI_SIGNING_KEY:signingKey}=process.env;
if(!dbPassword||!eventKey||!signingKey)throw Error('S30_INNGEST_CI_KEYS_MISSING');

const base='http://127.0.0.1:13288';
const eventId='cisne-'+createHash('sha256').update(randomUUID()).digest('hex');
const uniqueClient=randomUUID(),uniqueAccount=randomUUID(),erpEventId=randomUUID();
const event={id:eventId,name:'cisne/account.synchronized',
 data:{erp_client_id:uniqueClient,account_id:uniqueAccount,
 tenant_key:'ci-foreign-tenant',operation:'update',schema_version:1,
 erp_event_id:erpEventId}};
const headers={Authorization:'Bearer '+signingKey};

function sqlCount(table){
 const allowed={'crm_Accounts':'"crm_Accounts"','crm_Embeddings_Accounts':'"crm_Embeddings_Accounts"'};
 const selected=allowed[table];
 if(!selected)throw Error('CI_DATABASE_ALLOWLIST_VIOLATION');
 const raw=execFileSync('docker',['exec','-e','PGPASSWORD='+dbPassword,'nextcrm-runtime-db',
  'psql','-qAt','-X','-v','ON_ERROR_STOP=1','-U','nextcrm','-d','nextcrm',
  '-c','SELECT count(*) FROM '+selected],{encoding:'utf8',timeout:10000}).trim();
 assert.match(raw,/^\d+$/);
 return Number(raw);
}
const before={accounts:sqlCount('crm_Accounts'),embeddings:sqlCount('crm_Embeddings_Accounts')};
const submitted=await fetch(base+'/e/'+eventKey,{method:'POST',
 headers:{'Content-Type':'application/json'},body:JSON.stringify(event),
 signal:AbortSignal.timeout(10000)});
assert.equal(submitted.status,200,'Private CI-only Inngest server must accept synthetic event');
const delivery=await submitted.json();
assert.equal(delivery.ids?.length,1);
const receiptEventId=delivery.ids[0];
assert.match(String(receiptEventId||''),/^\w[\w.-]{5,}$/,
 'Inngest must return a stable identifier for the accepted event');
// The engine may assign its own ingestion ID. The returned ID is the authoritative
// lookup key; the business deduplication ID remains in the submitted event payload.

async function eventRuns(){
 const response=await fetch(base+'/v1/events/'+encodeURIComponent(receiptEventId)+'/runs',
  {headers,redirect:'error',cache:'no-store',signal:AbortSignal.timeout(5000)});
 if(response.status===404)return [];
 assert.equal(response.status,200,'CI Inngest engine must expose signed run evidence');
 const payload=await response.json();
 const rows=Array.isArray(payload.data)?payload.data:
  Array.isArray(payload.data?.runs)?payload.data.runs:
  Array.isArray(payload.runs)?payload.runs:null;
 assert.ok(rows,'Engine returned unexpected event run schema');
 return rows;
}

let failedRun=null;
for(let attempt=0;attempt<75;attempt++){
 const runs=await eventRuns();
 assert.ok(runs.length<=1,'An invalid event must not create two function runs');
 const run=runs[0];
 if(run){
  const state=String(run.status||'').toUpperCase();
  assert.notEqual(state,'COMPLETED',
   'Cross-tenant event must never be reported as a successful business receipt');
  if(state==='FAILED'){
   assert.equal(run.event_id,receiptEventId);
   assert.match(String(run.run_id||''),/^[0-9A-HJKMNP-TV-Z]{26}$/);
   failedRun=run;
   break;
  }
 }
 await new Promise(ok=>setTimeout(ok,1000));
}
assert.ok(failedRun,'Cross-tenant event must terminate FAILED via NonRetriableError');
await new Promise(ok=>setTimeout(ok,2000));
const finalRuns=await eventRuns();
assert.equal(finalRuns.length,1);
assert.equal(finalRuns[0].run_id,failedRun.run_id);
assert.equal(String(finalRuns[0].status).toUpperCase(),'FAILED');
assert.equal(sqlCount('crm_Accounts'),before.accounts,'Invalid tenant may not create any CRM account');
assert.equal(sqlCount('crm_Embeddings_Accounts'),before.embeddings,'Invalid tenant may not trigger embedding writes');
console.log('PASS: pinned real CI Inngest FAILED cross-tenant event without replay; no CRM/embedding writes; runId='+failedRun.run_id);
