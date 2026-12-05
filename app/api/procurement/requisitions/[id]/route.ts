import {z} from 'zod';
import {database} from '../../../../../db/raw';
import {ApiError,failure,requestContext,respond,type RequestContext} from '../../../../../lib/api/http';
export const dynamic='force-dynamic';
export async function GET(request:Request,{params}:{params:Promise<{id:string}>}){
 let ctx:RequestContext|undefined;
 try{
  ctx=requestContext(request);
  const id=(await params).id,qs=new URL(request.url).searchParams,page=Number(qs.get('page')??'1');
  if(!z.string().uuid().safeParse(id).success||!Number.isSafeInteger(page)||page<1||page>10000||
    [...qs.keys()].some(k=>k!=='page'))throw new ApiError(400,'VALIDATION_FAILED','Identificador ou página inválidos.');
  const result=await database().transaction(async q=>{
   await q('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');
   const requisition=await q(`SELECT r.id,r.reference,r.justification,r.status,
     r.row_version AS "rowVersion",r.service_order_id AS "orderId",r.supplier_id AS "supplierId",
     r.approved_by AS "approvedBy",r.purchase_order_id AS "purchaseOrderId",r.expected_on AS "expectedOn",
     r.created_at AS "createdAt"
     FROM purchase_requisitions r WHERE r.id=$1 AND r.owner_id=$2`,[id,ctx!.actorId]);
   if(!requisition.rowCount)throw new ApiError(404,'NOT_FOUND','Requisição indisponível.');
   const lines=await q(`SELECT l.id,l.item_id AS "itemId",i.sku,i.name,
      l.quantity_milli AS "quantityMilli",l.unit_price_scaled AS "unitPriceScaled",
      l.discount_scaled AS "discountScaled",l.tax_scaled AS "taxScaled",l.position
      FROM purchase_requisition_lines l JOIN inventory_items i ON i.id=l.item_id AND i.owner_id=l.owner_id
      WHERE l.requisition_id=$1 AND l.owner_id=$2 ORDER BY l.position,l.id`,[id,ctx!.actorId]);
   const total=await q('SELECT COUNT(*)::int n FROM purchase_requisition_events WHERE requisition_id=$1 AND owner_id=$2',[id,ctx!.actorId]);
   const history=await q(`SELECT e.id,e.action,e.row_version AS "rowVersion",e.actor_id AS "actorId",
    d.reason,e.created_at AS "createdAt" FROM purchase_requisition_events e
    LEFT JOIN purchase_requisition_decisions d ON d.id=e.id AND d.owner_id=e.owner_id
    WHERE e.requisition_id=$1 AND e.owner_id=$2 ORDER BY e.created_at DESC,e.id DESC LIMIT 25 OFFSET $3`,
    [id,ctx!.actorId,(page-1)*25]);
   return {requisition:requisition.rows[0],lines:lines.rows,history:history.rows,
    pageInfo:{page,pageSize:25,total:Number(total.rows[0]?.n??0),
      hasMore:page*25<Number(total.rows[0]?.n??0)}};
  });
  return respond(result,ctx);
 }catch(e){return failure(e,ctx);}
}
