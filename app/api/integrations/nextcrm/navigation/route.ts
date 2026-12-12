import { databasePool } from "../../../../../db/raw";
import { requestContext, respond, failure, type RequestContext } from "../../../../../lib/api/http";
import { getNextcrmInstanceKey } from "../../../../../lib/integrations/nextcrm/config";
import { moduleHash } from "../../../../../lib/navigation/catalog";

export const dynamic = "force-dynamic";

/** A link is shown only for a logged-in ERP principal with a verified CRM identity. */
export async function GET(request: Request) {
  let context: RequestContext | undefined;
  try {
    context = requestContext(request);
    // Only ERP-internal navigation is exposed to browsers. The NextCRM
    // credentials, Better Auth cookies, and HMAC bridge stay server-side.
    const href = "/" + moduleHash("Clientes e propostas");
    const instanceKey = getNextcrmInstanceKey();
    if (!/^[A-Za-z0-9_-]{3,128}$/.test(instanceKey))
      return respond({enabled:false,href:null,state:"not_configured",accessMode:"erp_only"},context);

    const authorized = await databasePool().query(
      `SELECT 1 FROM nextcrm_erp_identity_mappings
        WHERE erp_actor_id=$1 AND instance_key=$2
          AND active=true AND verified_at IS NOT NULL LIMIT 1`,
      [context.actorId,instanceKey],
    );
    if (!authorized.rowCount)
      return respond({enabled:false,href:null,state:"identity_mapping_required",accessMode:"erp_only"},context);
    // This is ERP-only integration, not an assertion of NextCRM browser SSO.
    return respond({enabled:true,href,state:"authorized",accessMode:"erp_only",sso:false},context);
  } catch(error) { return failure(error,context); }
}
