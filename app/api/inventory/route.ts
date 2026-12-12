import { z } from 'zod';
import { database } from '../../../db/raw';
import { ApiError, failure, fingerprint, jsonBody, requestContext, respond, type RequestContext } from '../../../lib/api/http';
import { buildStockLedger, reconcileStockLedger } from '../../lib/inventory/stockLedger';

const id = z.string().uuid();
const MAX_INT4 = 2147483647;
const quantity = z.string().trim().regex(/^\d{1,10}(?:[,.]\d{1,3})?$/).transform(value => {
 const [whole, fraction = ''] = value.split(/[,.]/);
 return Number(whole) * 1000 + Number(fraction.padEnd(3, '0'));
}).refine(value => Number.isSafeInteger(value) && value <= MAX_INT4, 'Quantidade fora do limite inteiro PostgreSQL.');
const command = z.discriminatedUnion('type', [
 z.object({
  type: z.literal('create'), id,
  sku: z.string().trim().min(1).max(40).regex(/^[A-Za-z0-9._-]+$/).transform(value => value.toUpperCase()),
  name: z.string().trim().min(2).max(120), unit: z.enum(['un', 'kg', 'm', 'm²', 'm³', 'L']),
  minimum: quantity,
 }).strict(),
 z.object({
  type: z.literal('move'), id, itemId: id, direction: z.enum(['in', 'out']),
  quantity: quantity.refine(value => value > 0), reference: z.string().trim().min(3).max(160),
  orderId: id.nullable(),
 }).strict(),
 z.object({
  type: z.literal('reserve'), id, itemId: id,
  sourceDocumentType: z.string().trim().min(2).max(60).regex(/^[A-Za-z0-9._-]+$/),
  sourceDocumentId: id,
  quantity: quantity.refine(value => value > 0),
  reference: z.string().trim().min(3).max(160),
 }).strict(),
 z.object({
  type: z.literal('consume'), id, itemId: id, orderId: id, reservationId: id,
  quantity: quantity.refine(value => value > 0),
  reference: z.string().trim().min(3).max(160),
 }).strict(),
]);

