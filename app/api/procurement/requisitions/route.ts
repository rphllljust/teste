import {z} from 'zod';
import {database} from '../../../../db/raw';
import {ApiError,failure,fingerprint,jsonBody,requestContext,respond,validDate,type RequestContext} from '../../../../lib/api/http';
import {pricePurchaseOrder,PurchasePricingError} from '../../../../lib/domain/purchase-order-pricing';
export const dynamic='force-dynamic';
const uuid=z.string().uuid(),version=z.number().int().positive(),positive=z.number().int().positive().max(2_147_483_647);
const nonnegative=z.number().int().nonnegative().max(2_147_483_647);
const line=z.object({id:uuid,itemId:uuid,quantityMilli:positive,unitPriceScaled:positive,
 discountScaled:nonnegative.default(0),taxScaled:nonnegative.default(0)}).strict();
const command=z.discriminatedUnion('action',[
 z.object({action:z.literal('create'),key:uuid,id:uuid,orderId:uuid.nullable(),supplierId:uuid,
  reference:z.string().trim().min(3).max(160),justification:z.string().trim().min(8).max(1000),
  expectedOn:z.string().refine(validDate),freightScaled:nonnegative.default(0),
  additionalCostsScaled:nonnegative.default(0),lines:z.array(line).min(1).max(30)}).strict(),
 z.object({action:z.literal('approve'),key:uuid,id:uuid,expectedVersion:version}).strict(),
 z.object({action:z.literal('convert'),key:uuid,id:uuid,expectedVersion:version,purchaseOrderId:uuid}).strict(),
 z.object({action:z.literal('cancel'),key:uuid,id:uuid,expectedVersion:version}).strict(),
]);
const json=(value:unknown)=>typeof value==='string'?JSON.parse(value):value;
export async function GET(request:Request){
 let ctx:RequestContext|undefined;
 try{
  ctx=requestContext(request);
  const q=new URL(request.url).searchParams;
  const pageRaw=q.get('page')??'1',status=q.get('status')??'all',search=(q.get('q')??'').trim();
  if([...q.keys()].some(k=>!['page','status','q'].includes(k))||
    !['all','draft','approved','converted','cancelled'].includes(status)||search.length>120||!/^[1-9][0-9]{0,3}$/.test(pageRaw))
   throw new ApiError(400,'VALIDATION_FAILED','Página inválida.');
  const page=Number(pageRaw);
  const result=await database().transaction(async db=>{
   await db('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');
   const bind:unknown[]=[ctx!.actorId];
   let where='r.owner_id=$1';
   if(status!=='all'){bind.push(status);where+=' AND r.status=
   const rows=await db(`SELECT r.id,r.service_order_id AS "orderId",r.supplier_id AS "supplierId",
    r.reference,r.justification,r.status,r.row_version AS "rowVersion",
    r.approved_by AS "approvedBy",r.purchase_order_id AS "purchaseOrderId",r.expected_on AS "expectedOn",
    r.created_at AS "createdAt",r.freight_scaled AS "freightScaled",r.additional_costs_scaled AS "additionalCostsScaled",
    (SELECT COUNT(*)::int FROM purchase_requisition_lines l WHERE l.requisition_id=r.id) AS "lineCount",
    (SELECT (COALESCE(SUM((l.quantity_milli::bigint*l.unit_price_scaled+500)/1000 -
      l.discount_scaled +l.tax_scaled),0)+r.freight_scaled+r.additional_costs_scaled)::text
     FROM purchase_requisition_lines l WHERE l.requisition_id=r.id) AS "approvedBasisScaled",
    po.status AS "purchaseOrderStatus"
    FROM purchase_requisitions r LEFT JOIN supplier_purchase_orders po ON po.id=r.purchase_order_id AND po.owner_id=r.owner_id
    WHERE ${where} ORDER BY r.created_at DESC,r.id DESC LIMIT 25 OFFSET ${bind.length+1}`,[...bind,(page-1)*25]);
   return {items:rows.rows,total:Number(n.rows[0]?.count??0)};
  });
  return respond({...result,pageInfo:{page,pageSize:25,total:result.total,hasMore:page*25<result.total},
   process:'Requisição aprovada forma pedido nativo; somente recebimento físico e conferência documental posteriores geram contas a pagar.'},ctx);
 }catch(e){return failure(e,ctx);}
}
export async function POST(request:Request){
 let ctx:RequestContext|undefined;
 try{
  ctx=requestContext(request,true);
  const parsed=command.safeParse(await jsonBody(request));
  if(!parsed.success)throw new ApiError(400,'VALIDATION_FAILED','Requisição ou comando inválido.');
  const p=parsed.data,hash=await fingerprint({actor:ctx.actorId,scope:'procurement.requisition',payload:p});
  const result=await database().transaction(async db=>{
   await db('SELECT pg_advisory_xact_lock(hashtext($1))',[p.key]);
   const existing=await db('SELECT actor_id,request_hash,result FROM purchase_requisition_events WHERE id=$1',[p.key]);
   if(existing.rowCount){
    const r=existing.rows[0];
    if(r.actor_id!==ctx!.actorId||r.request_hash!==hash)
     throw new ApiError(409,'IDEMPOTENCY_CONFLICT','Chave utilizada em outra requisição.');
    return {...json(r.result),replayed:true};
   }
   const now=new Date().toISOString();
   let receipt:Record<string,unknown>;
   if(p.action==='create'){
    if(new Set(p.lines.map(x=>x.itemId)).size!==p.lines.length||new Set(p.lines.map(x=>x.id)).size!==p.lines.length)
     throw new ApiError(400,'VALIDATION_FAILED','Material ou linha duplicada.');
    try{
     pricePurchaseOrder({id:p.id,supplierId:p.supplierId,reference:p.reference,expectedOn:p.expectedOn,
      freight:p.freightScaled,additionalCosts:p.additionalCostsScaled,lines:p.lines.map(x=>({
       id:x.id,itemId:x.itemId,quantity:x.quantityMilli,unitPrice:x.unitPriceScaled,
       discount:x.discountScaled,tax:x.taxScaled}))});
    }catch(e){if(e instanceof PurchasePricingError)throw new ApiError(400,'VALIDATION_FAILED',e.message);throw e;}
    const supplier=await db("SELECT id FROM suppliers WHERE id=$1 AND owner_id=$2 AND status='active' FOR SHARE",[p.supplierId,ctx!.actorId]);
    if(!supplier.rowCount)throw new ApiError(404,'NOT_FOUND','Fornecedor ativo indisponível.');
    if(p.orderId){
     const os=await db("SELECT id FROM service_orders WHERE id=$1 AND owner_id=$2 AND status NOT IN ('completed','cancelled') FOR SHARE",
      [p.orderId,ctx!.actorId]);
     if(!os.rowCount)throw new ApiError(409,'INVALID_SOURCE','OS indisponível para requisição.');
    }
    const catalog=await db('SELECT id FROM inventory_items WHERE owner_id=$1 AND id=ANY($2::text[]) ORDER BY id FOR SHARE',
     [ctx!.actorId,p.lines.map(x=>x.itemId)]);
    if(catalog.rowCount!==p.lines.length)throw new ApiError(404,'NOT_FOUND','Material não pertence à empresa.');
    await db(`INSERT INTO purchase_requisitions(id,owner_id,service_order_id,supplier_id,reference,justification,
      expected_on,freight_scaled,additional_costs_scaled,requested_by,created_at,updated_at)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$2,$10,$10)`,
     [p.id,ctx!.actorId,p.orderId,p.supplierId,p.reference,p.justification,p.expectedOn,
      p.freightScaled,p.additionalCostsScaled,now]);
    for(let i=0;i<p.lines.length;i++){
     const x=p.lines[i];
     await db(`INSERT INTO purchase_requisition_lines(id,requisition_id,owner_id,item_id,quantity_milli,
       unit_price_scaled,discount_scaled,tax_scaled,position)
       VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
      [x.id,p.id,ctx!.actorId,x.itemId,x.quantityMilli,x.unitPriceScaled,x.discountScaled,x.taxScaled,i+1]);
    }
    receipt={ok:true,resource:{type:'purchaseRequisition',id:p.id,rowVersion:1,status:'draft'}};
   }else{
    const locked=await db('SELECT * FROM purchase_requisitions WHERE id=$1 AND owner_id=$2 FOR UPDATE',[p.id,ctx!.actorId]);
    if(!locked.rowCount)throw new ApiError(404,'NOT_FOUND','Requisição indisponível.');
    const row=locked.rows[0],oldVersion=Number(row.row_version);
    if(oldVersion!==p.expectedVersion)throw new ApiError(409,'VERSION_CONFLICT','Requisição mudou.');
    // A requisition must not authorize new purchasing after the originating
    // service order has closed. Lock the OS row so closure cannot race approval
    // or conversion to a supplier order in another transaction.
    if((p.action==='approve'||p.action==='convert')&&row.service_order_id){
     const source=await db('SELECT status FROM service_orders WHERE id=$1 AND owner_id=$2 FOR SHARE',
      [row.service_order_id,ctx!.actorId]);
     if(!source.rowCount||['completed','cancelled'].includes(String(source.rows[0].status)))
      throw new ApiError(409,'SERVICE_ORDER_CLOSED',
       'A OS vinculada foi encerrada; a requisição não pode autorizar nova compra.');
    }
    if(p.action==='approve'){
     if(row.status!=='draft')throw new ApiError(409,'INVALID_STATE','Somente rascunhos podem ser aprovados.');
     await db(`UPDATE purchase_requisitions SET status='approved',approved_by=$2,
       row_version=row_version+1,updated_at=$3 WHERE id=$1`,[p.id,ctx!.actorId,now]);
     receipt={ok:true,resource:{type:'purchaseRequisition',id:p.id,rowVersion:oldVersion+1,status:'approved'}};
    }else if(p.action==='cancel'){
     if(!['draft','approved'].includes(String(row.status)))
      throw new ApiError(409,'INVALID_STATE','Compra já convertida ou cancelada.');
     await db(`UPDATE purchase_requisitions SET status='cancelled',row_version=row_version+1,updated_at=$3
      WHERE id=$1 AND owner_id=$2`,[p.id,ctx!.actorId,now]);
     receipt={ok:true,resource:{type:'purchaseRequisition',id:p.id,rowVersion:oldVersion+1,status:'cancelled'}};
    }else{
     if(row.status!=='approved')throw new ApiError(409,'INVALID_STATE','Compra exige aprovação formal anterior.');
     const supplier=await db("SELECT id FROM suppliers WHERE id=$1 AND owner_id=$2 AND status='active' FOR SHARE",[row.supplier_id,ctx!.actorId]);
     if(!supplier.rowCount)throw new ApiError(409,'SUPPLIER_UNAVAILABLE','Fornecedor inativo.');
     const lineRows=await db(`SELECT id,item_id,quantity_milli,unit_price_scaled,discount_scaled,tax_scaled,
       position FROM purchase_requisition_lines WHERE requisition_id=$1 AND owner_id=$2 ORDER BY position,id FOR SHARE`,
      [p.id,ctx!.actorId]);
     if(!lineRows.rowCount)throw new ApiError(409,'REQUISITION_EMPTY','Sem materiais aprovados.');
     const ids=lineRows.rows.map(l=>String(l.item_id));
     const owned=await db('SELECT id FROM inventory_items WHERE owner_id=$1 AND id=ANY($2::text[]) ORDER BY id FOR SHARE',
       [ctx!.actorId,ids]);
     if(owned.rowCount!==lineRows.rowCount)throw new ApiError(409,'ITEM_UNAVAILABLE','Material indisponível.');
     let priced;
     try{
      priced=pricePurchaseOrder({id:p.purchaseOrderId,supplierId:String(row.supplier_id),
       reference:String(row.reference),expectedOn:String(row.expected_on).slice(0,10),
       freight:Number(row.freight_scaled),additionalCosts:Number(row.additional_costs_scaled),
       lines:lineRows.rows.map(l=>({id:crypto.randomUUID(),itemId:String(l.item_id),
        quantity:Number(l.quantity_milli),unitPrice:Number(l.unit_price_scaled),
        discount:Number(l.discount_scaled),tax:Number(l.tax_scaled),position:Number(l.position)}))});
     }catch(e){if(e instanceof PurchasePricingError)throw new ApiError(409,'VALUATION_INVALID',e.message);throw e;}
     const first=priced.lines[0];
     await db(`INSERT INTO supplier_purchase_orders
       (id,owner_id,supplier_id,item_id,reference,quantity,unit_price,total,expected_on,currency,freight,
        additional_costs,created_at,updated_at,request_hash)
       VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,'BRL',$10,$11,$12,$12,$13)`,
      [p.purchaseOrderId,ctx!.actorId,row.supplier_id,first.itemId,row.reference,first.quantity,first.unitPrice,
       priced.total,String(row.expected_on).slice(0,10),row.freight_scaled,row.additional_costs_scaled,now,hash]);
     for(const l of priced.lines)
      await db(`INSERT INTO supplier_purchase_order_lines(id,order_id,owner_id,item_id,position,quantity,
       unit_price,discount,tax,subtotal,created_at) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
      [l.id,p.purchaseOrderId,ctx!.actorId,l.itemId,l.position,l.quantity,l.unitPrice,l.discount,l.tax,l.subtotal,now]);
     const purchaseReceipt={ok:true,resource:{type:'supplierPurchaseOrder',id:p.purchaseOrderId,rowVersion:1}};
     await db(`INSERT INTO procurement_commands(id,actor_id,entity_type,entity_id,command,request_hash,result,
       correlation_id,created_at) VALUES($1,$2,'supplierPurchaseOrder',$1,'register',$3,$4,$5,$6)`,
      [p.purchaseOrderId,ctx!.actorId,hash,JSON.stringify(purchaseReceipt),ctx!.correlationId,now]);
     await db(`UPDATE purchase_requisitions SET status='converted',purchase_order_id=$3,
       row_version=row_version+1,updated_at=$4 WHERE id=$1 AND owner_id=$2`,
      [p.id,ctx!.actorId,p.purchaseOrderId,now]);
     receipt={ok:true,resource:{type:'purchaseRequisition',id:p.id,rowVersion:oldVersion+1,status:'converted'},
      purchaseOrderId:p.purchaseOrderId,purchaseTotalScaled:String(priced.total),
      next:'Approve supplier purchase order, receive physical goods, match supplier document and register AP'};
    }
   }
   await db(`INSERT INTO purchase_requisition_events(id,requisition_id,owner_id,actor_id,action,row_version,
     request_hash,result,correlation_id,created_at)
     VALUES($1,$2,$3,$3,$4,$5,$6,$7,$8,$9)`,
    [p.key,p.id,ctx!.actorId,p.action,Number((receipt.resource as {rowVersion:number}).rowVersion),
     hash,JSON.stringify(receipt),ctx!.correlationId,now]);
   return receipt;
  });
  return respond(result,ctx,p.action==='create'?201:200);
 }catch(e){return failure(e,ctx);}
}
+bind.length;}
   if(search){bind.push('%'+search+'%');where+=' AND (r.reference ILIKE 
   const rows=await db(`SELECT r.id,r.service_order_id AS "orderId",r.supplier_id AS "supplierId",
    r.reference,r.justification,r.status,r.row_version AS "rowVersion",
    r.approved_by AS "approvedBy",r.purchase_order_id AS "purchaseOrderId",r.expected_on AS "expectedOn",
    r.created_at AS "createdAt",r.freight_scaled AS "freightScaled",r.additional_costs_scaled AS "additionalCostsScaled",
    (SELECT COUNT(*)::int FROM purchase_requisition_lines l WHERE l.requisition_id=r.id) AS "lineCount",
    (SELECT (COALESCE(SUM((l.quantity_milli::bigint*l.unit_price_scaled+500)/1000 -
      l.discount_scaled +l.tax_scaled),0)+r.freight_scaled+r.additional_costs_scaled)::text
     FROM purchase_requisition_lines l WHERE l.requisition_id=r.id) AS "approvedBasisScaled",
    po.status AS "purchaseOrderStatus"
    FROM purchase_requisitions r LEFT JOIN supplier_purchase_orders po ON po.id=r.purchase_order_id AND po.owner_id=r.owner_id
    WHERE r.owner_id=$1 ORDER BY r.created_at DESC,r.id DESC LIMIT 25 OFFSET $2`,[ctx!.actorId,(page-1)*25]);
   return {items:rows.rows,total:Number(n.rows[0]?.count??0)};
  });
  return respond({...result,pageInfo:{page,pageSize:25,total:result.total,hasMore:page*25<result.total},
   process:'Requisição aprovada forma pedido nativo; somente recebimento físico e conferência documental posteriores geram contas a pagar.'},ctx);
 }catch(e){return failure(e,ctx);}
}
export async function POST(request:Request){
 let ctx:RequestContext|undefined;
 try{
  ctx=requestContext(request,true);
  const parsed=command.safeParse(await jsonBody(request));
  if(!parsed.success)throw new ApiError(400,'VALIDATION_FAILED','Requisição ou comando inválido.');
  const p=parsed.data,hash=await fingerprint({actor:ctx.actorId,scope:'procurement.requisition',payload:p});
  const result=await database().transaction(async db=>{
   await db('SELECT pg_advisory_xact_lock(hashtext($1))',[p.key]);
   const existing=await db('SELECT actor_id,request_hash,result FROM purchase_requisition_events WHERE id=$1',[p.key]);
   if(existing.rowCount){
    const r=existing.rows[0];
    if(r.actor_id!==ctx!.actorId||r.request_hash!==hash)
     throw new ApiError(409,'IDEMPOTENCY_CONFLICT','Chave utilizada em outra requisição.');
    return {...json(r.result),replayed:true};
   }
   const now=new Date().toISOString();
   let receipt:Record<string,unknown>;
   if(p.action==='create'){
    if(new Set(p.lines.map(x=>x.itemId)).size!==p.lines.length||new Set(p.lines.map(x=>x.id)).size!==p.lines.length)
     throw new ApiError(400,'VALIDATION_FAILED','Material ou linha duplicada.');
    try{
     pricePurchaseOrder({id:p.id,supplierId:p.supplierId,reference:p.reference,expectedOn:p.expectedOn,
      freight:p.freightScaled,additionalCosts:p.additionalCostsScaled,lines:p.lines.map(x=>({
       id:x.id,itemId:x.itemId,quantity:x.quantityMilli,unitPrice:x.unitPriceScaled,
       discount:x.discountScaled,tax:x.taxScaled}))});
    }catch(e){if(e instanceof PurchasePricingError)throw new ApiError(400,'VALIDATION_FAILED',e.message);throw e;}
    const supplier=await db("SELECT id FROM suppliers WHERE id=$1 AND owner_id=$2 AND status='active' FOR SHARE",[p.supplierId,ctx!.actorId]);
    if(!supplier.rowCount)throw new ApiError(404,'NOT_FOUND','Fornecedor ativo indisponível.');
    if(p.orderId){
     const os=await db("SELECT id FROM service_orders WHERE id=$1 AND owner_id=$2 AND status NOT IN ('completed','cancelled') FOR SHARE",
      [p.orderId,ctx!.actorId]);
     if(!os.rowCount)throw new ApiError(409,'INVALID_SOURCE','OS indisponível para requisição.');
    }
    const catalog=await db('SELECT id FROM inventory_items WHERE owner_id=$1 AND id=ANY($2::text[]) ORDER BY id FOR SHARE',
     [ctx!.actorId,p.lines.map(x=>x.itemId)]);
    if(catalog.rowCount!==p.lines.length)throw new ApiError(404,'NOT_FOUND','Material não pertence à empresa.');
    await db(`INSERT INTO purchase_requisitions(id,owner_id,service_order_id,supplier_id,reference,justification,
      expected_on,freight_scaled,additional_costs_scaled,requested_by,created_at,updated_at)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$2,$10,$10)`,
     [p.id,ctx!.actorId,p.orderId,p.supplierId,p.reference,p.justification,p.expectedOn,
      p.freightScaled,p.additionalCostsScaled,now]);
    for(let i=0;i<p.lines.length;i++){
     const x=p.lines[i];
     await db(`INSERT INTO purchase_requisition_lines(id,requisition_id,owner_id,item_id,quantity_milli,
       unit_price_scaled,discount_scaled,tax_scaled,position)
       VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
      [x.id,p.id,ctx!.actorId,x.itemId,x.quantityMilli,x.unitPriceScaled,x.discountScaled,x.taxScaled,i+1]);
    }
    receipt={ok:true,resource:{type:'purchaseRequisition',id:p.id,rowVersion:1,status:'draft'}};
   }else{
    const locked=await db('SELECT * FROM purchase_requisitions WHERE id=$1 AND owner_id=$2 FOR UPDATE',[p.id,ctx!.actorId]);
    if(!locked.rowCount)throw new ApiError(404,'NOT_FOUND','Requisição indisponível.');
    const row=locked.rows[0],oldVersion=Number(row.row_version);
    if(oldVersion!==p.expectedVersion)throw new ApiError(409,'VERSION_CONFLICT','Requisição mudou.');
    // A requisition must not authorize new purchasing after the originating
    // service order has closed. Lock the OS row so closure cannot race approval
    // or conversion to a supplier order in another transaction.
    if((p.action==='approve'||p.action==='convert')&&row.service_order_id){
     const source=await db('SELECT status FROM service_orders WHERE id=$1 AND owner_id=$2 FOR SHARE',
      [row.service_order_id,ctx!.actorId]);
     if(!source.rowCount||['completed','cancelled'].includes(String(source.rows[0].status)))
      throw new ApiError(409,'SERVICE_ORDER_CLOSED',
       'A OS vinculada foi encerrada; a requisição não pode autorizar nova compra.');
    }
    if(p.action==='approve'){
     if(row.status!=='draft')throw new ApiError(409,'INVALID_STATE','Somente rascunhos podem ser aprovados.');
     await db(`UPDATE purchase_requisitions SET status='approved',approved_by=$2,
       row_version=row_version+1,updated_at=$3 WHERE id=$1`,[p.id,ctx!.actorId,now]);
     receipt={ok:true,resource:{type:'purchaseRequisition',id:p.id,rowVersion:oldVersion+1,status:'approved'}};
    }else if(p.action==='cancel'){
     if(!['draft','approved'].includes(String(row.status)))
      throw new ApiError(409,'INVALID_STATE','Compra já convertida ou cancelada.');
     await db(`UPDATE purchase_requisitions SET status='cancelled',row_version=row_version+1,updated_at=$3
      WHERE id=$1 AND owner_id=$2`,[p.id,ctx!.actorId,now]);
     receipt={ok:true,resource:{type:'purchaseRequisition',id:p.id,rowVersion:oldVersion+1,status:'cancelled'}};
    }else{
     if(row.status!=='approved')throw new ApiError(409,'INVALID_STATE','Compra exige aprovação formal anterior.');
     const supplier=await db("SELECT id FROM suppliers WHERE id=$1 AND owner_id=$2 AND status='active' FOR SHARE",[row.supplier_id,ctx!.actorId]);
     if(!supplier.rowCount)throw new ApiError(409,'SUPPLIER_UNAVAILABLE','Fornecedor inativo.');
     const lineRows=await db(`SELECT id,item_id,quantity_milli,unit_price_scaled,discount_scaled,tax_scaled,
       position FROM purchase_requisition_lines WHERE requisition_id=$1 AND owner_id=$2 ORDER BY position,id FOR SHARE`,
      [p.id,ctx!.actorId]);
     if(!lineRows.rowCount)throw new ApiError(409,'REQUISITION_EMPTY','Sem materiais aprovados.');
     const ids=lineRows.rows.map(l=>String(l.item_id));
     const owned=await db('SELECT id FROM inventory_items WHERE owner_id=$1 AND id=ANY($2::text[]) ORDER BY id FOR SHARE',
       [ctx!.actorId,ids]);
     if(owned.rowCount!==lineRows.rowCount)throw new ApiError(409,'ITEM_UNAVAILABLE','Material indisponível.');
     let priced;
     try{
      priced=pricePurchaseOrder({id:p.purchaseOrderId,supplierId:String(row.supplier_id),
       reference:String(row.reference),expectedOn:String(row.expected_on).slice(0,10),
       freight:Number(row.freight_scaled),additionalCosts:Number(row.additional_costs_scaled),
       lines:lineRows.rows.map(l=>({id:crypto.randomUUID(),itemId:String(l.item_id),
        quantity:Number(l.quantity_milli),unitPrice:Number(l.unit_price_scaled),
        discount:Number(l.discount_scaled),tax:Number(l.tax_scaled),position:Number(l.position)}))});
     }catch(e){if(e instanceof PurchasePricingError)throw new ApiError(409,'VALUATION_INVALID',e.message);throw e;}
     const first=priced.lines[0];
     await db(`INSERT INTO supplier_purchase_orders
       (id,owner_id,supplier_id,item_id,reference,quantity,unit_price,total,expected_on,currency,freight,
        additional_costs,created_at,updated_at,request_hash)
       VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,'BRL',$10,$11,$12,$12,$13)`,
      [p.purchaseOrderId,ctx!.actorId,row.supplier_id,first.itemId,row.reference,first.quantity,first.unitPrice,
       priced.total,String(row.expected_on).slice(0,10),row.freight_scaled,row.additional_costs_scaled,now,hash]);
     for(const l of priced.lines)
      await db(`INSERT INTO supplier_purchase_order_lines(id,order_id,owner_id,item_id,position,quantity,
       unit_price,discount,tax,subtotal,created_at) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
      [l.id,p.purchaseOrderId,ctx!.actorId,l.itemId,l.position,l.quantity,l.unitPrice,l.discount,l.tax,l.subtotal,now]);
     const purchaseReceipt={ok:true,resource:{type:'supplierPurchaseOrder',id:p.purchaseOrderId,rowVersion:1}};
     await db(`INSERT INTO procurement_commands(id,actor_id,entity_type,entity_id,command,request_hash,result,
       correlation_id,created_at) VALUES($1,$2,'supplierPurchaseOrder',$1,'register',$3,$4,$5,$6)`,
      [p.purchaseOrderId,ctx!.actorId,hash,JSON.stringify(purchaseReceipt),ctx!.correlationId,now]);
     await db(`UPDATE purchase_requisitions SET status='converted',purchase_order_id=$3,
       row_version=row_version+1,updated_at=$4 WHERE id=$1 AND owner_id=$2`,
      [p.id,ctx!.actorId,p.purchaseOrderId,now]);
     receipt={ok:true,resource:{type:'purchaseRequisition',id:p.id,rowVersion:oldVersion+1,status:'converted'},
      purchaseOrderId:p.purchaseOrderId,purchaseTotalScaled:String(priced.total),
      next:'Approve supplier purchase order, receive physical goods, match supplier document and register AP'};
    }
   }
   await db(`INSERT INTO purchase_requisition_events(id,requisition_id,owner_id,actor_id,action,row_version,
     request_hash,result,correlation_id,created_at)
     VALUES($1,$2,$3,$3,$4,$5,$6,$7,$8,$9)`,
    [p.key,p.id,ctx!.actorId,p.action,Number((receipt.resource as {rowVersion:number}).rowVersion),
     hash,JSON.stringify(receipt),ctx!.correlationId,now]);
   return receipt;
  });
  return respond(result,ctx,p.action==='create'?201:200);
 }catch(e){return failure(e,ctx);}
}
+bind.length+' OR r.justification ILIKE 
   const rows=await db(`SELECT r.id,r.service_order_id AS "orderId",r.supplier_id AS "supplierId",
    r.reference,r.justification,r.status,r.row_version AS "rowVersion",
    r.approved_by AS "approvedBy",r.purchase_order_id AS "purchaseOrderId",r.expected_on AS "expectedOn",
    r.created_at AS "createdAt",r.freight_scaled AS "freightScaled",r.additional_costs_scaled AS "additionalCostsScaled",
    (SELECT COUNT(*)::int FROM purchase_requisition_lines l WHERE l.requisition_id=r.id) AS "lineCount",
    (SELECT (COALESCE(SUM((l.quantity_milli::bigint*l.unit_price_scaled+500)/1000 -
      l.discount_scaled +l.tax_scaled),0)+r.freight_scaled+r.additional_costs_scaled)::text
     FROM purchase_requisition_lines l WHERE l.requisition_id=r.id) AS "approvedBasisScaled",
    po.status AS "purchaseOrderStatus"
    FROM purchase_requisitions r LEFT JOIN supplier_purchase_orders po ON po.id=r.purchase_order_id AND po.owner_id=r.owner_id
    WHERE r.owner_id=$1 ORDER BY r.created_at DESC,r.id DESC LIMIT 25 OFFSET $2`,[ctx!.actorId,(page-1)*25]);
   return {items:rows.rows,total:Number(n.rows[0]?.count??0)};
  });
  return respond({...result,pageInfo:{page,pageSize:25,total:result.total,hasMore:page*25<result.total},
   process:'Requisição aprovada forma pedido nativo; somente recebimento físico e conferência documental posteriores geram contas a pagar.'},ctx);
 }catch(e){return failure(e,ctx);}
}
export async function POST(request:Request){
 let ctx:RequestContext|undefined;
 try{
  ctx=requestContext(request,true);
  const parsed=command.safeParse(await jsonBody(request));
  if(!parsed.success)throw new ApiError(400,'VALIDATION_FAILED','Requisição ou comando inválido.');
  const p=parsed.data,hash=await fingerprint({actor:ctx.actorId,scope:'procurement.requisition',payload:p});
  const result=await database().transaction(async db=>{
   await db('SELECT pg_advisory_xact_lock(hashtext($1))',[p.key]);
   const existing=await db('SELECT actor_id,request_hash,result FROM purchase_requisition_events WHERE id=$1',[p.key]);
   if(existing.rowCount){
    const r=existing.rows[0];
    if(r.actor_id!==ctx!.actorId||r.request_hash!==hash)
     throw new ApiError(409,'IDEMPOTENCY_CONFLICT','Chave utilizada em outra requisição.');
    return {...json(r.result),replayed:true};
   }
   const now=new Date().toISOString();
   let receipt:Record<string,unknown>;
   if(p.action==='create'){
    if(new Set(p.lines.map(x=>x.itemId)).size!==p.lines.length||new Set(p.lines.map(x=>x.id)).size!==p.lines.length)
     throw new ApiError(400,'VALIDATION_FAILED','Material ou linha duplicada.');
    try{
     pricePurchaseOrder({id:p.id,supplierId:p.supplierId,reference:p.reference,expectedOn:p.expectedOn,
      freight:p.freightScaled,additionalCosts:p.additionalCostsScaled,lines:p.lines.map(x=>({
       id:x.id,itemId:x.itemId,quantity:x.quantityMilli,unitPrice:x.unitPriceScaled,
       discount:x.discountScaled,tax:x.taxScaled}))});
    }catch(e){if(e instanceof PurchasePricingError)throw new ApiError(400,'VALIDATION_FAILED',e.message);throw e;}
    const supplier=await db("SELECT id FROM suppliers WHERE id=$1 AND owner_id=$2 AND status='active' FOR SHARE",[p.supplierId,ctx!.actorId]);
    if(!supplier.rowCount)throw new ApiError(404,'NOT_FOUND','Fornecedor ativo indisponível.');
    if(p.orderId){
     const os=await db("SELECT id FROM service_orders WHERE id=$1 AND owner_id=$2 AND status NOT IN ('completed','cancelled') FOR SHARE",
      [p.orderId,ctx!.actorId]);
     if(!os.rowCount)throw new ApiError(409,'INVALID_SOURCE','OS indisponível para requisição.');
    }
    const catalog=await db('SELECT id FROM inventory_items WHERE owner_id=$1 AND id=ANY($2::text[]) ORDER BY id FOR SHARE',
     [ctx!.actorId,p.lines.map(x=>x.itemId)]);
    if(catalog.rowCount!==p.lines.length)throw new ApiError(404,'NOT_FOUND','Material não pertence à empresa.');
    await db(`INSERT INTO purchase_requisitions(id,owner_id,service_order_id,supplier_id,reference,justification,
      expected_on,freight_scaled,additional_costs_scaled,requested_by,created_at,updated_at)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$2,$10,$10)`,
     [p.id,ctx!.actorId,p.orderId,p.supplierId,p.reference,p.justification,p.expectedOn,
      p.freightScaled,p.additionalCostsScaled,now]);
    for(let i=0;i<p.lines.length;i++){
     const x=p.lines[i];
     await db(`INSERT INTO purchase_requisition_lines(id,requisition_id,owner_id,item_id,quantity_milli,
       unit_price_scaled,discount_scaled,tax_scaled,position)
       VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
      [x.id,p.id,ctx!.actorId,x.itemId,x.quantityMilli,x.unitPriceScaled,x.discountScaled,x.taxScaled,i+1]);
    }
    receipt={ok:true,resource:{type:'purchaseRequisition',id:p.id,rowVersion:1,status:'draft'}};
   }else{
    const locked=await db('SELECT * FROM purchase_requisitions WHERE id=$1 AND owner_id=$2 FOR UPDATE',[p.id,ctx!.actorId]);
    if(!locked.rowCount)throw new ApiError(404,'NOT_FOUND','Requisição indisponível.');
    const row=locked.rows[0],oldVersion=Number(row.row_version);
    if(oldVersion!==p.expectedVersion)throw new ApiError(409,'VERSION_CONFLICT','Requisição mudou.');
    // A requisition must not authorize new purchasing after the originating
    // service order has closed. Lock the OS row so closure cannot race approval
    // or conversion to a supplier order in another transaction.
    if((p.action==='approve'||p.action==='convert')&&row.service_order_id){
     const source=await db('SELECT status FROM service_orders WHERE id=$1 AND owner_id=$2 FOR SHARE',
      [row.service_order_id,ctx!.actorId]);
     if(!source.rowCount||['completed','cancelled'].includes(String(source.rows[0].status)))
      throw new ApiError(409,'SERVICE_ORDER_CLOSED',
       'A OS vinculada foi encerrada; a requisição não pode autorizar nova compra.');
    }
    if(p.action==='approve'){
     if(row.status!=='draft')throw new ApiError(409,'INVALID_STATE','Somente rascunhos podem ser aprovados.');
     await db(`UPDATE purchase_requisitions SET status='approved',approved_by=$2,
       row_version=row_version+1,updated_at=$3 WHERE id=$1`,[p.id,ctx!.actorId,now]);
     receipt={ok:true,resource:{type:'purchaseRequisition',id:p.id,rowVersion:oldVersion+1,status:'approved'}};
    }else if(p.action==='cancel'){
     if(!['draft','approved'].includes(String(row.status)))
      throw new ApiError(409,'INVALID_STATE','Compra já convertida ou cancelada.');
     await db(`UPDATE purchase_requisitions SET status='cancelled',row_version=row_version+1,updated_at=$3
      WHERE id=$1 AND owner_id=$2`,[p.id,ctx!.actorId,now]);
     receipt={ok:true,resource:{type:'purchaseRequisition',id:p.id,rowVersion:oldVersion+1,status:'cancelled'}};
    }else{
     if(row.status!=='approved')throw new ApiError(409,'INVALID_STATE','Compra exige aprovação formal anterior.');
     const supplier=await db("SELECT id FROM suppliers WHERE id=$1 AND owner_id=$2 AND status='active' FOR SHARE",[row.supplier_id,ctx!.actorId]);
     if(!supplier.rowCount)throw new ApiError(409,'SUPPLIER_UNAVAILABLE','Fornecedor inativo.');
     const lineRows=await db(`SELECT id,item_id,quantity_milli,unit_price_scaled,discount_scaled,tax_scaled,
       position FROM purchase_requisition_lines WHERE requisition_id=$1 AND owner_id=$2 ORDER BY position,id FOR SHARE`,
      [p.id,ctx!.actorId]);
     if(!lineRows.rowCount)throw new ApiError(409,'REQUISITION_EMPTY','Sem materiais aprovados.');
     const ids=lineRows.rows.map(l=>String(l.item_id));
     const owned=await db('SELECT id FROM inventory_items WHERE owner_id=$1 AND id=ANY($2::text[]) ORDER BY id FOR SHARE',
       [ctx!.actorId,ids]);
     if(owned.rowCount!==lineRows.rowCount)throw new ApiError(409,'ITEM_UNAVAILABLE','Material indisponível.');
     let priced;
     try{
      priced=pricePurchaseOrder({id:p.purchaseOrderId,supplierId:String(row.supplier_id),
       reference:String(row.reference),expectedOn:String(row.expected_on).slice(0,10),
       freight:Number(row.freight_scaled),additionalCosts:Number(row.additional_costs_scaled),
       lines:lineRows.rows.map(l=>({id:crypto.randomUUID(),itemId:String(l.item_id),
        quantity:Number(l.quantity_milli),unitPrice:Number(l.unit_price_scaled),
        discount:Number(l.discount_scaled),tax:Number(l.tax_scaled),position:Number(l.position)}))});
     }catch(e){if(e instanceof PurchasePricingError)throw new ApiError(409,'VALUATION_INVALID',e.message);throw e;}
     const first=priced.lines[0];
     await db(`INSERT INTO supplier_purchase_orders
       (id,owner_id,supplier_id,item_id,reference,quantity,unit_price,total,expected_on,currency,freight,
        additional_costs,created_at,updated_at,request_hash)
       VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,'BRL',$10,$11,$12,$12,$13)`,
      [p.purchaseOrderId,ctx!.actorId,row.supplier_id,first.itemId,row.reference,first.quantity,first.unitPrice,
       priced.total,String(row.expected_on).slice(0,10),row.freight_scaled,row.additional_costs_scaled,now,hash]);
     for(const l of priced.lines)
      await db(`INSERT INTO supplier_purchase_order_lines(id,order_id,owner_id,item_id,position,quantity,
       unit_price,discount,tax,subtotal,created_at) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
      [l.id,p.purchaseOrderId,ctx!.actorId,l.itemId,l.position,l.quantity,l.unitPrice,l.discount,l.tax,l.subtotal,now]);
     const purchaseReceipt={ok:true,resource:{type:'supplierPurchaseOrder',id:p.purchaseOrderId,rowVersion:1}};
     await db(`INSERT INTO procurement_commands(id,actor_id,entity_type,entity_id,command,request_hash,result,
       correlation_id,created_at) VALUES($1,$2,'supplierPurchaseOrder',$1,'register',$3,$4,$5,$6)`,
      [p.purchaseOrderId,ctx!.actorId,hash,JSON.stringify(purchaseReceipt),ctx!.correlationId,now]);
     await db(`UPDATE purchase_requisitions SET status='converted',purchase_order_id=$3,
       row_version=row_version+1,updated_at=$4 WHERE id=$1 AND owner_id=$2`,
      [p.id,ctx!.actorId,p.purchaseOrderId,now]);
     receipt={ok:true,resource:{type:'purchaseRequisition',id:p.id,rowVersion:oldVersion+1,status:'converted'},
      purchaseOrderId:p.purchaseOrderId,purchaseTotalScaled:String(priced.total),
      next:'Approve supplier purchase order, receive physical goods, match supplier document and register AP'};
    }
   }
   await db(`INSERT INTO purchase_requisition_events(id,requisition_id,owner_id,actor_id,action,row_version,
     request_hash,result,correlation_id,created_at)
     VALUES($1,$2,$3,$3,$4,$5,$6,$7,$8,$9)`,
    [p.key,p.id,ctx!.actorId,p.action,Number((receipt.resource as {rowVersion:number}).rowVersion),
     hash,JSON.stringify(receipt),ctx!.correlationId,now]);
   return receipt;
  });
  return respond(result,ctx,p.action==='create'?201:200);
 }catch(e){return failure(e,ctx);}
}
+bind.length+')';}
   const n=await db('SELECT COUNT(*)::int AS count FROM purchase_requisitions r WHERE '+where,bind);
   const rows=await db(`SELECT r.id,r.service_order_id AS "orderId",r.supplier_id AS "supplierId",
    r.reference,r.justification,r.status,r.row_version AS "rowVersion",
    r.approved_by AS "approvedBy",r.purchase_order_id AS "purchaseOrderId",r.expected_on AS "expectedOn",
    r.created_at AS "createdAt",r.freight_scaled AS "freightScaled",r.additional_costs_scaled AS "additionalCostsScaled",
    (SELECT COUNT(*)::int FROM purchase_requisition_lines l WHERE l.requisition_id=r.id) AS "lineCount",
    (SELECT (COALESCE(SUM((l.quantity_milli::bigint*l.unit_price_scaled+500)/1000 -
      l.discount_scaled +l.tax_scaled),0)+r.freight_scaled+r.additional_costs_scaled)::text
     FROM purchase_requisition_lines l WHERE l.requisition_id=r.id) AS "approvedBasisScaled",
    po.status AS "purchaseOrderStatus"
    FROM purchase_requisitions r LEFT JOIN supplier_purchase_orders po ON po.id=r.purchase_order_id AND po.owner_id=r.owner_id
    WHERE r.owner_id=$1 ORDER BY r.created_at DESC,r.id DESC LIMIT 25 OFFSET $2`,[ctx!.actorId,(page-1)*25]);
   return {items:rows.rows,total:Number(n.rows[0]?.count??0)};
  });
  return respond({...result,pageInfo:{page,pageSize:25,total:result.total,hasMore:page*25<result.total},
   process:'Requisição aprovada forma pedido nativo; somente recebimento físico e conferência documental posteriores geram contas a pagar.'},ctx);
 }catch(e){return failure(e,ctx);}
}
export async function POST(request:Request){
 let ctx:RequestContext|undefined;
 try{
  ctx=requestContext(request,true);
  const parsed=command.safeParse(await jsonBody(request));
  if(!parsed.success)throw new ApiError(400,'VALIDATION_FAILED','Requisição ou comando inválido.');
  const p=parsed.data,hash=await fingerprint({actor:ctx.actorId,scope:'procurement.requisition',payload:p});
  const result=await database().transaction(async db=>{
   await db('SELECT pg_advisory_xact_lock(hashtext($1))',[p.key]);
   const existing=await db('SELECT actor_id,request_hash,result FROM purchase_requisition_events WHERE id=$1',[p.key]);
   if(existing.rowCount){
    const r=existing.rows[0];
    if(r.actor_id!==ctx!.actorId||r.request_hash!==hash)
     throw new ApiError(409,'IDEMPOTENCY_CONFLICT','Chave utilizada em outra requisição.');
    return {...json(r.result),replayed:true};
   }
   const now=new Date().toISOString();
   let receipt:Record<string,unknown>;
   if(p.action==='create'){
    if(new Set(p.lines.map(x=>x.itemId)).size!==p.lines.length||new Set(p.lines.map(x=>x.id)).size!==p.lines.length)
     throw new ApiError(400,'VALIDATION_FAILED','Material ou linha duplicada.');
    try{
     pricePurchaseOrder({id:p.id,supplierId:p.supplierId,reference:p.reference,expectedOn:p.expectedOn,
      freight:p.freightScaled,additionalCosts:p.additionalCostsScaled,lines:p.lines.map(x=>({
       id:x.id,itemId:x.itemId,quantity:x.quantityMilli,unitPrice:x.unitPriceScaled,
       discount:x.discountScaled,tax:x.taxScaled}))});
    }catch(e){if(e instanceof PurchasePricingError)throw new ApiError(400,'VALIDATION_FAILED',e.message);throw e;}
    const supplier=await db("SELECT id FROM suppliers WHERE id=$1 AND owner_id=$2 AND status='active' FOR SHARE",[p.supplierId,ctx!.actorId]);
    if(!supplier.rowCount)throw new ApiError(404,'NOT_FOUND','Fornecedor ativo indisponível.');
    if(p.orderId){
     const os=await db("SELECT id FROM service_orders WHERE id=$1 AND owner_id=$2 AND status NOT IN ('completed','cancelled') FOR SHARE",
      [p.orderId,ctx!.actorId]);
     if(!os.rowCount)throw new ApiError(409,'INVALID_SOURCE','OS indisponível para requisição.');
    }
    const catalog=await db('SELECT id FROM inventory_items WHERE owner_id=$1 AND id=ANY($2::text[]) ORDER BY id FOR SHARE',
     [ctx!.actorId,p.lines.map(x=>x.itemId)]);
    if(catalog.rowCount!==p.lines.length)throw new ApiError(404,'NOT_FOUND','Material não pertence à empresa.');
    await db(`INSERT INTO purchase_requisitions(id,owner_id,service_order_id,supplier_id,reference,justification,
      expected_on,freight_scaled,additional_costs_scaled,requested_by,created_at,updated_at)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$2,$10,$10)`,
     [p.id,ctx!.actorId,p.orderId,p.supplierId,p.reference,p.justification,p.expectedOn,
      p.freightScaled,p.additionalCostsScaled,now]);
    for(let i=0;i<p.lines.length;i++){
     const x=p.lines[i];
     await db(`INSERT INTO purchase_requisition_lines(id,requisition_id,owner_id,item_id,quantity_milli,
       unit_price_scaled,discount_scaled,tax_scaled,position)
       VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
      [x.id,p.id,ctx!.actorId,x.itemId,x.quantityMilli,x.unitPriceScaled,x.discountScaled,x.taxScaled,i+1]);
    }
    receipt={ok:true,resource:{type:'purchaseRequisition',id:p.id,rowVersion:1,status:'draft'}};
   }else{
    const locked=await db('SELECT * FROM purchase_requisitions WHERE id=$1 AND owner_id=$2 FOR UPDATE',[p.id,ctx!.actorId]);
    if(!locked.rowCount)throw new ApiError(404,'NOT_FOUND','Requisição indisponível.');
    const row=locked.rows[0],oldVersion=Number(row.row_version);
    if(oldVersion!==p.expectedVersion)throw new ApiError(409,'VERSION_CONFLICT','Requisição mudou.');
    // A requisition must not authorize new purchasing after the originating
    // service order has closed. Lock the OS row so closure cannot race approval
    // or conversion to a supplier order in another transaction.
    if((p.action==='approve'||p.action==='convert')&&row.service_order_id){
     const source=await db('SELECT status FROM service_orders WHERE id=$1 AND owner_id=$2 FOR SHARE',
      [row.service_order_id,ctx!.actorId]);
     if(!source.rowCount||['completed','cancelled'].includes(String(source.rows[0].status)))
      throw new ApiError(409,'SERVICE_ORDER_CLOSED',
       'A OS vinculada foi encerrada; a requisição não pode autorizar nova compra.');
    }
    if(p.action==='approve'){
     if(row.status!=='draft')throw new ApiError(409,'INVALID_STATE','Somente rascunhos podem ser aprovados.');
     await db(`UPDATE purchase_requisitions SET status='approved',approved_by=$2,
       row_version=row_version+1,updated_at=$3 WHERE id=$1`,[p.id,ctx!.actorId,now]);
     receipt={ok:true,resource:{type:'purchaseRequisition',id:p.id,rowVersion:oldVersion+1,status:'approved'}};
    }else if(p.action==='cancel'){
     if(!['draft','approved'].includes(String(row.status)))
      throw new ApiError(409,'INVALID_STATE','Compra já convertida ou cancelada.');
     await db(`UPDATE purchase_requisitions SET status='cancelled',row_version=row_version+1,updated_at=$3
      WHERE id=$1 AND owner_id=$2`,[p.id,ctx!.actorId,now]);
     receipt={ok:true,resource:{type:'purchaseRequisition',id:p.id,rowVersion:oldVersion+1,status:'cancelled'}};
    }else{
     if(row.status!=='approved')throw new ApiError(409,'INVALID_STATE','Compra exige aprovação formal anterior.');
     const supplier=await db("SELECT id FROM suppliers WHERE id=$1 AND owner_id=$2 AND status='active' FOR SHARE",[row.supplier_id,ctx!.actorId]);
     if(!supplier.rowCount)throw new ApiError(409,'SUPPLIER_UNAVAILABLE','Fornecedor inativo.');
     const lineRows=await db(`SELECT id,item_id,quantity_milli,unit_price_scaled,discount_scaled,tax_scaled,
       position FROM purchase_requisition_lines WHERE requisition_id=$1 AND owner_id=$2 ORDER BY position,id FOR SHARE`,
      [p.id,ctx!.actorId]);
     if(!lineRows.rowCount)throw new ApiError(409,'REQUISITION_EMPTY','Sem materiais aprovados.');
     const ids=lineRows.rows.map(l=>String(l.item_id));
     const owned=await db('SELECT id FROM inventory_items WHERE owner_id=$1 AND id=ANY($2::text[]) ORDER BY id FOR SHARE',
       [ctx!.actorId,ids]);
     if(owned.rowCount!==lineRows.rowCount)throw new ApiError(409,'ITEM_UNAVAILABLE','Material indisponível.');
     let priced;
     try{
      priced=pricePurchaseOrder({id:p.purchaseOrderId,supplierId:String(row.supplier_id),
       reference:String(row.reference),expectedOn:String(row.expected_on).slice(0,10),
       freight:Number(row.freight_scaled),additionalCosts:Number(row.additional_costs_scaled),
       lines:lineRows.rows.map(l=>({id:crypto.randomUUID(),itemId:String(l.item_id),
        quantity:Number(l.quantity_milli),unitPrice:Number(l.unit_price_scaled),
        discount:Number(l.discount_scaled),tax:Number(l.tax_scaled),position:Number(l.position)}))});
     }catch(e){if(e instanceof PurchasePricingError)throw new ApiError(409,'VALUATION_INVALID',e.message);throw e;}
     const first=priced.lines[0];
     await db(`INSERT INTO supplier_purchase_orders
       (id,owner_id,supplier_id,item_id,reference,quantity,unit_price,total,expected_on,currency,freight,
        additional_costs,created_at,updated_at,request_hash)
       VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,'BRL',$10,$11,$12,$12,$13)`,
      [p.purchaseOrderId,ctx!.actorId,row.supplier_id,first.itemId,row.reference,first.quantity,first.unitPrice,
       priced.total,String(row.expected_on).slice(0,10),row.freight_scaled,row.additional_costs_scaled,now,hash]);
     for(const l of priced.lines)
      await db(`INSERT INTO supplier_purchase_order_lines(id,order_id,owner_id,item_id,position,quantity,
       unit_price,discount,tax,subtotal,created_at) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
      [l.id,p.purchaseOrderId,ctx!.actorId,l.itemId,l.position,l.quantity,l.unitPrice,l.discount,l.tax,l.subtotal,now]);
     const purchaseReceipt={ok:true,resource:{type:'supplierPurchaseOrder',id:p.purchaseOrderId,rowVersion:1}};
     await db(`INSERT INTO procurement_commands(id,actor_id,entity_type,entity_id,command,request_hash,result,
       correlation_id,created_at) VALUES($1,$2,'supplierPurchaseOrder',$1,'register',$3,$4,$5,$6)`,
      [p.purchaseOrderId,ctx!.actorId,hash,JSON.stringify(purchaseReceipt),ctx!.correlationId,now]);
     await db(`UPDATE purchase_requisitions SET status='converted',purchase_order_id=$3,
       row_version=row_version+1,updated_at=$4 WHERE id=$1 AND owner_id=$2`,
      [p.id,ctx!.actorId,p.purchaseOrderId,now]);
     receipt={ok:true,resource:{type:'purchaseRequisition',id:p.id,rowVersion:oldVersion+1,status:'converted'},
      purchaseOrderId:p.purchaseOrderId,purchaseTotalScaled:String(priced.total),
      next:'Approve supplier purchase order, receive physical goods, match supplier document and register AP'};
    }
   }
   await db(`INSERT INTO purchase_requisition_events(id,requisition_id,owner_id,actor_id,action,row_version,
     request_hash,result,correlation_id,created_at)
     VALUES($1,$2,$3,$3,$4,$5,$6,$7,$8,$9)`,
    [p.key,p.id,ctx!.actorId,p.action,Number((receipt.resource as {rowVersion:number}).rowVersion),
     hash,JSON.stringify(receipt),ctx!.correlationId,now]);
   return receipt;
  });
  return respond(result,ctx,p.action==='create'?201:200);
 }catch(e){return failure(e,ctx);}
}
