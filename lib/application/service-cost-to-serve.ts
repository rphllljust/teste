import {ApiError} from '../api/http';
import {memberRole,isVerifiedOwner,type Query} from './service-needs';
type C={tenantId:string;needId:string;actorId:string};
const v=(value:unknown)=>BigInt(String(value??0));
const scale=(cents:unknown)=>(v(cents)*100n).toString();
const s=(x:unknown)=>String(x??'');
const abs=(v:bigint)=>v<0n?-v:v;
function rounded(n:bigint,denominator:bigint){if(denominator<=0n)throw Error('INVALID_COST_DENOMINATOR');
 return (n+(denominator/2n))/denominator;
}
/** Owner-scoped cost to serve: marketable revenues, attributed AP and goods received.
 * This is management evidence, never a posting to the accounting ledger.
 * Material without a provenance-linked supplier receipt is UNVALUED, not free.
 */
export async function costToServe(q:Query,c:C){
 await memberRole(q,c.tenantId,c.actorId);
 if(!await isVerifiedOwner(q,c.tenantId,c.actorId))
  throw new ApiError(403,'FORBIDDEN','Custos e receitas visíveis apenas a controladores verificados.');
 const linked=await q(`SELECT n.id,n.status,n.order_id AS "orderId",n.client_name AS "clientName",
  o.owner_id AS "ownerId",o.status AS "orderStatus",
  f.estimated_cost_cents::text AS "estimatedCostCents",f.margin_bps AS "marginBps"
  FROM svc_needs n LEFT JOIN service_orders o ON o.id=n.order_id
  LEFT JOIN svc_need_financials f ON f.tenant_id=n.tenant_id AND f.need_id=n.id
  WHERE n.tenant_id=$1 AND n.id=$2`,[c.tenantId,c.needId]);
 if(!linked.rows.length)throw new ApiError(404,'NOT_FOUND','Necessidade fora do contexto.');
 const x=linked.rows[0],owner=s(x.ownerId),orderId=s(x.orderId);
 if(!owner||!orderId)return {status:'NO_CANONICAL_OS',orderId:null,source:'postgres_native_erp_cost_facts',readOnly:true,
  caution:'Sem OS canônica não há apropriação de materiais, custos ou receitas.'};
 const [consumption,priceReceipts,attributed,invoices,planned]=await Promise.all([
  q(`SELECT e.id,e.item_id AS "itemId",i.sku,i.name,i.unit,
   e.quantity::text AS "quantityMilli",e.reference,e.order_id AS "orderId"
   FROM inventory_consumption_events e JOIN inventory_items i ON i.id=e.item_id AND i.owner_id=e.owner_id
   WHERE e.owner_id=$1 AND e.order_id=$2 ORDER BY e.id LIMIT 301`,[owner,orderId]),
  q(`SELECT m.item_id AS "itemId",l.unit_price::text AS "unitPriceScaled",
   l.id AS "purchaseLineId",m.delta::text AS "receivedMilli",
   po.reference AS "purchaseOrder"
   FROM inventory_movements m
   JOIN procurement_receipt_lines r ON r.id=m.procurement_receipt_line_id
   JOIN supplier_purchase_order_lines l ON l.id=r.order_line_id AND l.item_id=m.item_id
   JOIN supplier_purchase_orders po ON po.id=l.order_id AND po.owner_id=m.owner_id
   WHERE m.owner_id=$1 AND m.delta>0 AND m.procurement_receipt_line_id IS NOT NULL
   ORDER BY po.created_at,po.id,l.id LIMIT 1001`,[owner]),
  q(`SELECT a.service_order_id,
   COALESCE(sum(CASE WHEN kind='allocate' THEN amount::bigint ELSE -amount::bigint END),0)::text AS total,
   count(*)::int AS "eventCount"
   FROM enterprise_project_cost_allocations a WHERE a.actor_id=$1 AND a.service_order_id=$2
   GROUP BY a.service_order_id`,[owner,orderId]),
  q(`SELECT COALESCE(sum(i.amount),0)::text AS billed,
   count(*)::int AS "invoiceCount" FROM invoices i WHERE i.order_id=$1`,[orderId]),
  q(`SELECT kind,item_ref AS "itemRef",quantity_milli::text AS "quantityMilli",
    internal_unit_cost_cents::text AS "unitCostCents"
   FROM svc_commercial_price_lines p WHERE p.tenant_id=$1 AND p.need_id=$2
    AND NOT EXISTS(SELECT 1 FROM svc_commercial_price_lines s WHERE s.supersedes_id=p.id)
   ORDER BY created_at,id LIMIT 301`,[c.tenantId,c.needId])
 ]);
 const prices=new Map<string,{numerator:bigint;denominator:bigint;lots:number}>();
 for(const row of priceReceipts.rows){
  const id=s(row.itemId),entry=prices.get(id)??{numerator:0n,denominator:0n,lots:0};
  entry.numerator+=v(row.receivedMilli)*v(row.unitPriceScaled);
  entry.denominator+=v(row.receivedMilli);entry.lots++;
  prices.set(id,entry);
 }
 let valuedCost=0n,unknown=0,quantity=0n;
 const stock=consumption.rows.slice(0,300).map(row=>{
  const proof=prices.get(s(row.itemId)),qty=v(row.quantityMilli);quantity+=qty;
  const known=!!proof&&proof.denominator>0n&&priceReceipts.rows.length<=1000;
  const estimate=known?rounded(qty*proof!.numerator,proof!.denominator):null;
  if(estimate===null)unknown++;else valuedCost+=estimate;
  return {...row,unitPriceEstimateScaled:known?
    rounded(proof!.numerator,proof!.denominator).toString():null,
   estimatedCostScaled:estimate?.toString()??null,valued:known,
   caution:known?'Estimativa pela média ponderada de preços de compras fisicamente recebidas, sem rastreio FIFO/lote.':
    'Sem preço comprovado de recebimento físico ou prova truncada; custo não estimado.'};
 });
 const plannedCost=planned.rows.reduce((sum,row)=>
  sum+rounded(v(row.quantityMilli)*v(row.unitCostCents)*100n,1000n),0n);
 const attributedCost=v(attributed.rows[0]?.total),billed=v(invoices.rows[0]?.billed),
  estimateCents=x.estimatedCostCents==null?null:scale(x.estimatedCostCents);
 const status=unknown>0||consumption.rows.length>300||priceReceipts.rows.length>1000?'PARTIAL_COST_COVERAGE':'COST_SOURCES_TRACEABLE';
 return {status,orderId,orderStatus:x.orderStatus,clientName:x.clientName,
  planned:{manualEstimateScaled:estimateCents,pricedLinesTotalScaled:plannedCost.toString(),
   priceLineCount:planned.rows.length,estimatedMarginBps:x.marginBps??null},
  actual:{consumptionEventCount:consumption.rows.length,quantityMilli:quantity.toString(),
   costedEventCount:stock.length-unknown,unvaluedEventCount:unknown,materialsEstimatedScaled:valuedCost.toString(),
   payableAttributedScaled:attributedCost.toString(),attributionEvents:Number(attributed.rows[0]?.eventCount??0),
   billedScaled:billed.toString(),invoiceCount:Number(invoices.rows[0]?.invoiceCount??0),
   contributionFromAttributedAPScaled:(billed-attributedCost).toString(),
   committedMaterialCostForPlanningScaled:valuedCost.toString()},
  materialEvidence:stock,source:'postgres_service_order_stock_purchase_receipts_ap_allocations_and_invoices',
  readOnly:true,
  warnings:[
   'Custo de material é estimativa gerencial ponderada por recebimentos do SKU; não é custo contábil realizado, FIFO nem rastreio físico por lote.',
   'Material sem compra recebida verificada permanece SEM VALORAÇÃO e não integra estimativa; não confundir com custo zero.',
   'Custo atribuído por contas a pagar e estimativa de material podem representar a mesma origem: NÃO SOMAR indiscriminadamente.',
   'Contribuição parcial usa receita faturada menos obrigações atribuídas, sem folha, impostos, despesas indiretas ou custo contábil completo.',
   ...(consumption.rows.length>300||priceReceipts.rows.length>1000||planned.rows.length>300?
      ['Consulta truncada: não aprovar fechamento sem auditoria completa.']:[])
  ],checkedAt:new Date().toISOString()};
}
