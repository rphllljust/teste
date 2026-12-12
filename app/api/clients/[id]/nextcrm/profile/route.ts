import { z } from 'zod';
import type { PoolClient } from 'pg';
import { database, databasePool } from '../../../../../../db/raw';
import {
  ApiError, failure, jsonBody, requestContext, respond, type RequestContext,
} from '../../../../../../lib/api/http';
import { getNextcrmInstanceKey, getNextcrmBridgeConfig } from '../../../../../../lib/integrations/nextcrm/config';
import {
  createPostgresNextcrmLinkDependencies,
} from '../../../../../../lib/integrations/nextcrm/postgres-mapped-dependencies';
import {
  NextcrmAccountLookupUnavailable,
  createNextcrmHttpAccountVerifier,
} from '../../../../../../lib/integrations/nextcrm/nextcrm-http-account-verifier';

export const dynamic = 'force-dynamic';

type RouteContext = { params: Promise<{ id: string }> };
const uuid = z.string().uuid();
const changes = z.record(
  z.string().regex(/^[A-Za-z][A-Za-z0-9]{0,40}$/),
  z.string().max(500).nullable(),
).superRefine((value, ctx) => {
  const allowed = new Set([
    'officePhone', 'website', 'fax', 'email', 'billingStreet',
    'billingPostalCode', 'billingCity', 'billingState', 'billingCountry',
    'shippingStreet', 'shippingPostalCode', 'shippingCity',
    'shippingState', 'shippingCountry', 'description', 'annualRevenue',
    'memberOf', 'vat', 'companyId',
  ]);
  for (const key of Object.keys(value)) {
    if (!allowed.has(key)) ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'Campo CRM não permitido.', path: [key] });
  }
  if (!Object.keys(value).length) ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'Informe ao menos um campo CRM.' });
});
const inputSchema = z.object({ key: uuid, changes }).strict();

type AccountMapping = {
  accountId: string;
  instanceKey: string;
  ownerId: string;
  verifiedAt: string | null;
  active: boolean;
};

/** The account-creation endpoint must never double as an approval endpoint. */
function assertApprovedMapping(mapping: AccountMapping, actorId: string, instanceKey: string) {
  if (mapping.ownerId !== actorId || mapping.instanceKey !== instanceKey)
    throw new ApiError(409, 'NEXTCRM_MAPPING_CONFLICT', 'O cliente possui um vínculo NextCRM diferente.');
  if (!mapping.active || !mapping.verifiedAt)
    throw new ApiError(403, 'NEXTCRM_MAPPING_REVOKED', 'O vínculo NextCRM exige reaprovação empresarial.');
}

export async function PATCH(request: Request, { params }: RouteContext) {
  let context: RequestContext | undefined;
  try {
    context = requestContext(request, true);
    const { id } = await params;
    if (!uuid.safeParse(id).success) {
      throw new ApiError(400, 'VALIDATION_FAILED', 'Identificador do cliente inválido.');
    }
    const parsed = inputSchema.safeParse(await jsonBody(request));
    if (!parsed.success) {
      throw new ApiError(400, 'VALIDATION_FAILED', 'Alteração CRM inválida.');
    }
    const instanceKey = getNextcrmInstanceKey();
    if (!instanceKey) {
      throw new ApiError(503, 'NEXTCRM_NOT_CONFIGURED', 'A instância NextCRM não está configurada.');
    }

    const mapping = await database().prepare(`
      SELECT m.nextcrm_account_id AS "accountId"
        FROM nextcrm_erp_client_account_mappings m
        JOIN clients c ON c.id=m.erp_client_id AND c.owner_id=m.erp_owner_id
       WHERE m.erp_client_id=? AND m.erp_owner_id=? AND m.instance_key=?
         AND m.active=true AND m.verified_at IS NOT NULL AND c.status='active'
       LIMIT 1
    `).bind(id, context.actorId, instanceKey).first<{accountId:string}>();
    if (!mapping) throw new ApiError(409, 'NEXTCRM_MAPPING_REQUIRED', 'Vincule o cliente a uma conta NextCRM antes de editar os dados CRM.');

    const dependencies = createPostgresNextcrmLinkDependencies(databasePool(), context.actorId, getNextcrmBridgeConfig());
    const identity = await dependencies.resolveMappedIdentity(context.actorId);
    if (!identity) throw new ApiError(403, 'NEXTCRM_IDENTITY_REQUIRED', 'A identidade empresarial NextCRM não está disponível.');

    const verifier = createNextcrmHttpAccountVerifier(getNextcrmBridgeConfig());
    const evidence = await verifier.lookupAccountForClient(identity.nextcrmSubjectId, id, instanceKey);
    if (!evidence || evidence.accountId !== mapping.accountId) {
      throw new ApiError(409, 'NEXTCRM_MAPPING_CONFLICT', 'A conta CRM confirmada não corresponde ao vínculo do cliente.');
    }
    // The read-only HMAC preflight can race with a second-owner revocation.
    // Hold a lock on the exact approved mapping through the remote write and
    // its verification. Approval/revocation locks these same PostgreSQL rows.
    // A request already writing completes BEFORE a revocation may commit;
    // an operation whose preflight races a committed revoke never writes.
    return await database().transaction(async query => {
      const locked = await query(`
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
        FOR UPDATE OF m FOR SHARE OF c,i
      `, [id, context!.actorId, instanceKey]);
      const approved = locked.rows[0] as {accountId:string;subjectId:string}|undefined;
      if (!approved || approved.accountId !== mapping.accountId ||
          approved.subjectId !== identity.nextcrmSubjectId) {
        throw new ApiError(409, 'NEXTCRM_MAPPING_REVOKED',
          'O vínculo empresarial mudou antes da alteração CRM.');
      }
      await verifier.updateAccountForClient(
        identity.nextcrmSubjectId, id, instanceKey, mapping.accountId, parsed.data.changes,
      );
      const refreshed = await verifier.lookupAccountForClient(identity.nextcrmSubjectId, id, instanceKey);
      if (!refreshed || refreshed.accountId !== mapping.accountId) {
        throw new ApiError(503, 'NEXTCRM_PROFILE_REFRESH_FAILED',
          'A atualização foi enviada, mas não pôde ser confirmada pelo NextCRM.');
      }
      return respond({
        mapped: true,
        state: 'synchronized',
        accountId: mapping.accountId,
        profile: refreshed.profile,
        refreshPolicy: ['clients.detail'],
      }, context!);
    });
  } catch (error) {
    if (error instanceof NextcrmAccountLookupUnavailable) {
      return failure(new ApiError(503, 'NEXTCRM_UNAVAILABLE', 'O NextCRM não pôde confirmar a alteração.'), context);
    }
    return failure(error, context);
  }
}


