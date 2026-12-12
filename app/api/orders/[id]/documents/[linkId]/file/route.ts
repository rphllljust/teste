import { createHash } from 'node:crypto';
import { getNextcrmBridgeConfig } from '../../../../../../../lib/integrations/nextcrm/config';
import { z } from 'zod';
import { database, databasePool } from '../../../../../../../db/raw';
import {
  ApiError, failure, requestContext, type RequestContext,
} from '../../../../../../../lib/api/http';
import {
  createPostgresNextcrmLinkDependencies,
} from '../../../../../../../lib/integrations/nextcrm/postgres-mapped-dependencies';
import {
  requestNextcrmFileTicket,
} from '../../../../../../../lib/integrations/nextcrm/nextcrm-private-file-ticket';
import {
  NextcrmBridgeUnavailable,
} from '../../../../../../../lib/integrations/nextcrm/nextcrm-http-document-verifier';

export const dynamic = 'force-dynamic';
const uuid = z.string().uuid();
const FILE_MAX_BYTES = 8 * 1024 * 1024;
type Params = { params: Promise<{ id: string; linkId: string }> };

type Link = {
  nextcrm_document_id: string;
  nextcrm_account_id: string;
  document_version: number;
  sha256: string | null;
};

/**
 * Browser receives bytes only, never an S3 key, presigned URL or CRM cookie.
 * The private bridge checks current NextCRM ACL for EVERY download request.
 * Production requires an independently approved mapped identity, current NextCRM ACL,
 * a host-allowlisted HMAC ticket, and digest validation before returning bytes.
 */
