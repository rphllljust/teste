import { databasePool } from "../../../../../db/raw";
import { requestContext, respond, failure, type RequestContext } from "../../../../../lib/api/http";
import { getNextcrmInstanceKey } from "../../../../../lib/integrations/nextcrm/config";
import { resolveNextcrmNavigationHref } from "../../../../../lib/integrations/nextcrm/public-navigation";

export const dynamic = "force-dynamic";

/** A link is shown only for a logged-in ERP principal with a verified CRM identity. */
export async function GET(request: Request) {
  let context: RequestContext | undefined;
  try {
    context = requestContext(request);
    const href = resolveNextcrmNavigationHref(
      process.env.RAILWAY_ENVIRONMENT_NAME,
      process.env.CISNE_NEXTCRM_PUBLIC_URL,
    );
    const instanceKey = getNextcrmInstanceKey();
    if (!href || !/^[A-Za-z0-9_-]{3,128}$/.test(instanceKey))
      return respond({enabled:false,href:null,state:"not_configured"},context);

    const authorized = await databasePool().query(
      `SELECT 1 FROM nextcrm_erp_identity_mappings
        WHERE erp_actor_id=$1 AND instance_key=$2
          AND active=true AND verified_at IS NOT NULL LIMIT 1`,
      [context.actorId,instanceKey],
    );
    if (!authorized.rowCount)
      return respond({enabled:false,href:null,state:"identity_mapping_required"},context);
    // NextCRM has an independent user session. This does NOT grant SSO.
    return respond({enabled:true,href,state:"authorized",sso:false},context);
  } catch(error) { return failure(error,context); }
}
