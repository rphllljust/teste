import { z } from 'zod';
import { database } from '../../../../../db/raw';
import { ApiError, failure, fingerprint, jsonBody, requestContext, respond, type RequestContext } from '../../../../../lib/api/http';

const body = z.object({ key: z.string().uuid(), version: z.number().int().positive(), command: z.enum(['approve', 'cancel']) }).strict();
export const dynamic='force-dynamic';
/** Audit-ready command preflight. This does not replace the locked POST checks. */
export async function GET(request:Request,{params}:{params:Promise<{id:string}>}){
 let ctx:RequestContext|undefined;
 try{
  ctx=requestContext(request);const {id}=await params;
  if(!z.string().uuid().safeParse(id).success)throw new ApiError(400,'VALIDATION_FAILED','Pedido inválido.');
  const data=await database().transaction(async q=>{
   await q('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');
   const r=await q(`SELECT p.id,p.status,p.row_version AS "rowVersion",
    (SELECT count(*)::int FROM procurement_receipts receipt
     WHERE receipt.order_id=p.id AND receipt.owner_id=p.owner_id) AS "receiptEvents",
    (SELECT count(*)::int FROM procurement_supplier_invoices invoice
     WHERE invoice.order_id=p.id AND invoice.owner_id=p.owner_id) AS "supplierInvoices"
    FROM supplier_purchase_orders p WHERE p.id=$1 AND p.owner_id=$2`,[id,ctx!.actorId]);
   if(!r.rows.length)throw new ApiError(404,'NOT_FOUND','Pedido não encontrado.');
   const row=r.rows[0];const receiptEvents=Number(row.receiptEvents),supplierInvoices=Number(row.supplierInvoices);
   return {orderId:id,rowVersion:Number(row.rowVersion),status:row.status,
    canApprove:row.status==='draft',
    canCancel:['draft','approved'].includes(String(row.status))&&receiptEvents===0&&supplierInvoices===0,
    receiptEvents,supplierInvoices,
    blockers:[...(receiptEvents?['RECEIPT_ALREADY_RECORDED']:[]),...(supplierInvoices?['SUPPLIER_DOCUMENT_LINKED']:[])],
    readOnly:true,source:'postgres_owner_scoped_purchase_command_preflight',
    caution:'Consulta não bloqueia concorrência. O POST faz nova verificação sob lock do pedido e mantém os recebimentos imutáveis.'};
  });
  return respond(data,ctx);
 }catch(e){return failure(e,ctx);}
}

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  let context: RequestContext | undefined;
  try {
    context = requestContext(request, true);
    const { id } = await params;
    if (!z.string().uuid().safeParse(id).success) throw new ApiError(400, 'VALIDATION_FAILED', 'Pedido inválido.');
    const parsed = body.safeParse(await jsonBody(request));
    if (!parsed.success) throw new ApiError(400, 'VALIDATION_FAILED', 'Comando de compras inválido.');
    const input = parsed.data;
    const hash = await fingerprint({ actor: context.actorId, entity: id, scope: 'procurement.command', data: input });
    const db = database();
    const prior = await db.prepare('SELECT actor_id AS "actorId",request_hash AS "requestHash",result FROM procurement_commands WHERE id=?').bind(input.key).first<{ actorId: string; requestHash: string; result: string }>();
    if (prior) {
      if (prior.actorId !== context.actorId || prior.requestHash !== hash) throw new ApiError(409, 'IDEMPOTENCY_CONFLICT', 'Chave utilizada em outra operação de compras.');
      return respond({ ...JSON.parse(prior.result), replayed: true }, context);
    }
    const now = new Date().toISOString();
    const nextStatus = input.command === 'approve' ? 'approved' : 'cancelled';
    const result = { ok: true, resource: { type: 'supplierPurchaseOrder', id, rowVersion: input.version + 1, status: nextStatus } };
    await db.transaction(async query => {
      // Receipts, invoice matching and cancel commands all lock this PO row.
      // Never cancel a partially delivered PO: warehouse ledger and AP chain
      // would otherwise lose their governing commercial document.
      const locked=await query(`SELECT status,row_version AS "rowVersion"
       FROM supplier_purchase_orders WHERE id=$1 AND owner_id=$2 FOR UPDATE`,
       [id,context!.actorId]);
      if(!locked.rowCount)throw new ApiError(404,'NOT_FOUND','Pedido indisponível.');
      const state=String(locked.rows[0].status);
      if(Number(locked.rows[0].rowVersion)!==input.version||
         !(input.command==='approve'?state==='draft':['draft','approved'].includes(state)))
       throw new ApiError(409,'VERSION_CONFLICT','Pedido atualizado ou comando não permitido.');
      if(input.command==='cancel'){
       const proof=await query(`SELECT
        EXISTS(SELECT 1 FROM procurement_receipts r
         WHERE r.order_id=$1 AND r.owner_id=$2) AS has_receipts,
        EXISTS(SELECT 1 FROM procurement_supplier_invoices i
         WHERE i.order_id=$1 AND i.owner_id=$2) AS has_invoice,
        EXISTS(SELECT 1 FROM svc_supply_plan_allocations a
         JOIN supplier_purchase_order_lines l ON l.id=a.purchase_order_line_id
         WHERE a.owner_id=$2 AND l.order_id=$1 AND l.owner_id=$2) AS has_service_demand`,[id,context!.actorId]);
       if(proof.rows[0].has_receipts||proof.rows[0].has_invoice)
        throw new ApiError(409,'CANCELLATION_BLOCKED_BY_RECEIPTS',
         'Pedido já possui recebimento físico ou documento do fornecedor; regularize pela trilha própria, sem apagar fatos.');
       if(proof.rows[0].has_service_demand)
        throw new ApiError(409,'SUPPLY_DEMAND_COMMITTED',
         'Pedido possui quantidade vinculada a uma OS. Não cancele compra comprometida sem processo formal de regularização.');
      }
      const updated = await query(`UPDATE supplier_purchase_orders SET status=$1,row_version=row_version+1,updated_at=$2
        WHERE id=$3 AND owner_id=$4 AND row_version=$5 AND status = ANY($6::text[])`, [nextStatus, now, id, context!.actorId, input.version, input.command === 'approve' ? ['draft'] : ['draft', 'approved']]);
      if (updated.rowCount !== 1) throw new ApiError(409, 'VERSION_CONFLICT', 'O pedido mudou ou não permite este comando.');
      await query(`INSERT INTO procurement_commands(id,actor_id,entity_type,entity_id,command,request_hash,result,correlation_id,created_at)
        VALUES($1,$2,'supplierPurchaseOrder',$3,$4,$5,$6,$7,$8)`, [input.key, context!.actorId, id, input.command, hash, JSON.stringify(result), context!.correlationId, now]);
    });
    return respond(result, context);
  } catch (error) { return failure(error, context); }
}
