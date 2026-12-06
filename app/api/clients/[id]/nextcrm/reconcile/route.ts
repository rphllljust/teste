import { z } from 'zod';
import { databasePool } from '../../../../../../db/raw';
import {
  ApiError, failure, jsonBody, requestContext, respond, type RequestContext,
} from '../../../../../../lib/api/http';
import { getNextcrmBridgeConfig } from '../../../../../../lib/integrations/nextcrm/config';
import {
  NextcrmAccountLookupUnavailable, createNextcrmHttpAccountVerifier,
} from '../../../../../../lib/integrations/nextcrm/nextcrm-http-account-verifier';
import {
  canonicalCrmRelationshipSnapshot, digestCrmRelationshipSnapshot,
} from '../../../../../../lib/integrations/nextcrm/crm-profile-mirror';

export const dynamic = 'force-dynamic';
const UUID = z.string().uuid();
const HASH = z.string().regex(/^[a-f0-9]{64}$/);
const input = z.object({
  key: UUID,
  expectedHash: HASH.nullable(),
}).strict();

/**
 * Pull only CRM-owned relationship attributes into a separately auditable
 * ERP mirror. Never modify clients, contracts, OS states, or tax identifiers.
 * An approved actor and TWO approved mappings are required.
 *
 * A caller must supply the current expectedHash (or null for first sync).
 * This is a deliberate manual reconciliation, not an indiscriminate
 * bidirectional automatic feed. The ERP->CRM PATCH command is separate.
 */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  let context: RequestContext | undefined;
  try {
    context = requestContext(request, true);
    const { id } = await params;
    if (!UUID.safeParse(id).success) throw new ApiError(400, 'VALIDATION_FAILED', 'Cliente inválido.');
    const parsed = input.safeParse(await jsonBody(request));
    if (!parsed.success) throw new ApiError(400, 'VALIDATION_FAILED', 'Comando de conciliação inválido.');

    const config = getNextcrmBridgeConfig();
    const db = databasePool();

    // Signed network lookup happens BEFORE the local transaction to avoid
    // holding PostgreSQL locks during network latency. Authorization and
    // account identity are rechecked under lock before any write.
    const identity = await db.query(`
      SELECT i.nextcrm_subject_id AS "subjectId",
             m.nextcrm_account_id AS "accountId"
      FROM clients c
      JOIN nextcrm_erp_client_account_mappings m
        ON m.erp_client_id=c.id AND m.erp_owner_id=c.owner_id
      JOIN nextcrm_erp_identity_mappings i
        ON i.erp_actor_id=c.owner_id AND i.instance_key=m.instance_key
      WHERE c.id=$1 AND c.owner_id=$2 AND c.status='active'
        AND m.instance_key=$3 AND m.active=true AND m.verified_at IS NOT NULL
        AND i.active=true AND i.verified_at IS NOT NULL
      LIMIT 1
    `, [id, context.actorId, config.instanceKey]);
    const approved = identity.rows[0] as {subjectId?:string;accountId?:string}|undefined;
    if (!approved?.subjectId || !approved.accountId)
      throw new ApiError(403, 'NEXTCRM_MAPPING_REQUIRED', 'Identidade e conta NextCRM aprovadas são necessárias.');

    const verifier = createNextcrmHttpAccountVerifier(config);
    const external = await verifier.lookupAccountForClient(approved.subjectId, id, config.instanceKey);
    if (!external || external.accountId !== approved.accountId || !external.profile)
      throw new ApiError(409, 'NEXTCRM_ACCOUNT_CONFLICT', 'Vínculo ou perfil NextCRM não confirmado.');

    const snapshot = canonicalCrmRelationshipSnapshot(external.profile);
    const digest = digestCrmRelationshipSnapshot(snapshot);
    const requestHash = digestCrmRelationshipSnapshot({
      ...snapshot, // requestHash must not depend on the externally mutable profile
    });
    // Stable request fingerprint is bound to client/actor/key/expected version.
    const { createHash } = await import('node:crypto');
    const fingerprint = createHash('sha256').update(JSON.stringify([
      context.actorId, id, config.instanceKey, approved.accountId,
      parsed.data.expectedHash,
    ])).digest('hex');

    const client = await db.connect();
    try {
      await client.query('BEGIN');
      // Serializes first-time upserts as well as concurrent updated snapshots.
      await client.query('SELECT pg_advisory_xact_lock(hashtext($1))',
        [config.instanceKey + ':' + context.actorId + ':' + id]);

      const confirmed = await client.query(`
        SELECT m.nextcrm_account_id AS "accountId",
               i.nextcrm_subject_id AS "subjectId"
        FROM clients c
        JOIN nextcrm_erp_client_account_mappings m
          ON m.erp_client_id=c.id AND m.erp_owner_id=c.owner_id
        JOIN nextcrm_erp_identity_mappings i
          ON i.erp_actor_id=c.owner_id AND i.instance_key=m.instance_key
        WHERE c.id=$1 AND c.owner_id=$2 AND c.status='active'
          AND m.instance_key=$3 AND m.active=true AND m.verified_at IS NOT NULL
          AND i.active=true AND i.verified_at IS NOT NULL
        FOR SHARE OF c,m,i
      `, [id, context.actorId, config.instanceKey]);
      const valid = confirmed.rows[0];
      if (!valid || valid.accountId !== approved.accountId ||
          valid.subjectId !== approved.subjectId)
        throw new ApiError(403, 'NEXTCRM_MAPPING_REVOKED', 'O vínculo foi alterado ou revogado.');

      const previousCommand = await client.query(`
        SELECT erp_client_id,erp_actor_id,instance_key,nextcrm_account_id,
               request_hash,outcome,revision,synced_hash
        FROM nextcrm_erp_profile_sync_events WHERE command_id=$1
      `, [parsed.data.key]);
      if (previousCommand.rowCount) {
        const earlier = previousCommand.rows[0];
        if (earlier.erp_client_id!==id || earlier.erp_actor_id!==context.actorId ||
            earlier.instance_key!==config.instanceKey ||
            earlier.nextcrm_account_id!==approved.accountId ||
            earlier.request_hash!==fingerprint)
          throw new ApiError(409, 'IDEMPOTENCY_CONFLICT', 'Chave já utilizada por outro comando.');
        await client.query('COMMIT');
        return respond({state:'synchronized',outcome:earlier.outcome,
          revision:Number(earlier.revision),digest:earlier.synced_hash,replayed:true},
          context);
      }

      const existing = await client.query(`
        SELECT erp_owner_id,nextcrm_account_id,fields_sha256,revision
        FROM nextcrm_erp_client_profile_snapshots
        WHERE erp_client_id=$1 AND instance_key=$2 FOR UPDATE
      `, [id, config.instanceKey]);
      const prior=existing.rows[0];
      if (prior && (prior.erp_owner_id!==context.actorId ||
          prior.nextcrm_account_id!==approved.accountId))
        throw new ApiError(409, 'NEXTCRM_MAPPING_CONFLICT', 'O espelho pertence a outro vínculo.');
      if ((prior?.fields_sha256 ?? null)!==parsed.data.expectedHash)
        throw new ApiError(409, 'VERSION_CONFLICT', 'O perfil foi modificado. Atualize antes de conciliar.');

      const outcome = !prior ? 'created' :
        prior.fields_sha256===digest ? 'unchanged' : 'updated';
      let revision = prior ? Number(prior.revision) : 1;
      if (outcome==='created') {
        await client.query(`
          INSERT INTO nextcrm_erp_client_profile_snapshots
            (erp_client_id,erp_owner_id,instance_key,nextcrm_account_id,
             relationship_fields,fields_sha256,revision,last_correlation_id)
          VALUES ($1,$2,$3,$4,$5::jsonb,$6,1,$7)
        `, [id,context.actorId,config.instanceKey,approved.accountId,
          JSON.stringify(snapshot),digest,context.correlationId]);
      } else if (outcome==='updated') {
        revision += 1;
        await client.query(`
          UPDATE nextcrm_erp_client_profile_snapshots
          SET relationship_fields=$1::jsonb,fields_sha256=$2,revision=$3,
              last_synced_at=now(),last_correlation_id=$4
          WHERE erp_client_id=$5 AND erp_owner_id=$6 AND instance_key=$7
            AND nextcrm_account_id=$8
        `, [JSON.stringify(snapshot),digest,revision,context.correlationId,
          id,context.actorId,config.instanceKey,approved.accountId]);
      }
      await client.query(`
        INSERT INTO nextcrm_erp_profile_sync_events
          (command_id,erp_client_id,erp_actor_id,instance_key,nextcrm_account_id,
           request_hash,previous_hash,synced_hash,outcome,revision,correlation_id)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
      `, [parsed.data.key,id,context.actorId,config.instanceKey,approved.accountId,
        fingerprint,prior?.fields_sha256 ?? null,digest,outcome,revision,context.correlationId]);
      await client.query('COMMIT');
      return respond({state:'synchronized',outcome,revision,digest,replayed:false},context);
    } catch (err) { await client.query('ROLLBACK').catch(()=>{}); throw err; }
    finally { client.release(); }
  } catch (error) {
    if (error instanceof NextcrmAccountLookupUnavailable)
      return failure(new ApiError(503,'NEXTCRM_UNAVAILABLE','NextCRM indisponível para conciliação.'),context);
    return failure(error, context);
  }
}
