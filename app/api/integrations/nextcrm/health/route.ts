import { requestContext,respond,failure,ApiError,type RequestContext } from "../../../../../lib/api/http";
import { getNextcrmBridgeConfig } from "../../../../../lib/integrations/nextcrm/config";
import { createNextcrmHttpDocumentVerifier,NextcrmBridgeUnavailable } from "../../../../../lib/integrations/nextcrm/nextcrm-http-document-verifier";
import { databasePool } from "../../../../../db/raw";

export const dynamic="force-dynamic";

/**
 * Authenticated, read-only machine-to-machine contract probe.
 * A guaranteed absent subject/document must return an HMAC-SIGNED 404 from
 * the real NextCRM API. Any network error, forged reply or unsigned 404 fails.
 * No fixtures or writes are ever issued to production.
 */
export async function GET(request:Request){
  let context:RequestContext|undefined;
  try{
    context=requestContext(request);
    const cfg=getNextcrmBridgeConfig();
    const approved=await databasePool().query(
      `SELECT 1 FROM nextcrm_erp_identity_mappings
       WHERE erp_actor_id=$1 AND instance_key=$2 AND active=true AND verified_at IS NOT NULL LIMIT 1`,
      [context.actorId,cfg.instanceKey],
    );
    if(!approved.rowCount)throw new ApiError(403,"NEXTCRM_IDENTITY_REQUIRED","Identidade CRM não aprovada.");
    const absent="00000000-0000-4000-8000-000000000001";
    const verifier=createNextcrmHttpDocumentVerifier(cfg);
    const evidence=await verifier.verifyDocumentForLink(absent,absent,absent,absent,cfg.instanceKey);
    if(evidence!==null)throw new NextcrmBridgeUnavailable();
    return respond({connected:true,signedDenialVerified:true,writeTested:false,
      mode:"read-only",environment:process.env.RAILWAY_ENVIRONMENT_NAME},context);
  }catch(e){
    if(e instanceof NextcrmBridgeUnavailable)
      return failure(new ApiError(503,"NEXTCRM_BRIDGE_UNAVAILABLE","A conexão assinada com NextCRM falhou."),context);
    return failure(e,context);
  }
}
