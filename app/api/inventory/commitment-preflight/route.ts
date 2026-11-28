import {z} from 'zod';
import {database} from '../../../../db/raw';
import {ApiError,failure,jsonBody,requestContext,respond,type RequestContext} from '../../../../lib/api/http';
export const dynamic='force-dynamic';
const schema=z.object({itemId:z.string().uuid(),orderId:z.string().uuid().optional(),
 requested:z.string().trim().regex(/^\d{1,9}(?:[,.]\d{1,3})?$/)}).strict();
const number=(s:string)=>{const [w,f='']=s.split(/[,.]/);return Number(w)*1000+Number(f.padEnd(3,'0'));};
const n=(v:unknown)=>BigInt(String(v??'0'));
const max=(v:bigint)=>v>0n?v:0n;
/** Real ATP excludes purchase orders until a physical receipt posts to stock.
 * The final reservation endpoint, not this preview, holds the inventory lock. */
export async function POST(req:Request){
 let ctx:RequestContext|undefined;
 try{
  ctx=requestContext(req,true);
  const input=schema.safeParse(await jsonBody(req));
  if(!input.success)throw new ApiError(400,'VALIDATION_FAILED','Prévia inválida.');
  const {itemId,orderId,requested}=input.data,amount=number(requested);
  if(!Number.isSafeInteger(amount)||amount<1)throw new ApiError(400,'VALIDATION_FAILED','Quantidade inválida.');
  const data=await database().transaction(async q=>{
   await q('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');
   const item=await q(`SELECT i.id,i.sku,i.name,i.unit,i.minimum::text AS safety,
    (SELECT COALESCE(SUM(m.delta),0)::text FROM inventory_movements m
     WHERE m.item_id=i.id AND m.owner_id=i.owner_id) AS physical,
    (SELECT COALESCE(SUM(r.quantity-r.consumed_quantity),0)::text FROM inventory_reservations r
     WHERE r.item_id=i.id AND r.owner_id=i.owner_id AND r.status='reserved') AS reserved
    FROM inventory_items i WHERE i.id=$1 AND i.owner_id=$2`,[itemId,ctx!.actorId]);
   if(!item.rows.length)throw new ApiError(404,'NOT_FOUND','Material não encontrado neste titular.');
   if(orderId){
    const order=await q('SELECT status FROM service_orders WHERE id=$1 AND owner_id=$2',[orderId,ctx!.actorId]);
    if(!order.rows.length)throw new ApiError(404,'NOT_FOUND','OS não encontrada neste titular.');
    if(!['planned','authorized','executing'].includes(String(order.rows[0].status)))
     throw new ApiError(409,'INVALID_STATE','OS não permite reserva.');
   }
   const incoming=await q(`SELECT COALESCE(SUM(GREATEST(0,l.quantity-
    COALESCE((SELECT SUM(accepted_quantity+rejected_quantity) FROM procurement_receipt_lines
      WHERE order_line_id=l.id),0))),0)::text AS pending,
    count(*) FILTER(WHERE po.expected_on<CURRENT_DATE::text)::int AS overdue
    FROM supplier_purchase_order_lines l
    JOIN supplier_purchase_orders po ON po.id=l.order_id AND po.owner_id=l.owner_id
    WHERE po.owner_id=$1 AND l.item_id=$2 AND po.status='approved'`,[ctx!.actorId,itemId]);
   const x=item.rows[0],physical=n(x.physical),reserved=n(x.reserved),
    available=physical-reserved,pending=max(n(incoming.rows[0]?.pending)),
    qty=BigInt(amount),safety=n(x.safety);
   return {item:{id:x.id,sku:x.sku,name:x.name,unit:x.unit},orderId:orderId??null,
    requestedMilli:qty.toString(),physicalMilli:physical.toString(),
    committedMilli:reserved.toString(),availableMilli:available.toString(),
    shortageMilli:max(qty-available).toString(),forecastIncomingMilli:pending.toString(),
    projectedAfterIncomingMilli:(available+pending-qty).toString(),
    replenishmentToMaintainSafetyMilli:max(safety+qty-available).toString(),
    canReserve:available>=qty,overduePurchaseOrderLines:Number(incoming.rows[0]?.overdue??0),
    readOnly:true,source:'postgres_physical_and_committed_inventory_plus_supplier_po_lines',
    caution:'Pedidos aprovados ainda não recebidos não estão disponíveis para reserva. O comando de reserva revalida saldo e concorrência no servidor.',
    checkedAt:new Date().toISOString()};
  });
  return respond(data,ctx);
 }catch(e){return failure(e,ctx);}
}