export async function GET(request: Request) {
 let context: RequestContext | undefined;
 try {
  context = requestContext(request);
  const url = new URL(request.url);
  const itemId = url.searchParams.get('item');
  const db = database();
  if (itemId) {
   if (!id.safeParse(itemId).success) throw new ApiError(400, 'VALIDATION_FAILED', 'Material inválido.');
   const pageToken=url.searchParams.get('page')??'1';
   if(url.searchParams.getAll('page').length>1||!/^(?:[1-9][0-9]{0,3}|10000)$/.test(pageToken))
    throw new ApiError(400,'VALIDATION_FAILED','Página do histórico de estoque inválida.');
   const page=Number(pageToken),limit=500,offset=(page-1)*limit;
   // A single repeatable-read snapshot reconciles physical stock, every
   // historical movement and the requested bounded pages. Never certify a
   // 500-row fragment as the entire append-only inventory ledger.
   const snapshot=await db.transaction(async run=>{
    await run('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');
    const item=await run(
     'SELECT id,sku,name,unit,minimum,'+
     'COALESCE((SELECT SUM(delta) FROM inventory_movements WHERE item_id=inventory_items.id AND owner_id=inventory_items.owner_id),0) AS balance,'+
     "COALESCE((SELECT SUM(quantity-consumed_quantity) FROM inventory_reservations WHERE item_id=inventory_items.id AND owner_id=inventory_items.owner_id AND status='reserved'),0) AS reserved,"+
     'COALESCE((SELECT SUM(delta) FROM inventory_movements WHERE item_id=inventory_items.id AND owner_id=inventory_items.owner_id),0)-'+
     "COALESCE((SELECT SUM(quantity-consumed_quantity) FROM inventory_reservations WHERE item_id=inventory_items.id AND owner_id=inventory_items.owner_id AND status='reserved'),0) AS available "+
     'FROM inventory_items WHERE owner_id=$1 AND id=$2',[context!.actorId,itemId]);
    if(!item.rows.length)throw new ApiError(404,'NOT_FOUND','Material indisponível.');
    const movements=await run(
     'SELECT m.id,m.delta,m.reference,m.order_id AS "orderId",m.procurement_order_id AS "procurementOrderId",'+
     'm.procurement_receipt_line_id AS "receiptLineId",o.title AS "orderTitle",m.created_at AS "createdAt",'+
     'SUM(m.delta) OVER (ORDER BY m.created_at,m.id ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW) AS "balanceAfter" '+
     'FROM inventory_movements m LEFT JOIN service_orders o ON o.id=m.order_id AND o.owner_id=m.owner_id '+
     'WHERE m.owner_id=$1 AND m.item_id=$2 ORDER BY m.created_at ASC,m.id ASC LIMIT $3 OFFSET $4',
     [context!.actorId,itemId,limit,offset]);
    const movementCount=await run(
     'SELECT COUNT(*)::int AS total FROM inventory_movements WHERE owner_id=$1 AND item_id=$2',
     [context!.actorId,itemId]);
    const negativity=await run(
     'SELECT MIN(running_balance)::bigint AS minimum FROM ('+
     'SELECT SUM(delta) OVER (ORDER BY created_at,id ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW) AS running_balance '+
     'FROM inventory_movements WHERE owner_id=$1 AND item_id=$2) AS history',
     [context!.actorId,itemId]);
    const reservations=await run(
     'SELECT id,source_document_type AS "sourceDocumentType",source_document_id AS "sourceDocumentId",'+
     'source_reference AS "sourceReference",quantity,consumed_quantity AS "consumedQuantity",'+
     'status,created_at AS "createdAt" FROM inventory_reservations '+
     'WHERE owner_id=$1 AND item_id=$2 ORDER BY created_at ASC,id ASC LIMIT $3 OFFSET $4',
     [context!.actorId,itemId,limit,offset]);
    const reservationCount=await run(
     'SELECT COUNT(*)::int AS total FROM inventory_reservations WHERE owner_id=$1 AND item_id=$2',
     [context!.actorId,itemId]);
    const orders=await run(
     "SELECT id,title FROM service_orders WHERE owner_id=$1 AND status IN ('planned','authorized','executing') "+
     'ORDER BY created_at DESC,id DESC LIMIT 50',[context!.actorId]);
    return {
     item:item.rows[0] as {balance:number;reserved:number;available:number},
     movements:movements.rows as Array<{id:string;delta:number;balanceAfter:string;reference:string;createdAt:string}>,
     movementTotal:Number(movementCount.rows[0].total),
     hadNegative:negativity.rows[0].minimum!==null&&Number(negativity.rows[0].minimum)<0,
     reservations:reservations.rows,
     reservationTotal:Number(reservationCount.rows[0].total),
     orders:orders.rows,
    };
   });
   const {item,movements,reservations,orders,movementTotal,reservationTotal,hadNegative}=snapshot;
   const opening=movements.length?Number(movements[0].balanceAfter)-Number(movements[0].delta):0;
   const ledger=buildStockLedger(movements as never[],opening);
   const movementsHasMore=page*limit<movementTotal;
   const reservationsHasMore=page*limit<reservationTotal;
   const snapshotComplete=!movementsHasMore&&(page===1||movements.length>0);
   const reconciliation=snapshotComplete
    ?reconcileStockLedger({...ledger,hasNegativeBalance:hadNegative},Number(item.balance))
    :{status:'partial' as const,delta:null,message:'Histórico paginado: conciliação conclusiva somente após a última página de movimentos.'};
   return respond({
    item,movements,reservations,orders,
    pageInfo:{page,pageSize:limit,movementsTotal:movementTotal,reservationsTotal:reservationTotal,movementsHasMore,reservationsHasMore,snapshotComplete},
    ledger:{entries:ledger.entries,closingBalance:ledger.closingBalance,reconciliation},
   },context);
  }
  const query = (url.searchParams.get('q') ?? '').trim().slice(0, 120);
  const lowOnlyParam=url.searchParams.get('lowOnly');
  if(lowOnlyParam!==null&&!['true','false'].includes(lowOnlyParam))
   throw new ApiError(400,'VALIDATION_FAILED','Filtro de disponibilidade inválido.');
  const lowOnly=lowOnlyParam==='true';
  const page = Number(url.searchParams.get('page') ?? '1');
  if (!Number.isSafeInteger(page) || page < 1 || page > 1_000_000) throw new ApiError(400, 'VALIDATION_FAILED', 'Página inválida.');
  const lowFilter=lowOnly?
   " AND COALESCE((SELECT SUM(delta) FROM inventory_movements WHERE item_id=inventory_items.id AND owner_id=inventory_items.owner_id),0)<=minimum":'';
  const results = await db.batch([
   db.prepare("SELECT id, sku, name, unit, minimum, COALESCE((SELECT SUM(delta) FROM inventory_movements WHERE item_id=inventory_items.id AND owner_id=inventory_items.owner_id),0) AS balance FROM inventory_items WHERE owner_id=? AND (LOWER(sku) LIKE '%' || LOWER(?) || '%' OR LOWER(name) LIKE '%' || LOWER(?) || '%') "+lowFilter+" ORDER BY sku LIMIT 26 OFFSET ?").bind(context.actorId, query, query, (page - 1) * 25),
   db.prepare('SELECT COUNT(*) AS total, COUNT(*) FILTER (WHERE COALESCE((SELECT SUM(delta) FROM inventory_movements WHERE item_id=inventory_items.id AND owner_id=inventory_items.owner_id),0) <= minimum) AS low FROM inventory_items WHERE owner_id=?').bind(context.actorId),
  ]);
  return respond({ items: results[0].results.slice(0, 25), hasMore: results[0].results.length > 25, summary: results[1].results[0] }, context);
 } catch (error) { return failure(error, context); }
}

