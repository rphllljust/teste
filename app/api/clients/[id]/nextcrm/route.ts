import { z } from 'zod';
import { databasePool } from '../../../../../db/raw';
import { ApiError, failure, requestContext, respond, type RequestContext } from '../../../../../lib/api/http';
import { getNextcrmInstanceKey, getNextcrmBridgeConfig } from '../../../../../lib/integrations/nextcrm/config';
import { createNextcrmHttpAccountVerifier, NextcrmAccountLookupUnavailable } from '../../../../../lib/integrations/nextcrm/nextcrm-http-account-verifier';
import { canonicalCrmRelationshipSnapshot, digestCrmRelationshipSnapshot } from '../../../../../lib/integrations/nextcrm/crm-profile-mirror';

export const dynamic = 'force-dynamic';
const uuid = z.string().uuid();

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  let context: RequestContext | undefined;
  try {
    context = requestContext(request);
    const { id } = await params;
    if (!uuid.safeParse(id).success) throw new ApiError(400, 'VALIDATION_FAILED', 'Identificador do cliente inválido.');
    const instanceKey = getNextcrmInstanceKey();
    if (!instanceKey) return respond({ mapped: false, state: 'not_configured', message: 'A integração NextCRM não está configurada neste ambiente.' }, context);
    const pool = databasePool();
    const owned = await pool.query(
      "SELECT id FROM clients WHERE id=$1 AND owner_id=$2 AND status='active' LIMIT 1",
      [id, context.actorId],
    );
    if (!owned.rows[0]) throw new ApiError(404, 'NOT_FOUND', 'Cliente não encontrado.');
    // S29 HML-only provenance: never expose detailed outbox rows to production clients.
    const hmlEvidence = process.env.RAILWAY_ENVIRONMENT_NAME === 'homologation' &&
      process.env.CISNE_HML_RELEASE_CHANNEL === 'superlote28';
    const queued = await pool.query(`
      SELECT id AS "eventId",event_kind AS "eventKind",source_version AS "sourceVersion",
        status,attempts,last_error_code AS "lastErrorCode",occurred_at AS "occurredAt",
        processed_at AS "processedAt"
      FROM nextcrm_erp_sync_outbox
      WHERE erp_client_id=$1 AND erp_owner_id=$2
      ORDER BY occurred_at DESC,id DESC LIMIT $3
    `,[id,context.actorId,hmlEvidence ? 16 : 1]);
    const sync = queued.rows[0] ? {
      eventId:queued.rows[0].eventId,eventKind:queued.rows[0].eventKind,
      sourceVersion:Number(queued.rows[0].sourceVersion),
      status:queued.rows[0].status,attempts:queued.rows[0].attempts,
      lastErrorCode:queued.rows[0].lastErrorCode,
      occurredAt:queued.rows[0].occurredAt,processedAt:queued.rows[0].processedAt,
    } : null;
    const outboxEvidence = hmlEvidence ? {outboxEvents:queued.rows.map(row=>({
      eventId:row.eventId,eventKind:row.eventKind,sourceVersion:Number(row.sourceVersion),
      status:row.status,attempts:Number(row.attempts),processedAt:row.processedAt,
      lastErrorCode:row.lastErrorCode,
    }))} : {};
    const mapping = await pool.query(`
      SELECT m.nextcrm_account_id AS "accountId", m.instance_key AS "instanceKey", m.verified_at AS "verifiedAt"
      FROM nextcrm_erp_client_account_mappings m
      JOIN clients c ON c.id=m.erp_client_id AND c.owner_id=m.erp_owner_id
      WHERE m.erp_client_id=$1 AND m.erp_owner_id=$2 AND m.instance_key=$3
        AND m.active=true AND m.verified_at IS NOT NULL AND c.status='active'
      LIMIT 1
    `, [id, context.actorId, instanceKey]);
    if (!mapping.rows[0]) return respond({ mapped: false,
      state: 'not_linked',sync,...outboxEvidence,
      message: sync?.status==='pending'||sync?.status==='processing'
       ? 'Vinculação automática em processamento.' :
        'Vínculo NextCRM pendente de identidade empresarial aprovada.' }, context);
    const identity = await pool.query(`SELECT nextcrm_subject_id AS "subjectId" FROM nextcrm_erp_identity_mappings WHERE erp_actor_id=$1 AND instance_key=$2 AND active=true AND verified_at IS NOT NULL LIMIT 1`, [context.actorId, instanceKey]);
    const subjectId = identity.rows[0]?.subjectId;
    if (!subjectId) return respond({ mapped: false, state: 'unavailable',sync,...outboxEvidence, message: 'A identidade empresarial NextCRM não está disponível.' }, context);
    const evidence = await createNextcrmHttpAccountVerifier(getNextcrmBridgeConfig()).lookupAccountForClient(subjectId, id, instanceKey);
    if (!evidence || evidence.accountId !== mapping.rows[0].accountId) return respond({ mapped: false, state: 'invalid',sync,...outboxEvidence, message: 'O vínculo NextCRM não pôde ser confirmado pelo serviço autorizado.' }, context);
    if (!evidence.profile) {
      return respond({mapped:true,state:'profile_unavailable',mapping:mapping.rows[0],sync,...outboxEvidence,
        profile:null,mirror:null},context);
    }
    const remoteDigest=digestCrmRelationshipSnapshot(canonicalCrmRelationshipSnapshot(evidence.profile));
    const local=await pool.query(`
      SELECT fields_sha256 AS "digest",revision,last_synced_at AS "lastSyncedAt"
      FROM nextcrm_erp_client_profile_snapshots
      WHERE erp_client_id=$1 AND erp_owner_id=$2
        AND instance_key=$3 AND nextcrm_account_id=$4 LIMIT 1
    `,[id,context.actorId,instanceKey,evidence.accountId]);
    const mirror=local.rows[0]??null;
    return respond({mapped:true,
      state:mirror?.digest===remoteDigest?'synchronized':'reconciliation_required',
      mapping:mapping.rows[0],sync,...outboxEvidence,
      ...(hmlEvidence?{accountCount:evidence.accountCount??null}:{}),profile:evidence.profile,
      mirror:mirror?{digest:mirror.digest,revision:Number(mirror.revision),
        lastSyncedAt:mirror.lastSyncedAt}:null,
      remoteDigest,requiresReconciliation:mirror?.digest!==remoteDigest},context);
  } catch (error) {
    if (error instanceof NextcrmAccountLookupUnavailable) return failure(new ApiError(503, 'NEXTCRM_UNAVAILABLE', 'O NextCRM está temporariamente indisponível.'), context);
    return failure(error, context);
  }
}
