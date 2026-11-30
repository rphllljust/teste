import {z} from 'zod';
import {databasePool} from '../../../../db/raw';
import {ApiError,failure,requestContext,respond,type RequestContext} from '../../../../lib/api/http';
import type {PoolClient} from 'pg';
export const dynamic='force-dynamic';

// Fiscal is explicitly and permanently MANUAL: this audit reads internal
// references; it neither communicates with SEFAZ/NFS-e nor simulates a stamp.
const querySchema=z.object({
 period:z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/).optional(),
 page:z.coerce.number().int().min(1).max(10000).default(1),
 pageSize:z.coerce.number().int().refine(n=>[10,25,50].includes(n)).default(25),
}).strict();
const from=` FROM fiscal_documents f
 LEFT JOIN clients c ON c.id=f.customer_id AND c.owner_id=f.actor_id
 LEFT JOIN contracts ct ON ct.id=f.contract_id AND ct.owner_id=f.actor_id
 LEFT JOIN service_orders o ON o.id=f.order_id AND o.owner_id=f.actor_id
 LEFT JOIN invoices i ON i.id=f.billing_id
  AND EXISTS(SELECT 1 FROM service_orders io WHERE io.id=i.order_id AND io.owner_id=f.actor_id)
 LEFT JOIN receivables r ON r.id=f.receivable_id AND r.invoice_id=i.id
 LEFT JOIN payables p ON p.id=f.payable_id AND p.actor_id=f.actor_id
 LEFT JOIN LATERAL (
  SELECT count(*)::int AS n,
   COUNT(*) FILTER (WHERE ev.action='registered')::int AS registrations,
   COUNT(*) FILTER (WHERE ev.action=f.status)::int AS transitions
  FROM fiscal_document_events ev
  WHERE ev.document_id=f.id AND ev.actor_id=f.actor_id
 ) audit ON TRUE
 WHERE f.actor_id=$1 AND ($2::text IS NULL OR f.period=$2)`;
const conditions=[
 "f.integration_provider IS DISTINCT FROM 'manual'",
 "(f.customer_id IS NOT NULL AND c.id IS NULL)",
 "(f.contract_id IS NOT NULL AND ct.id IS NULL)",
 "(f.order_id IS NOT NULL AND o.id IS NULL)",
 "(f.billing_id IS NOT NULL AND i.id IS NULL)",
 "(f.receivable_id IS NOT NULL AND r.id IS NULL)",
 "(f.payable_id IS NOT NULL AND p.id IS NULL)",
 "(f.order_id IS NOT NULL AND f.contract_id IS NOT NULL AND o.contract_id IS DISTINCT FROM ct.id)",
 "(f.order_id IS NOT NULL AND f.billing_id IS NOT NULL AND i.order_id IS DISTINCT FROM o.id)",
 "(f.order_id IS NOT NULL AND f.customer_id IS NOT NULL AND o.client_id IS DISTINCT FROM c.id)",
 "(audit.registrations<>1)",
 "(f.status<>'registered' AND audit.transitions=0)",
] as const;
const fail=conditions.join(' OR ');
const fields=`f.id,f.period,f.number,f.document_type AS "documentType",f.direction,f.status,
f.integration_provider AS "integrationProvider",
f.gross_amount::text AS "grossAmountScaled",
audit.n AS "eventCount",
(${fail}) AS exception,
ARRAY_REMOVE(ARRAY[
CASE WHEN ${conditions[0]} THEN 'EXTERNAL_PROVIDER_FORBIDDEN' END,
CASE WHEN ${conditions[1]} THEN 'CUSTOMER_OWNER_MISMATCH' END,
CASE WHEN ${conditions[2]} THEN 'CONTRACT_OWNER_MISMATCH' END,
CASE WHEN ${conditions[3]} THEN 'ORDER_OWNER_MISMATCH' END,
CASE WHEN ${conditions[4]} THEN 'INVOICE_OWNER_MISMATCH' END,
CASE WHEN ${conditions[5]} THEN 'RECEIVABLE_INVOICE_MISMATCH' END,
CASE WHEN ${conditions[6]} THEN 'PAYABLE_OWNER_MISMATCH' END,
CASE WHEN ${conditions[7]} THEN 'ORDER_CONTRACT_MISMATCH' END,
CASE WHEN ${conditions[8]} THEN 'ORDER_INVOICE_MISMATCH' END,
CASE WHEN ${conditions[9]} THEN 'ORDER_CUSTOMER_MISMATCH' END,
CASE WHEN ${conditions[10]} THEN 'REGISTER_EVENT_MISSING_OR_DUPLICATED' END,
CASE WHEN ${conditions[11]} THEN 'LIFECYCLE_AUDIT_MISSING' END
],NULL)::text[] AS "exceptionCodes"`;

