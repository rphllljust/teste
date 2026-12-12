import {z} from 'zod';
import {databasePool} from '../../../../../../db/raw';
import {ApiError,failure,requestContext,respond,type RequestContext} from '../../../../../../lib/api/http';
import {getNextcrmInstanceKey} from '../../../../../../lib/integrations/nextcrm/config';

export const runtime='nodejs',dynamic='force-dynamic';
const uuid=z.string().uuid();
const inputSchema=z.object({eventId:uuid}).strict();

// Explicit owner-initiated recovery for exhausted transient errors OR a
// previously missing identity that has now been approved. Never restart
// revoked mappings, ownership conflicts or already completed events.
// The worker still applies its normal tenant, identity, CRM ACL and version checks.
export async function POST(request:Request,{params}:{params:Promise<{id:string}>}){
 let context:RequestContext|undefined;
 try{
  context=requestContext(request,true);
  if(process.env.RAILWAY_ENVIRONMENT_NAME!=='homologation'||
     process.env.CISNE_HML_RELEASE_CHANNEL!=='superlote28')
   throw new ApiError(404,'NOT_FOUND','Reprocessamento não habilitado neste ambiente.');
  const {id}=await params;
  if(!uuid.safeParse(id).success)throw new ApiError(404,'NOT_FOUND','Cliente não encontrado.');
  const input=inputSchema.safeParse(await request.json().catch(()=>null));
  if(!input.success)throw new ApiError(400,'VALIDATION_FAILED','Evento de sincronização inválido.');
  const instance=getNextcrmInstanceKey();
  if(!instance)throw new ApiError(503,'NEXTCRM_UNAVAILABLE','Integração indisponível.');
  const result=await databasePool().query<{id:string}>(`
    UPDATE nextcrm_erp_sync_outbox o
    SET status='pending',attempts=0,available_at=now(),
      lease_until=NULL,last_error_code=NULL,processed_at=NULL
    WHERE o.id=$1 AND o.erp_client_id=$2 AND o.erp_owner_id=$3
      AND ((o.status='dead' AND o.last_error_code=ANY($4::text[]))
        OR (o.status='blocked' AND o.last_error_code IN ('IDENTITY_MAPPING_REQUIRED','OWNER_MAPPING_REVOKED')))
      AND EXISTS (
       SELECT 1 FROM clients c
       JOIN nextcrm_erp_identity_mappings i ON i.erp_actor_id=c.owner_id
         AND i.instance_key=$5 AND i.active=true AND i.verified_at IS NOT NULL
       WHERE c.id=o.erp_client_id AND c.owner_id=o.erp_owner_id
         AND c.status='active'
         AND (o.event_kind<>'client.changed' OR c.row_version=o.source_version)
      )
      AND NOT EXISTS (
       SELECT 1 FROM nextcrm_erp_client_account_mappings m
       WHERE m.erp_client_id=o.erp_client_id
         AND (m.erp_owner_id<>o.erp_owner_id OR m.instance_key<>$5
           OR m.active=false OR m.verified_at IS NULL)
      )
    RETURNING o.id`,[input.data.eventId,id,context.actorId,
      ['NEXTCRM_UNAVAILABLE','NEXTCRM_ACCOUNT_MISSING','NEXTCRM_PROFILE_MISSING',
       'UNEXPECTED_ERROR','LEASE_EXPIRED'],instance]);
  if(result.rowCount!==1)
   throw new ApiError(409,'NEXTCRM_RETRY_NOT_ALLOWED',
    'Evento não elegível. Verifique a situação do cliente e os vínculos empresariais.');
  console.info('CISNE_NEXTCRM_OUTBOX_OWNER_REQUEUED',JSON.stringify({
   erpEventId:input.data.eventId,ownerId:context.actorId}));
  return respond({queued:true,eventId:input.data.eventId,state:'pending'},context,202);
 }catch(error){return failure(error,context);}
}
