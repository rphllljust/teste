import { z } from 'zod';
import { database, databasePool } from '../../../../../db/raw';
import { ApiError, failure, fingerprint, jsonBody, requestContext, respond, type RequestContext } from '../../../../../lib/api/http';
import { getNextcrmInstanceKey } from '../../../../../lib/integrations/nextcrm/config';
import { createPostgresNextcrmLinkDependencies } from '../../../../../lib/integrations/nextcrm/postgres-mapped-dependencies';
import { createNextcrmHttpAccountVerifier, NextcrmAccountLookupUnavailable } from '../../../../../lib/integrations/nextcrm/nextcrm-http-account-verifier';

export const dynamic='force-dynamic';
const uuid=z.string().uuid();
const capture=z.object({action:z.literal('captureDossier'),key:uuid,id:uuid,opportunityId:uuid}).strict();
type TracePart={id:string;status:string;[key:string]:unknown};
type Dossier={
 opportunity:TracePart;proposal:TracePart|null;contract:TracePart|null;
 serviceOrders:TracePart[];measurements:TracePart[];invoices:TracePart[];
 nextcrm:{state:'not_configured'|'unmapped'|'unverified'|'verified_mapping'|'live_verified'|'unavailable'|'identity_missing'|'mapping_conflict';accountId?:string;};
 complete:boolean;missing:string[];observedAt:string;
};
function sessionEvidence(actorId:string){
 const mode=process.env.RAILWAY_ENVIRONMENT_NAME==='staging'
  ? process.env.CISNE_STAGING_AUTH_MODE==='individual'?'individual':'shared'
  : 'external';
 return {mode,individualSession:mode==='individual',actorId};
}
async function loadDossier(ownerId:string,opportunityId:string,checkNextcrm:boolean):Promise<Dossier>{
 const db=database();
 const op=await db.prepare('SELECT id,stage AS status,client_id AS "clientId",lead_id AS "leadId",title FROM crm_opportunities WHERE id=? AND owner_id=?').bind(opportunityId,ownerId).first<{id:string;status:string;clientId:string|null;leadId:string;title:string}>();
 if(!op)throw new ApiError(404,'NOT_FOUND','Oportunidade não encontrada ou não autorizada.');
 const p=await db.prepare('SELECT p.id,p.status,p.client_id AS "clientId" FROM crm_opportunity_proposals link JOIN proposals p ON p.id=link.proposal_id AND p.owner_id=link.owner_id WHERE link.owner_id=? AND link.opportunity_id=? LIMIT 1').bind(ownerId,opportunityId).first<{id:string;status:string;clientId:string}>();
 const contract=p?await db.prepare('SELECT id,status FROM contracts WHERE owner_id=? AND proposal_id=? ORDER BY created_at DESC,id DESC LIMIT 1').bind(ownerId,p.id).first<TracePart>():null;
 const orders=contract?(await db.prepare('SELECT id,status FROM service_orders WHERE owner_id=? AND contract_id=? ORDER BY created_at DESC,id DESC LIMIT 100').bind(ownerId,contract.id).all<TracePart>()).results:[];
 const measurements=contract?(await db.prepare('SELECT m.id,m.status,m.order_id AS "orderId" FROM measurements m JOIN service_orders o ON o.id=m.order_id WHERE o.owner_id=? AND o.contract_id=? ORDER BY m.created_at DESC,m.id DESC LIMIT 100').bind(ownerId,contract.id).all<TracePart>()).results:[];
 const invoices=contract?(await db.prepare('SELECT i.id,\'issued\' AS status,i.order_id AS "orderId",i.measurement_id AS "measurementId" FROM invoices i JOIN measurements m ON m.id=i.measurement_id JOIN service_orders o ON o.id=m.order_id AND o.id=i.order_id WHERE o.owner_id=? AND o.contract_id=? ORDER BY i.created_at DESC,i.id DESC LIMIT 100').bind(ownerId,contract.id).all<TracePart>()).results:[];
 let nextcrm:Dossier['nextcrm']={state:'unmapped'};
 const instanceKey=getNextcrmInstanceKey();
 if(!instanceKey)nextcrm={state:'not_configured'};
 else if(op.clientId){
  const mapped=await db.prepare('SELECT nextcrm_account_id AS "accountId",active,verified_at AS "verifiedAt" FROM nextcrm_erp_client_account_mappings WHERE erp_owner_id=? AND erp_client_id=? AND instance_key=? LIMIT 1').bind(ownerId,op.clientId,instanceKey).first<{accountId:string;active:boolean;verifiedAt:string|null}>();
  if(mapped?.active&&mapped.verifiedAt){
   nextcrm={state:'verified_mapping',accountId:mapped.accountId};
   if(checkNextcrm){
    const cfg={baseUrl:'http://nextcrm-web.railway.internal:3000',secret:process.env.CISNE_NEXTCRM_BRIDGE_SECRET??'',instanceKey,timeoutMs:3000};
    try{
     const identity=await createPostgresNextcrmLinkDependencies(databasePool(),ownerId,cfg).resolveMappedIdentity(ownerId);
     if(!identity)nextcrm={state:'identity_missing'};
     else{
      const verified=await createNextcrmHttpAccountVerifier(cfg).lookupAccountForClient(identity.nextcrmSubjectId,op.clientId,instanceKey);
      nextcrm=verified?.accountId===mapped.accountId?{state:'live_verified',accountId:mapped.accountId}:{state:'mapping_conflict'};
     }
    }catch(error){
     if(error instanceof NextcrmAccountLookupUnavailable)nextcrm={state:'unavailable'};
     else nextcrm={state:'unavailable'};
    }
   }
  }else if(mapped)nextcrm={state:'unverified'};
 }
 const missing:string[]=[];
 if(!p)missing.push('proposal');
 if(!contract)missing.push('contract');
 if(!orders.length)missing.push('service_order');
 if(!measurements.length)missing.push('measurement');
 if(!invoices.length)missing.push('invoice');
 if(nextcrm.state!=='live_verified')missing.push('nextcrm_live_proof');
 return {opportunity:{id:op.id,status:op.status,clientId:op.clientId,title:op.title},proposal:p,contract,serviceOrders:orders,measurements,invoices,nextcrm,complete:missing.length===0,missing,observedAt:new Date().toISOString()};
}