/** Consistent owner-scoped read of every manual fiscal document and its source.
 * An empty or unreviewed manual book never constitutes external tax clearance.
 */
export async function GET(request:Request){
 let ctx:RequestContext|undefined,client:PoolClient|undefined;
 try{
  ctx=requestContext(request);
  const parsed=querySchema.safeParse(Object.fromEntries(new URL(request.url).searchParams));
  if(!parsed.success)throw new ApiError(400,'VALIDATION_FAILED','Filtros de auditoria fiscal manual inválidos.');
  const {period,page,pageSize}=parsed.data;
  client=await databasePool().connect();
  await client.query('BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');
  const binds=[ctx.actorId,period??null];
  const [summary,documents]=await Promise.all([
   // Do not issue queries concurrently on the same dedicated client.
   client.query(`SELECT count(*)::int AS total,
     COUNT(*) FILTER(WHERE f.status='registered')::int AS registered,
     COUNT(*) FILTER(WHERE f.status='cancelled')::int AS cancelled,
     COUNT(*) FILTER(WHERE f.status='reversed')::int AS reversed,
     COUNT(*) FILTER(WHERE ${fail})::int AS exceptions,
     COALESCE(SUM(f.gross_amount) FILTER(WHERE f.status='registered'),0)::text AS "registeredAmountScaled",
     COALESCE(SUM(f.gross_amount) FILTER(WHERE f.status='cancelled'),0)::text AS "cancelledAmountScaled"
     ${from}`,binds),
   // no concurrent second query: this will be ordered in a subsequent statement
   Promise.resolve(null),
  ]);
  const pageRows=await client.query(`SELECT ${fields} ${from} ORDER BY f.issued_on DESC,f.id DESC
    LIMIT $3 OFFSET $4`,[...binds,pageSize,(page-1)*pageSize]);
  await client.query('COMMIT');
  const metrics=summary.rows[0];
  const total=Number(metrics?.total??0),exceptions=Number(metrics?.exceptions??0);
  return respond({
   mode:'manual_only',externalFiscalIntegration:'OUT_OF_SCOPE',
   summary:{total,registered:Number(metrics?.registered??0),
    cancelled:Number(metrics?.cancelled??0),reversed:Number(metrics?.reversed??0),
    exceptions,registeredAmountScaled:String(metrics?.registeredAmountScaled??'0'),
    cancelledAmountScaled:String(metrics?.cancelledAmountScaled??'0')},
   items:pageRows.rows,pageInfo:{page,pageSize,total,hasMore:page*pageSize<total},
   acceptance:{internalEvidenceReady:total>0&&exceptions===0,
    externalAuthorizationVerified:false,operatorSignoffRequired:true},
   notice:'Controle exclusivamente manual; nenhum documento é emitido, enviado ou autorizado por integração fiscal externa.'
  },ctx);
 }catch(e){if(client)try{await client.query('ROLLBACK')}catch{}return failure(e,ctx)}
 finally{client?.release()}
}
