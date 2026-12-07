import {Pool} from 'pg';
import {nextcrmSyncRuntimeAllowed,processOutbox,pollRemoteProfiles} from '../lib/integrations/nextcrm/automatic-sync.ts';
import {provisionS28HmlServiceIdentity} from '../lib/integrations/nextcrm/hml-service-identity-provision.ts';
if(!nextcrmSyncRuntimeAllowed())throw Error('CISNE27_WORKER_REFUSES_UNAUTHORIZED_DATABASE');
const db=new Pool({connectionString:process.env.DATABASE_URL,max:3,connectionTimeoutMillis:5000});
try{
 const hmlIdentity=await provisionS28HmlServiceIdentity(db);
 if(hmlIdentity.state==='verified')console.info('CISNE_S28_HML_SERVICE_IDENTITY_VERIFIED',{newLinks:hmlIdentity.newLinks,requeued:hmlIdentity.requeued});
 const outgoing=await processOutbox(db);
 const incoming=await pollRemoteProfiles(db,12);
 console.log(JSON.stringify({event:'cisne.nextcrm.sync.cycle',outbox:outgoing,
  poll:incoming,at:new Date().toISOString()}));
 // A durable pending retry is not a crashed cron. Terminal failures retain nonzero exit status.
 if(outgoing.retried)console.warn('CISNE_SYNC_DEFERRED_RETRY',JSON.stringify({count:outgoing.retried}));
 if(outgoing.dead||incoming.pollErrors){
  console.error('CISNE_SYNC_TERMINAL_FAILURE',JSON.stringify({dead:outgoing.dead,pollErrors:incoming.pollErrors}));
  process.exitCode=1;
 }
}finally{await db.end();}
