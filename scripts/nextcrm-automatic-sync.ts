import {Pool} from 'pg';
import {nextcrmSyncRuntimeAllowed,processOutbox,pollRemoteProfiles} from '../lib/integrations/nextcrm/automatic-sync.ts';
import {provisionS28HmlServiceIdentity} from '../lib/integrations/nextcrm/hml-service-identity-provision.ts';
import {provisionS30HmlIsolatedTenants} from '../lib/integrations/nextcrm/hml-tenant-identity-provision.ts';
if(!nextcrmSyncRuntimeAllowed())throw Error('CISNE27_WORKER_REFUSES_UNAUTHORIZED_DATABASE');
const db=new Pool({connectionString:process.env.DATABASE_URL,max:3,connectionTimeoutMillis:5000});
try{
 const hmlIdentity=await provisionS28HmlServiceIdentity(db);
 if(hmlIdentity.state==='verified')console.info('CISNE_S28_HML_SERVICE_IDENTITY_VERIFIED',{newLinks:hmlIdentity.newLinks,requeued:hmlIdentity.requeued});
 // Explicit opt-in only: require two independently owned companies and never
 // replace existing S28/real principals. Fail the cron before outbox on conflict.
 const isolated=await provisionS30HmlIsolatedTenants(db);
 if(isolated.state==='verified')console.info('CISNE_S30_HML_ISOLATED_TENANT_PRINCIPALS',isolated);
 // Each five-minute cron may need to complete client.changed and the
 // dependent account.approved event. Processing a single claimed batch can
 // defer the approval to the next cron, exceeding the strict 5-minute E2E.
 // Drain only AVAILABLE events, using the existing SKIP LOCKED claim,
 // per-event authorization, idempotency, lease/retry rules and MAX_ATTEMPTS.
 // Bound both follow-up claims and wall time to avoid overlapping cron cycles.
 const drainStart=Date.now();
 const outgoing=await processOutbox(db);
 let outboxPasses=1;
 while(outboxPasses<3 && outgoing.attempted>0 && Date.now()-drainStart<120000){
  const next=await processOutbox(db);
  outboxPasses++;
  for(const key of ['attempted','completed','blocked','retried','dead','polled','mirrored','pollErrors'] as const)
   outgoing[key]+=next[key];
  if(next.attempted===0)break;
 }
 console.info('CISNE_SYNC_OUTBOX_BOUNDED_DRAIN',JSON.stringify({
  passes:outboxPasses,attempted:outgoing.attempted,completed:outgoing.completed,
  blocked:outgoing.blocked,retried:outgoing.retried,dead:outgoing.dead,
  boundedMaxPasses:3,maxAdditionalClaimWindowSeconds:120,
 }));
 const incoming=await pollRemoteProfiles(db,12);
 // Aggregate-only queue telemetry. The five-minute HML schedule and bounded
 // claim size can delay newly created clients behind a pending backlog.
 // Log no client IDs, names, account data, session material or credentials.
 const backlog=await db.query<{
   pending:string;processing:string;blocked:string;dead:string;oldestPendingSeconds:string;
 }>(`SELECT count(*) FILTER (WHERE status='pending')::text AS pending,
    count(*) FILTER (WHERE status='processing')::text AS processing,
    count(*) FILTER (WHERE status='blocked')::text AS blocked,
    count(*) FILTER (WHERE status='dead')::text AS dead,
    COALESCE(floor(extract(epoch from
      now() - (min(occurred_at) FILTER (WHERE status='pending')))),0)::text AS "oldestPendingSeconds"
   FROM nextcrm_erp_sync_outbox`);
 const counts=backlog.rows[0];
 console.info('CISNE_SYNC_OUTBOX_QUEUE_HEALTH',JSON.stringify({
   pending:Number(counts.pending),processing:Number(counts.processing),
   blocked:Number(counts.blocked),dead:Number(counts.dead),
   oldestPendingSeconds:Number(counts.oldestPendingSeconds),
 }));
 console.log(JSON.stringify({event:'cisne.nextcrm.sync.cycle',outbox:outgoing,
  poll:incoming,at:new Date().toISOString()}));
 // A durable pending retry is not a crashed cron. Terminal failures retain nonzero exit status.
 if(outgoing.retried)console.warn('CISNE_SYNC_DEFERRED_RETRY',JSON.stringify({count:outgoing.retried}));
 if(outgoing.dead||incoming.pollErrors){
  console.error('CISNE_SYNC_TERMINAL_FAILURE',JSON.stringify({dead:outgoing.dead,pollErrors:incoming.pollErrors}));
  process.exitCode=1;
 }
}finally{await db.end();}