export async function GET(request: Request, { params }: Params): Promise<Response> {
  let context: RequestContext | undefined;
  try {
    context = requestContext(request);
    const { id, linkId } = await params;
    if (!uuid.safeParse(id).success || !uuid.safeParse(linkId).success)
      throw new ApiError(400, 'VALIDATION_FAILED', 'Documento inválido.');
    const environment = process.env.RAILWAY_ENVIRONMENT_NAME ?? '';
    // S30 HML is an explicitly isolated release channel with a dedicated
    // signed gateway. Never turn this into a catch-all nonproduction bypass.
    const approvedHml = environment === 'homologation' &&
      process.env.CISNE_HML_RELEASE_CHANNEL === 'superlote28';
    if (!['staging','production'].includes(environment) && !approvedHml)
      throw new ApiError(503, 'DOWNLOAD_NOT_CONFIGURED', 'Download externo indisponível.');

    const config = {
      ...getNextcrmBridgeConfig(),
      minioPublicOrigin: process.env.CISNE_NEXTCRM_MINIO_PUBLIC_ORIGIN ?? '',
      minioBucket: process.env.CISNE_NEXTCRM_MINIO_BUCKET ?? '',
    };
    const deps = createPostgresNextcrmLinkDependencies(databasePool(), context.actorId, config);
    const owned = await deps.findOwnedOrder(id, context.actorId);
    if (!owned?.clientId)
      throw new ApiError(404, 'NOT_FOUND', 'Documento não autorizado.');
    const identity = await deps.resolveMappedIdentity(context.actorId);
    if (!identity || identity.tenantKey !== config.instanceKey)
      throw new ApiError(404, 'NOT_FOUND', 'Documento não autorizado.');
    const account = await deps.findAccountMapping(owned.clientId, identity.tenantKey);
    if (!account)
      throw new ApiError(404, 'NOT_FOUND', 'Documento não autorizado.');

    const link = await database().prepare(
      `SELECT nextcrm_document_id,nextcrm_account_id,document_version,sha256
       FROM nextcrm_order_document_links
       WHERE id=? AND service_order_id=? AND owner_id=? AND erp_client_id=?
         AND tenant_key=? AND nextcrm_account_id=?
       LIMIT 1`,
    ).bind(linkId, id, context.actorId, owned.clientId, identity.tenantKey, account.accountId)
      .first<Link>();
    if (!link?.sha256)
      throw new ApiError(404, 'NOT_FOUND', 'Documento não disponível para download.');

    const approved = await deps.verifyDocumentForLink(
      link.nextcrm_document_id, identity.nextcrmSubjectId, account.accountId,
      owned.clientId, identity.tenantKey,
    );
    if (!approved?.canLink || approved.id !== link.nextcrm_document_id ||
        approved.accountId !== link.nextcrm_account_id ||
        approved.version !== link.document_version || approved.sha256 !== link.sha256)
      throw new ApiError(404, 'NOT_FOUND', 'Documento não autorizado.');

    const authorizedClientId = owned.clientId;
    const approvedSha256 = link.sha256;

    // A successful preflight does not confer a timeless download right.
    // Serialize the complete signed MinIO transfer with the second-owner
    // approval/revocation transaction (which updates these exact rows).
    // If revocation has already committed, the locked query yields no row;
    // if this GET owns the shared lock first, revocation cannot commit until
    // the authenticated bytes have been validated in memory.
    return await database().transaction(async query => {
      const locked = await query(`
        SELECT m.nextcrm_account_id AS "accountId",
          i.nextcrm_subject_id AS "subjectId",
          d.nextcrm_document_id AS "documentId",
          d.document_version AS "version", d.sha256 AS "sha256"
        FROM clients c
        JOIN nextcrm_erp_client_account_mappings m
          ON m.erp_client_id=c.id AND m.erp_owner_id=c.owner_id
        JOIN nextcrm_erp_identity_mappings i
          ON i.erp_actor_id=c.owner_id AND i.instance_key=m.instance_key
        JOIN nextcrm_order_document_links d
          ON d.erp_client_id=c.id AND d.owner_id=c.owner_id
          AND d.tenant_key=m.instance_key
          AND d.nextcrm_account_id=m.nextcrm_account_id
        WHERE c.id=$1 AND c.owner_id=$2 AND c.status='active'
          AND m.instance_key=$3 AND m.active=true AND m.verified_at IS NOT NULL
          AND i.active=true AND i.verified_at IS NOT NULL
          AND d.id=$4 AND d.service_order_id=$5 AND d.nextcrm_document_id=$6
        FOR SHARE OF c,m,i,d
      `, [owned.clientId, context!.actorId, config.instanceKey,
        linkId, id, link.nextcrm_document_id]);
      const live = locked.rows[0] as {
        accountId: string;subjectId: string;documentId: string;
        version: number;sha256: string|null
      }|undefined;
      if (!live || live.accountId !== account.accountId ||
          live.subjectId !== identity.nextcrmSubjectId ||
          live.accountId !== link.nextcrm_account_id ||
          live.documentId !== link.nextcrm_document_id ||
          live.version !== link.document_version ||
          live.sha256 !== approvedSha256)
        throw new ApiError(404, 'NOT_FOUND', 'Documento não autorizado.');

    const ticket = await requestNextcrmFileTicket(config, {
      documentId: link.nextcrm_document_id,
      subjectId: identity.nextcrmSubjectId,
      accountId: account.accountId,
      erpClientId: authorizedClientId,
      tenantKey: identity.tenantKey,
      expectedVersion: link.document_version,
      expectedSha256: approvedSha256,
    });
    if (!ticket)
      throw new ApiError(404, 'NOT_FOUND', 'Documento não autorizado.');

    // URL was authenticated by HMAC and checked against the exact MinIO
    // origin/bucket by requestNextcrmFileTicket. Never follow redirects.
    let source: Response;
    try {
      source = await fetch(ticket, {
        method: 'GET', redirect: 'error', cache: 'no-store',
        signal: AbortSignal.timeout(12000),
      });
    } catch { throw new NextcrmBridgeUnavailable(); }
    if (source.status !== 200 || !source.body)
      throw new NextcrmBridgeUnavailable();
    const length = source.headers.get('content-length');
    if (length && (!/^\d+$/.test(length) || Number(length) > FILE_MAX_BYTES))
      throw new ApiError(413, 'FILE_TOO_LARGE', 'Arquivo excede o limite permitido.');
    const reader = source.body.getReader();
    const chunks: Buffer[] = [];
    let total = 0;
    try {
      while (true) {
        const item = await reader.read();
        if (item.done) break;
        total += item.value.byteLength;
        if (total > FILE_MAX_BYTES)
          throw new ApiError(413, 'FILE_TOO_LARGE', 'Arquivo excede o limite permitido.');
        chunks.push(Buffer.from(item.value));
      }
    } finally {
      reader.releaseLock();
    }
    const contents = Buffer.concat(chunks);
    if (createHash('sha256').update(contents).digest('hex') !== link.sha256)
      throw new NextcrmBridgeUnavailable();

    return new Response(new Uint8Array(contents), {
      status: 200,
      headers: {
        'Content-Type': 'application/octet-stream',
        'Content-Disposition': `attachment; filename="nextcrm-${link.nextcrm_document_id.slice(0, 8)}.bin"`,
        'Content-Length': String(contents.length),
        'Cache-Control': 'private, no-store',
        'Referrer-Policy': 'no-referrer',
        'X-Content-Type-Options': 'nosniff',
      },
    });
    });
  } catch (error) {
    const safe = error instanceof NextcrmBridgeUnavailable
      ? new ApiError(503, 'NEXTCRM_UNAVAILABLE', 'Arquivo indisponível. Tente novamente.')
      : error;
    return failure(safe, context);
  }
}