export async function GET(request:Request){
 let ctx:RequestContext|undefined;
 try{
  ctx=requestContext(request);
  const u=new URL(request.url);
  const opp=u.searchParams.get('opportunityId');
  if(!opp||!uuid.safeParse(opp).success)throw new ApiError(400,'VALIDATION_FAILED','Informe o ID da oportunidade.');
  const live=u.searchParams.get('verifyNextcrm')==='true';
  const dossier=await loadDossier(ctx.actorId,opp,live);
  const evidence=(await database().prepare('SELECT id,complete,nextcrm_live_verified AS "liveVerified",observed_at AS "observedAt" FROM crm_operational_chain_evidence WHERE owner_id=? AND opportunity_id=? ORDER BY observed_at DESC LIMIT 10').bind(ctx.actorId,opp).all()).results;
  return respond({dossier,evidence,session:sessionEvidence(ctx.actorId),integrationMode:'read_only_evidence',externalSyncAttempted:live},ctx);
 }catch(error){return failure(error,ctx);}
}

export async function POST(request:Request){
 let ctx:RequestContext|undefined;
 try{
  ctx=requestContext(request,true);
  const parsed=capture.safeParse(await jsonBody(request));
  if(!parsed.success)throw new ApiError(400,'VALIDATION_FAILED','Comando de evidência inválido.');
  const c=parsed.data;
  if(process.env.RAILWAY_ENVIRONMENT_NAME==='staging' && process.env.CISNE_STAGING_AUTH_MODE!=='individual')
   throw new ApiError(409,'INDIVIDUAL_AUTH_REQUIRED','Não é possível atestar fluxo com credencial coletiva.');
  const dossier=await loadDossier(ctx.actorId,c.opportunityId,true);
  const hash=await fingerprint({actorId:ctx.actorId,command:c});
  const result=await database().transaction(async q=>{
   const reserved=await q('INSERT INTO crm_tier1_command_receipts(id,owner_id,request_hash,action) VALUES($1,$2,$3,$4) ON CONFLICT(id) DO NOTHING RETURNING id',[c.key,ctx!.actorId,hash,c.action]);
   if(!reserved.rowCount){
    const old=await q('SELECT owner_id,request_hash,result FROM crm_tier1_command_receipts WHERE id=$1',[c.key]);
    if(!old.rowCount||old.rows[0].owner_id!==ctx!.actorId||old.rows[0].request_hash!==hash||!old.rows[0].result)throw new ApiError(409,'IDEMPOTENCY_CONFLICT','Chave já usada.');
    return old.rows[0].result;
   }
   const owned=await q('SELECT id FROM crm_opportunities WHERE id=$1 AND owner_id=$2 FOR SHARE',[c.opportunityId,ctx!.actorId]);
   if(!owned.rowCount)throw new ApiError(404,'NOT_FOUND','Oportunidade não encontrada.');
   const created=await q('INSERT INTO crm_operational_chain_evidence(id,owner_id,opportunity_id,actor_id,snapshot,complete,nextcrm_live_verified,correlation_id) VALUES($1,$2,$3,$4,$5,$6,$7,$8) ON CONFLICT(id) DO NOTHING RETURNING id',[c.id,ctx!.actorId,c.opportunityId,ctx!.actorId,JSON.stringify(dossier),dossier.complete,dossier.nextcrm.state==='live_verified',ctx!.correlationId]);
   if(!created.rowCount)throw new ApiError(409,'ALREADY_EXISTS','Evidência já cadastrada.');
   const receipt={id:c.id,complete:dossier.complete,missing:dossier.missing,observedAt:dossier.observedAt};
   await q('UPDATE crm_tier1_command_receipts SET result=$1 WHERE id=$2 AND owner_id=$3',[JSON.stringify(receipt),c.key,ctx!.actorId]);
   return receipt;
  });
  return respond({result},ctx,201);
 }catch(error){return failure(error,ctx);}
}
