/** Current, owner-scoped material facts. Quantities are thousandths, never currency.
 * Purchase orders are a forecast only: no PO increases physical ATP.
 * Planned demand is counted once per canonical OS/SKU and discounted only for
 * real reservations/recorded consumption; historical plan revisions are excluded.
 */
export const mrpDemandFactsSql = `
SELECT i.id,i.unit,i.minimum::text AS minimum,
 COALESCE((SELECT SUM(m.delta) FROM inventory_movements m
  WHERE m.item_id=i.id AND m.owner_id=i.owner_id),0)::text AS "physicalOnHand",
 COALESCE((SELECT SUM(r.quantity-r.consumed_quantity) FROM inventory_reservations r
  WHERE r.item_id=i.id AND r.owner_id=i.owner_id AND r.status='reserved'),0)::text AS "reserved",
 COALESCE((SELECT SUM(GREATEST(0,l.quantity-COALESCE((
  SELECT SUM(rl.accepted_quantity+rl.rejected_quantity)
  FROM procurement_receipt_lines rl
  JOIN procurement_receipts pr ON pr.id=rl.receipt_id AND pr.owner_id=po.owner_id
  WHERE rl.order_line_id=l.id AND pr.order_id=po.id),0)))
  FROM supplier_purchase_order_lines l
  JOIN supplier_purchase_orders po ON po.id=l.order_id AND po.owner_id=l.owner_id
  WHERE l.item_id=i.id AND l.owner_id=i.owner_id AND po.status='approved'
   AND po.expected_on::date <= CURRENT_DATE + ?::integer),0)::text AS "eligibleIncoming",
 COALESCE((SELECT SUM(GREATEST(0, demand.planned-demand.reserved-demand.consumed))
  FROM LATERAL (SELECT n.order_id, SUM(b.planned_quantity_milli)::bigint AS planned,
   COALESCE((SELECT SUM(r.quantity-r.consumed_quantity)
    FROM inventory_reservations r WHERE r.owner_id=i.owner_id
     AND r.item_id=i.id AND r.source_document_type='service-order'
     AND r.source_document_id=n.order_id AND r.status='reserved'),0)::bigint AS reserved,
   COALESCE((SELECT SUM(ev.quantity) FROM inventory_consumption_events ev
    WHERE ev.owner_id=i.owner_id AND ev.item_id=i.id AND ev.order_id=n.order_id),0)::bigint AS consumed
   FROM svc_material_plan_bindings b
   JOIN svc_needs n ON n.tenant_id=b.tenant_id AND n.id=b.need_id
   JOIN service_orders o ON o.id=n.order_id AND o.owner_id=b.owner_id
   WHERE b.item_id=i.id AND b.owner_id=i.owner_id
    AND b.plan_revision=(SELECT MAX(pr.revision) FROM svc_plan_revisions pr
      WHERE pr.tenant_id=b.tenant_id AND pr.need_id=b.need_id)
    AND n.status IN ('converted','released','executing','review_pending')
    AND o.status IN ('authorized','executing')
   GROUP BY n.order_id) demand),0)::text AS "openDemand"
FROM inventory_items i WHERE i.owner_id=? ORDER BY i.sku
`;
export type MrpDemandRow={
 id:string;unit:string;minimum:unknown;physicalOnHand:unknown;
 reserved:unknown;eligibleIncoming:unknown;openDemand:unknown;
};
export function mrpFactQuantity(value:unknown,name:string):number{
 const parsed=Number(value??0);
 if(!Number.isSafeInteger(parsed)||parsed<0)
  throw new Error('MRP_INVALID_QUANTITY: '+name);
 return parsed;
}
export function mrpInput(row:MrpDemandRow){
 return {
  physicalOnHand:mrpFactQuantity(row.physicalOnHand,'physicalOnHand'),
  reserved:mrpFactQuantity(row.reserved,'reserved'),
  eligibleIncoming:mrpFactQuantity(row.eligibleIncoming,'eligibleIncoming'),
  openDemand:mrpFactQuantity(row.openDemand,'openDemand'),
  safetyStock:mrpFactQuantity(row.minimum,'minimum'),
 };
}