export async function POST(request: Request) {
 let context: RequestContext | undefined;
 try {
  context = requestContext(request, true);
  const parsed = command.safeParse(await jsonBody(request));
  if (!parsed.success) throw new ApiError(400, 'VALIDATION_FAILED', 'Verifique o material, a quantidade e a referência.');
  const data = parsed.data;
  if (data.type === 'move' && data.direction === 'in' && data.orderId) throw new ApiError(400, 'VALIDATION_FAILED', 'A OS só pode ser vinculada a uma saída.');
  const db = database();
  const hash = await fingerprint({ actor: context.actorId, data });
  const now = new Date().toISOString();
  const table = data.type === 'create' ? 'inventory_items' : data.type === 'reserve' ? 'inventory_reservations' : 'inventory_movements';
  const find = () => db.prepare(`SELECT owner_id, request_hash FROM ${table} WHERE id=?`).bind(data.id).first<{ owner_id: string; request_hash: string }>();
  async function replay() {
   const prior = await find();
   if (!prior) return false;
   if (prior.owner_id !== context?.actorId || prior.request_hash !== hash) throw new ApiError(409, 'IDEMPOTENCY_CONFLICT', 'Identificador de operação já utilizado.');
   return true;
  }
  if (await replay()) return respond({ id: data.id, replayed: true }, context);
  try {
   if (data.type === 'create') {
    await db.prepare('INSERT INTO inventory_items (id,owner_id,sku,name,unit,minimum,created_at,request_hash) VALUES (?,?,?,?,?,?,?,?)')
     .bind(data.id, context.actorId, data.sku, data.name, data.unit, data.minimum, now, hash).run();
   } else if (data.type === 'reserve') {
    await db.transaction(async query => {
     const item = await query('SELECT id FROM inventory_items WHERE id=$1 AND owner_id=$2 FOR UPDATE', [data.itemId, context!.actorId]);
     if (!item.rowCount) throw new ApiError(404, 'NOT_FOUND', 'Material indisponível.');
     // A reservation for a service order is a commitment, not an arbitrary
     // reference string. Reject missing, foreign, concluded or cancelled OS.
     // Other document types retain their existing legacy support; they must
     // NEVER be consumed as if they were a service-order reservation.
     if (data.sourceDocumentType === 'service-order') {
      const source = await query("SELECT id FROM service_orders WHERE id=$1 AND owner_id=$2 AND status IN ('planned','authorized','executing') FOR SHARE",
       [data.sourceDocumentId, context!.actorId]);
      if (!source.rowCount) throw new ApiError(409, 'ORDER_CONFLICT', 'Reserva exige OS existente, própria e operacionalmente elegível.');
      // The need row lock serializes catalog bindings against reservations.
      // Legacy unbound plans remain permitted but UNVERIFIED by readiness.
      // Once any SKU is bound in the latest version, the warehouse cannot
      // reserve an unrelated SKU or exceed the bound quantity for this OS.
      const needs=await query("SELECT id,tenant_id FROM svc_needs WHERE order_id=$1 LIMIT 2 FOR SHARE",
       [data.sourceDocumentId]);
      if(needs.rows.length>1)throw new ApiError(409,'ORDER_LINK_AMBIGUOUS',
       'OS está associada a mais de uma necessidade. Regularize antes de reservar.');
      if(needs.rows.length===1){
       const need=needs.rows[0];
       const binding=await query(`SELECT b.item_id AS item_id,
         SUM(b.planned_quantity_milli)::text AS quantity
         FROM svc_material_plan_bindings b
         WHERE b.tenant_id=$1 AND b.need_id=$2 AND b.owner_id=$3
          AND b.plan_revision=(SELECT max(revision) FROM svc_plan_revisions
           WHERE tenant_id=$1 AND need_id=$2)
         GROUP BY b.item_id`,[need.tenant_id,need.id,context!.actorId]);
       if(binding.rows.length){
        const allowed=binding.rows.find(x=>String(x.item_id)===data.itemId);
        if(!allowed)throw new ApiError(409,'MATERIAL_SKU_NOT_PLANNED',
         'O SKU não pertence ao plano de materiais vinculado à revisão atual.');
        if(BigInt(data.quantity)>BigInt(String(allowed.quantity)))
         throw new ApiError(409,'MATERIAL_PLAN_QUANTITY',
          'A reserva supera a quantidade aprovada no vínculo plano-SKU.');
       }
      }
     }
     const stock = await query('SELECT COALESCE(SUM(delta),0)::bigint AS balance FROM inventory_movements WHERE item_id=$1 AND owner_id=$2', [data.itemId, context!.actorId]);
     const reserved = await query("SELECT COALESCE(SUM(quantity-consumed_quantity),0)::bigint AS reserved FROM inventory_reservations WHERE item_id=$1 AND owner_id=$2 AND status='reserved'", [data.itemId, context!.actorId]);
     const available = Number(stock.rows[0]?.balance ?? 0) - Number(reserved.rows[0]?.reserved ?? 0);
     if (available < data.quantity) throw new ApiError(409, 'AVAILABILITY_CONFLICT', 'A reserva supera o saldo disponível.');
     await query(`INSERT INTO inventory_reservations
       (id,item_id,owner_id,source_document_type,source_document_id,source_reference,quantity,status,created_at,request_hash,correlation_id)
       VALUES ($1,$2,$3,$4,$5,$6,$7,'reserved',$8,$9,$10)`,
      [data.id, data.itemId, context!.actorId, data.sourceDocumentType, data.sourceDocumentId, data.reference, data.quantity, now, hash, context!.correlationId]);
    });
   } else if (data.type === 'consume') {
    await db.transaction(async query => {
     const item = await query('SELECT id FROM inventory_items WHERE id=$1 AND owner_id=$2 FOR UPDATE', [data.itemId, context!.actorId]);
     if (!item.rowCount) throw new ApiError(404, 'NOT_FOUND', 'Material indisponível.');
     const order = await query("SELECT id FROM service_orders WHERE id=$1 AND owner_id=$2 AND status='executing' FOR UPDATE", [data.orderId, context!.actorId]);
     if (!order.rowCount) throw new ApiError(409, 'ORDER_CONFLICT', 'Selecione uma OS sua em execução.');
     const reservation = await query(`SELECT source_document_id, source_document_type, status, quantity, consumed_quantity
       FROM inventory_reservations WHERE id=$1 AND item_id=$2 AND owner_id=$3 FOR UPDATE`, [data.reservationId, data.itemId, context!.actorId]);
     if (!reservation.rowCount) throw new ApiError(404, 'RESERVATION_NOT_FOUND', 'Reserva de material indisponível.');
     const row = reservation.rows[0] as { source_document_id: string; source_document_type: string; status: string; quantity: number; consumed_quantity: number };
     if (row.source_document_type !== 'service-order') throw new ApiError(409, 'RESERVATION_CONFLICT', 'Somente reservas originadas de OS podem ser consumidas como OS.');
     if (row.source_document_id !== data.orderId) throw new ApiError(409, 'RESERVATION_CONFLICT', 'A reserva não pertence à OS informada.');
     const remaining = Number(row.quantity) - Number(row.consumed_quantity);
     if (row.status !== 'reserved' || remaining < data.quantity) throw new ApiError(409, 'RESERVATION_CONFLICT', 'O consumo supera a quantidade reservada.');
     const stock = await query('SELECT COALESCE(SUM(delta),0)::bigint AS balance FROM inventory_movements WHERE item_id=$1 AND owner_id=$2', [data.itemId, context!.actorId]);
     if (Number(stock.rows[0]?.balance ?? 0) < data.quantity) throw new ApiError(409, 'BALANCE_CONFLICT', 'O consumo supera o saldo disponível.');
     await query('INSERT INTO inventory_movements (id,item_id,owner_id,order_id,delta,reference,created_at,request_hash,correlation_id) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)',
      [data.id, data.itemId, context!.actorId, data.orderId, -data.quantity, data.reference, now, hash, context!.correlationId]);
     const consumed = Number(row.consumed_quantity) + data.quantity;
     await query("UPDATE inventory_reservations SET consumed_quantity=$1, status=CASE WHEN $1 >= quantity THEN 'consumed' ELSE 'reserved' END WHERE id=$2 AND owner_id=$3", [consumed, data.reservationId, context!.actorId]);
     await query(`INSERT INTO inventory_consumption_events
       (id,movement_id,reservation_id,item_id,order_id,owner_id,quantity,actor_id,reference,request_hash,correlation_id)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
      [data.id, data.id, data.reservationId, data.itemId, data.orderId, context!.actorId, data.quantity, context!.actorId, data.reference, hash, context!.correlationId]);
    });
   } else {
    const delta = data.direction === 'in' ? data.quantity : -data.quantity;
    await db.transaction(async query => {
     const item = await query('SELECT id FROM inventory_items WHERE id=$1 AND owner_id=$2 FOR UPDATE', [data.itemId, context!.actorId]);
     if (!item.rowCount) throw new ApiError(404, 'NOT_FOUND', 'Material indisponível.');
     if (data.orderId) {
      const order = await query("SELECT id FROM service_orders WHERE id=$1 AND owner_id=$2 AND status='executing'", [data.orderId, context!.actorId]);
      if (!order.rowCount) throw new ApiError(409, 'ORDER_CONFLICT', 'Selecione uma OS sua em execução.');
      // A managed service need has a governed material workflow. Requiring
      // reserve+consume preserves the link to a PO/stock event and the OS.
      const managed = await query('SELECT id FROM svc_needs WHERE order_id=$1 AND created_by_actor_id IN (SELECT actor_id FROM enterprise_tenant_memberships WHERE tenant_id=svc_needs.tenant_id AND role=\'owner\' AND status=\'active\') LIMIT 1', [data.orderId]);
      if (managed.rowCount) throw new ApiError(409, 'RESERVATION_REQUIRED', 'A OS empresarial exige reserva e consumo auditável; saída direta é proibida.');
     }
     const stock = await query('SELECT COALESCE(SUM(delta),0)::bigint AS balance FROM inventory_movements WHERE item_id=$1 AND owner_id=$2', [data.itemId, context!.actorId]);
     const balance = Number(stock.rows[0]?.balance ?? 0);
     // Outgoing direct movements must not consume quantities committed to
     // another OS or document. Both mutations lock the same inventory item.
     const pending = await query("SELECT COALESCE(SUM(quantity-consumed_quantity),0)::bigint AS reserved FROM inventory_reservations WHERE item_id=$1 AND owner_id=$2 AND status='reserved'", [data.itemId, context!.actorId]);
     const free=balance-Number(pending.rows[0]?.reserved??0);
     if (delta<0&&free+delta<0) throw new ApiError(409, 'AVAILABILITY_CONFLICT', 'Saldo disponível comprometido por reservas ativas de outras operações.');
     if (balance + delta < 0 || balance + delta > MAX_INT4) {
      throw new ApiError(409, 'BALANCE_CONFLICT', 'A movimentação supera o saldo disponível ou o limite de estoque.');
     }
     await query('INSERT INTO inventory_movements (id,item_id,owner_id,order_id,delta,reference,created_at,request_hash,correlation_id) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)',
      [data.id, data.itemId, context!.actorId, data.orderId, delta, data.reference, now, hash, context!.correlationId]);
    });
   }
  } catch (error) {
   if (await replay()) return respond({ id: data.id, replayed: true }, context);
   const message = error instanceof Error ? error.message : '';
   if (message.includes('inventory_items.owner_id, inventory_items.sku')) throw new ApiError(409, 'SKU_EXISTS', 'Já existe um material com esse código.');
   if (message.includes('CISNE_INVENTORY_BALANCE')) throw new ApiError(409, 'BALANCE_CONFLICT', 'A movimentação supera o saldo disponível ou o limite de estoque.');
   if (message.includes('CISNE_INVENTORY_ORDER')) throw new ApiError(409, 'ORDER_CONFLICT', 'Selecione uma OS sua em execução.');
   if (message.includes('CISNE_INVENTORY_OWNER')) throw new ApiError(404, 'NOT_FOUND', 'Material indisponível.');
   if (message.includes('inventory_reservation_owner_source_item')) throw new ApiError(409, 'RESERVATION_EXISTS', 'Já existe uma reserva para este documento e material.');
   throw error;
  }
  return respond({ id: data.id }, context, 201);
 } catch (error) { return failure(error, context); }
}
