import {ApiError,fingerprint} from '../api/http';
import {memberRole,isVerifiedOwner,type Query} from './service-needs';
import {creditPhysicalReceiptMilli} from '../domain/supply-receipt-credit';
type C={tenantId:string;needId:string;actorId:string;correlationId:string};
const n=(v:unknown)=>BigInt(String(v??0));
async function scoped(q:Query,c:C,locked=false){
 await memberRole(q,c.tenantId,c.actorId);
 if(!await isVerifiedOwner(q,c.tenantId,c.actorId))throw new ApiError(403,'FORBIDDEN','Somente controladores verificados acessam a demanda.');
 const x=await q(`SELECT n.status,n.order_id AS "orderId",o.owner_id AS "ownerId",
  COALESCE((SELECT max(revision) FROM svc_plan_revisions
   WHERE tenant_id=n.tenant_id AND need_id=n.id),0)::int AS revision
  FROM svc_needs n LEFT JOIN service_orders o ON o.id=n.order_id
  WHERE n.tenant_id=$1 AND n.id=$2`+(locked?' FOR UPDATE OF n':''),
 [c.tenantId,c.needId]);
 if(!x.rows.length)throw new ApiError(404,'NOT_FOUND','Processo inexistente.');
 return x.rows[0];
}
async function projection(q:Query,c:C,scope:Record<string,unknown>){
 const rev=Number(scope.revision??0),owner=String(scope.ownerId??'');
 const plan=rev?(await q(`SELECT b.id,b.item_id AS "itemId",i.sku,i.name,i.unit,
  b.planned_quantity_milli::text AS "plannedMilli"
  FROM svc_material_plan_bindings b JOIN inventory_items i
    ON i.id=b.item_id AND i.owner_id=b.owner_id
  WHERE b.tenant_id=$1 AND b.need_id=$2 AND b.plan_revision=$3 AND b.owner_id=$4
  ORDER BY i.sku`,[c.tenantId,c.needId,rev,owner])).rows:[];
 const lines=owner?(await q(`SELECT l.id AS "purchaseLineId",l.order_id AS "purchaseOrderId",po.reference,
  l.item_id AS "itemId",i.sku,i.unit,po.status,
  l.quantity::text AS "orderedMilli",
  COALESCE((SELECT sum(a.quantity_milli) FROM svc_supply_plan_allocations a
   WHERE a.owner_id=po.owner_id AND a.purchase_order_line_id=l.id),0)::text AS "committedMilli",
  COALESCE((SELECT sum(rl.accepted_quantity) FROM procurement_receipt_lines rl
   JOIN procurement_receipts r ON r.id=rl.receipt_id AND r.owner_id=po.owner_id
   WHERE rl.order_line_id=l.id AND r.order_id=po.id),0)::text AS "acceptedMilli",
  COALESCE((SELECT sum(m.delta) FROM inventory_movements m
   JOIN procurement_receipt_lines rl ON rl.id=m.procurement_receipt_line_id
   WHERE rl.order_line_id=l.id AND m.owner_id=po.owner_id AND m.item_id=l.item_id),0)::text AS "receivedStockMilli"
  FROM supplier_purchase_order_lines l JOIN supplier_purchase_orders po
   ON po.id=l.order_id AND po.owner_id=l.owner_id
  JOIN inventory_items i ON i.id=l.item_id AND i.owner_id=l.owner_id
  WHERE po.owner_id=$1 AND po.status IN ('approved','received')
  ORDER BY po.created_at DESC,l.position LIMIT 201`,[owner])).rows:[];
 const committed=rev?(await q(`SELECT a.id,a.material_binding_id AS "bindingId",a.purchase_order_line_id AS "purchaseLineId",
  a.quantity_milli::text AS "quantityMilli",a.created_at AS "linkedAt",a.actor_id AS "actorId",
  COALESCE((SELECT sum(prior.quantity_milli) FROM svc_supply_plan_allocations prior
   WHERE prior.owner_id=a.owner_id AND prior.purchase_order_line_id=a.purchase_order_line_id
    AND (prior.created_at<a.created_at OR
        (prior.created_at=a.created_at AND prior.id<a.id))),0)::text AS "earlierAllocatedMilli"
  FROM svc_supply_plan_allocations a WHERE a.tenant_id=$1 AND a.need_id=$2 AND a.plan_revision=$3
  ORDER BY a.created_at,a.id`,[c.tenantId,c.needId,rev])).rows:[];
 const sources=lines.slice(0,200),links=committed;
 const material=plan.map(x=>{
  const entries=links.filter(a=>a.bindingId===x.id);
  const allocated=entries.reduce((acc,l)=>acc+n(l.quantityMilli),0n);
  const physical=entries.reduce((acc,a)=>{
   const line=sources.find(l=>l.purchaseLineId===a.purchaseLineId);
   if(!line)return acc;
   // Deterministic FIFO credit across ALL service plans sharing this PO line.
   // A partially received PO cannot credit its same physical units to two OS.
   // Historical immutable allocations remain conservative claims until reviewed.
   return acc+n(creditPhysicalReceiptMilli({
    allocatedMilli:a.quantityMilli,earlierAllocatedMilli:a.earlierAllocatedMilli,
    acceptedMilli:line.acceptedMilli,postedStockMilli:line.receivedStockMilli,
   }));
  },0n);
  return {...x,linkedPurchaseMilli:allocated.toString(),physicallyProvenUpperBoundMilli:physical.toString(),
   coveredByPurchaseOrders:allocated>=n(x.plannedMilli),
   physicallyCoveredByReconciledReceipts:physical>=n(x.plannedMilli),
   materialUnreceivedMilli:(n(x.plannedMilli)>physical?n(x.plannedMilli)-physical:0n).toString(),
   warning:'Crédito de recebimento é limitado globalmente por linha de PO (FIFO). Não representa reserva, separação por lote ou consumo da OS.'};
 });
 return {orderId:scope.orderId??null,planRevision:rev,ownerCanLink:owner===c.actorId,
  materials:material,openPurchaseLines:sources,links,
  summary:{materials:material.length,covered:material.filter(x=>x.coveredByPurchaseOrders).length,
   physicallyCovered:material.filter(x=>x.physicallyCoveredByReconciledReceipts).length,
   links:links.length,sourceLinesTruncated:lines.length>200},
  status:material.length>0&&material.every(x=>x.coveredByPurchaseOrders)?'PURCHASE_DEMAND_LINKED':'SUPPLY_GAPS',
  source:'postgres_owner_scoped_po_line_receipt_fifo_credit_and_plan_revision',
  caution:'A PO vinculada NÃO é reserva nem entrega à OS. O aceite depende de recebimento físico reconciliado e de reserva/consumo no mesmo SKU.'};
}
export async function supplyNeedDossier(q:Query,c:C){
 const s=await scoped(q,c);return projection(q,c,s);
}
export async function allocatePurchaseDemand(q:Query,c:C,input:{
 commandKey:string;materialBindingId:string;purchaseOrderLineId:string;quantityMilli:number;
}){
 const s=await scoped(q,c,true),owner=String(s.ownerId??''),rev=Number(s.revision??0);
 if(owner!==c.actorId)throw new ApiError(403,'FORBIDDEN','Alocação de compra exige o titular da OS.');
 const hash=await fingerprint({scope:'service.supply-demand',tenantId:c.tenantId,needId:c.needId,actorId:c.actorId,body:input});
 const old=await q(`SELECT need_id,actor_id,request_hash FROM svc_supply_plan_allocations
  WHERE tenant_id=$1 AND command_key=$2`,[c.tenantId,input.commandKey]);
 if(old.rows.length){
  if(old.rows[0].need_id!==c.needId||old.rows[0].actor_id!==c.actorId||old.rows[0].request_hash!==hash)
   throw new ApiError(409,'IDEMPOTENCY_CONFLICT','Chave usada em outra alocação.');
  return {...await projection(q,c,s),replayed:true};
 }
 if(!['converted','released'].includes(String(s.status))||!rev)
  throw new ApiError(409,'INVALID_STATE','Planejamento de compras fica congelado após início operacional.');
 const plan=await q(`SELECT b.id,b.item_id,b.planned_quantity_milli
  FROM svc_material_plan_bindings b WHERE b.id=$1 AND b.tenant_id=$2 AND b.need_id=$3
   AND b.plan_revision=$4 AND b.owner_id=$5`,
 [input.materialBindingId,c.tenantId,c.needId,rev,owner]);
 if(!plan.rows.length)throw new ApiError(409,'PLAN_BINDING_REQUIRED','O material precisa de vínculo SKU da revisão atual.');
 const source=await q(`SELECT l.id,l.item_id,l.quantity,po.status,po.id AS po_id
  FROM supplier_purchase_order_lines l JOIN supplier_purchase_orders po
   ON po.id=l.order_id AND po.owner_id=l.owner_id
  WHERE l.id=$1 AND l.owner_id=$2 FOR UPDATE OF po,l`,[input.purchaseOrderLineId,owner]);
 if(!source.rows.length||!['approved','received'].includes(String(source.rows[0].status)))
  throw new ApiError(409,'PO_NOT_APPROVED','Linha de compra não aprovada ou pertence a outro titular.');
 if(source.rows[0].item_id!==plan.rows[0].item_id)
  throw new ApiError(409,'SKU_MISMATCH','O item do fornecedor não corresponde ao SKU da OS.');
 const total=await q(`SELECT COALESCE(sum(quantity_milli),0)::text AS qty
  FROM svc_supply_plan_allocations WHERE owner_id=$1 AND purchase_order_line_id=$2`,
 [owner,input.purchaseOrderLineId]);
 const used=await q(`SELECT COALESCE(sum(quantity_milli),0)::text AS qty
  FROM svc_supply_plan_allocations WHERE tenant_id=$1 AND need_id=$2 AND
   plan_revision=$3 AND material_binding_id=$4`,
 [c.tenantId,c.needId,rev,input.materialBindingId]);
 const amount=BigInt(input.quantityMilli);
 if(n(total.rows[0].qty)+amount>n(source.rows[0].quantity))
  throw new ApiError(409,'PO_OVERALLOCATED','A mesma linha da PO não pode cobrir mais de uma demanda além da quantidade aprovada.');
 if(n(used.rows[0].qty)+amount>n(plan.rows[0].planned_quantity_milli))
  throw new ApiError(409,'PLAN_OVERALLOCATED','A soma das compras excede a demanda prevista para o material.');
 await q(`INSERT INTO svc_supply_plan_allocations
   (id,tenant_id,need_id,plan_revision,material_binding_id,owner_id,purchase_order_line_id,
    quantity_milli,actor_id,command_key,request_hash,correlation_id)
   VALUES(gen_random_uuid(),$1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
 [c.tenantId,c.needId,rev,input.materialBindingId,owner,input.purchaseOrderLineId,
 input.quantityMilli,c.actorId,input.commandKey,hash,c.correlationId]);
 return {...await projection(q,c,s),replayed:false};
}