export async function POST(request: Request, { params }: RouteContext) {
  let context: RequestContext | undefined;
  let client: PoolClient | undefined;
  try {
    context = requestContext(request, true);
    const { id } = await params;
    if (!uuid.safeParse(id).success) throw new ApiError(400, 'VALIDATION_FAILED', 'Identificador do cliente inválido.');
    const parsed = inputSchema.safeParse(await jsonBody(request));
    if (!parsed.success) throw new ApiError(400, 'VALIDATION_FAILED', 'Dados CRM inválidos.');
    const instanceKey = getNextcrmInstanceKey();
    if (!instanceKey) throw new ApiError(503, 'NEXTCRM_NOT_CONFIGURED', 'A instância NextCRM não está configurada.');

    const config = getNextcrmBridgeConfig();
    const pool = databasePool();
    const identity = await createPostgresNextcrmLinkDependencies(pool, context.actorId, config).resolveMappedIdentity(context.actorId);
    if (!identity) throw new ApiError(403, 'NEXTCRM_IDENTITY_REQUIRED', 'O contexto empresarial ainda não possui identidade NextCRM aprovada.');

    const owned = await pool.query(
      'SELECT legal_name AS "legalName" FROM clients WHERE id=$1 AND owner_id=$2 AND status=$3',
      [id, context.actorId, 'active'],
    );
    if (!owned.rows[0]) throw new ApiError(404, 'NOT_FOUND', 'Cliente não encontrado.');

    // Inspect ALL existing mappings, including revoked ones. Filtering by active
    // here allowed POST to silently reapprove an inactive mapping via UPSERT.
    const existing = await pool.query<AccountMapping>(
      `SELECT nextcrm_account_id AS "accountId",instance_key AS "instanceKey",
         erp_owner_id AS "ownerId",verified_at AS "verifiedAt",active
       FROM nextcrm_erp_client_account_mappings WHERE erp_client_id=$1 LIMIT 1`,
      [id],
    );
    const verifier = createNextcrmHttpAccountVerifier(config);
    if (existing.rows[0]) {
      assertApprovedMapping(existing.rows[0], context.actorId, instanceKey);
      // The read-only remote attestation must not acknowledge a link that
      // another owner revoked while the HTTP lookup was in flight. Lock the
      // same exact mapping, client and identity rows as the approval route.
      const current = await database().transaction(async query => {
        const locked = await query(`
          SELECT m.nextcrm_account_id AS "accountId",m.verified_at AS "verifiedAt",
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
        `, [id, context!.actorId, instanceKey]);
        const approved = locked.rows[0] as {
          accountId:string;verifiedAt:string|Date;subjectId:string
        }|undefined;
        if (!approved || approved.accountId !== existing.rows[0].accountId ||
            approved.subjectId !== identity.nextcrmSubjectId)
          throw new ApiError(403, 'NEXTCRM_MAPPING_REVOKED',
            'A aprovação empresarial mudou durante a confirmação CRM.');
        const external = await verifier.lookupAccountForClient(identity.nextcrmSubjectId, id, instanceKey);
        if (!external || external.accountId !== approved.accountId)
          throw new ApiError(409, 'NEXTCRM_MAPPING_CONFLICT',
            'A conta NextCRM aprovada não pôde ser confirmada.');
        return approved;
      });
      return respond({ mapped: true, created: false, state: 'synchronized', mapping: {
        accountId: current.accountId, instanceKey, verifiedAt: current.verifiedAt,
      }}, context);
    }
    const created = await verifier.createAccountForClient(
      identity.nextcrmSubjectId, id, instanceKey, owned.rows[0].legalName, parsed.data.changes,
    );
    const evidence = await verifier.lookupAccountForClient(identity.nextcrmSubjectId, id, instanceKey);
    if (!evidence || evidence.accountId !== created.accountId) {
      throw new ApiError(503, 'NEXTCRM_PROFILE_REFRESH_FAILED', 'A conta foi criada, mas não pôde ser confirmada pelo NextCRM.');
    }

    client = await pool.connect();
    await client.query('BEGIN');
    // Network requests are complete; lock and revalidate the actor approval
    // and ERP client state before any account mapping may be persisted.
    const approved = await client.query<{subjectId:string}>(`
      SELECT i.nextcrm_subject_id AS "subjectId"
      FROM clients c JOIN nextcrm_erp_identity_mappings i
        ON i.erp_actor_id=c.owner_id AND i.instance_key=$3
      WHERE c.id=$1 AND c.owner_id=$2 AND c.status='active'
        AND i.active=true AND i.verified_at IS NOT NULL
      FOR SHARE OF c,i`, [id, context.actorId, instanceKey]);
    if (approved.rows[0]?.subjectId !== identity.nextcrmSubjectId)
      throw new ApiError(403, 'NEXTCRM_IDENTITY_REVOKED', 'A identidade empresarial foi revogada durante a operação.');

    const locked = await client.query<AccountMapping>(
      `SELECT nextcrm_account_id AS "accountId",instance_key AS "instanceKey",
         erp_owner_id AS "ownerId",verified_at AS "verifiedAt",active
       FROM nextcrm_erp_client_account_mappings WHERE erp_client_id=$1 FOR UPDATE`,
      [id],
    );
    if (locked.rows[0]) {
      assertApprovedMapping(locked.rows[0], context.actorId, instanceKey);
      if (locked.rows[0].accountId !== created.accountId)
        throw new ApiError(409, 'NEXTCRM_MAPPING_CONFLICT', 'O cliente foi vinculado a outra conta durante a operação.');
      await client.query('COMMIT');
      client.release(); client = undefined;
      return respond({mapped:true,created:false,state:'synchronized',mapping:{
        accountId:locked.rows[0].accountId,instanceKey,verifiedAt:locked.rows[0].verifiedAt,
      }},context);
    }
    // Never overwrite or reapprove an existing mapping from an account-create
    // request. A concurrent first-time registration can safely retry.
    const saved = await client.query(
      `INSERT INTO nextcrm_erp_client_account_mappings
        (erp_client_id,erp_owner_id,nextcrm_account_id,instance_key,active,verified_source,verified_by,verified_at)
       VALUES($1,$2,$3,$4,true,$5,$6,now())
       ON CONFLICT (erp_client_id) DO NOTHING
       RETURNING nextcrm_account_id AS "accountId", instance_key AS "instanceKey", verified_at AS "verifiedAt"`,
      [id, context.actorId, created.accountId, instanceKey, 'nextcrm-bridge-account-create', identity.nextcrmSubjectId],
    );
    if (!saved.rows[0])
      throw new ApiError(409, 'NEXTCRM_MAPPING_CONFLICT', 'O vínculo mudou durante a operação; consulte novamente.');
    await client.query('COMMIT');
    client.release(); client = undefined;
    return respond({ mapped: true, created: true, state: 'synchronized', accountId: saved.rows[0].accountId,
      mapping: saved.rows[0], profile: evidence.profile ?? null, refreshPolicy: ['clients.detail'] }, context, 201);
  } catch (error) {
    if (client) { await client.query('ROLLBACK').catch(() => {}); client.release(); }
    if (error instanceof NextcrmAccountLookupUnavailable) return failure(new ApiError(503, 'NEXTCRM_UNAVAILABLE', 'O NextCRM não pôde criar ou confirmar a conta.'), context);
    return failure(error, context);
  }
}

