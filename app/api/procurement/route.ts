import { z } from 'zod';
import { database } from '../../../db/raw';
import { ApiError, failure, fingerprint, jsonBody, requestContext, respond, validDate, type RequestContext } from '../../../lib/api/http';
import { procurementReceipt, procurementReplay } from '../../../lib/api/procurement-commands';
import { createPurchaseOrder } from '../../../lib/application/procurement';
const id=z.string().uuid();
const MAX_INT4=2147483647;
const quantity=z.string().trim().regex(/^\d{1,9}(?:[,.]\d{1,3})?$/).transform(v=>{const[w,f='']=v.split(/[,.]/);return Number(w)*1000+Number(f.padEnd(3,'0'));}).refine(v=>v>0&&Number.isSafeInteger(v)&&v<=MAX_INT4,'Quantidade fora do limite suportado.');
const money=z.string().trim().regex(/^\d{1,9}(?:[,.]\d{1,4})?$/).transform(v=>{const[w,f='']=v.split(/[,.]/);return Number(w)*10000+Number(f.padEnd(4,'0'));}).refine(v=>v>=0&&Number.isSafeInteger(v));
const create=z.union([
 z.object({type:z.literal('supplier'),id,legalName:z.string().trim().min(2).max(160),document:z.string().trim().min(3).max(40),email:z.union([z.string().trim().email().max(160),z.literal('')]).transform(v=>v||null)}).strict(),
 z.object({type:z.literal('order'),id,supplierId:id,reference:z.string().trim().min(3).max(80),expectedOn:z.string().refine(validDate),freight:money.default('0'),additionalCosts:money.default('0'),lines:z.array(z.object({id,itemId:id,quantity,unitPrice:money.refine(v=>v>0),discount:money.default('0'),tax:money.default('0')}).strict()).min(1).max(30).optional(),itemId:id.optional(),quantity:quantity.optional(),unitPrice:money.refine(v=>v>0).optional()}).strict().superRefine((v,c)=>{if(!v.lines&&!(v.itemId&&v.quantity&&v.unitPrice))c.addIssue({code:'custom',message:'Informe os itens do pedido.'});}),
]);
const query=z.object({q:z.string().trim().max(120).default(''),status:z.enum(['draft','approved','received','cancelled']).optional(),page:z.coerce.number().int().min(1).max(100000).default(1)}).strict();

export async function GET(request:Request){let context:RequestContext|undefined;try{
 context=requestContext(request);const parsed=query.safeParse(Object.fromEntries(new URL(request.url).searchParams));if(!parsed.success)throw new ApiError(400,'VALIDATION_FAILED','Consulta de compras inválida.');
 const v=parsed.data,clauses=['p.owner_id=?'],values:(string|number)[]=[context.actorId];if(v.q){clauses.push("(LOWER(p.reference) LIKE '%' || LOWER(?) || '%' OR LOWER(s.legal_name) LIKE '%' || LOWER(?) || '%' OR EXISTS(SELECT 1 FROM supplier_purchase_order_lines ql JOIN inventory_items qi ON qi.id=ql.item_id WHERE ql.order_id=p.id AND LOWER(qi.name) LIKE '%' || LOWER(?) || '%'))");values.push(v.q,v.q,v.q);}if(v.status){clauses.push('p.status=?');values.push(v.status);}
 const where=' WHERE '+clauses.join(' AND '),from=' FROM supplier_purchase_orders p JOIN suppliers s ON s.id=p.supplier_id',db=database();
 const r=await db.batch([
  db.prepare(`SELECT p.id,p.reference,p.total,p.expected_on AS "expectedOn",p.status,p.row_version AS "rowVersion",p.created_at AS "createdAt",s.id AS "supplierId",s.legal_name AS supplier,COALESCE((SELECT COUNT(*) FROM supplier_purchase_order_lines l WHERE l.order_id=p.id),1) AS "lineCount",COALESCE((SELECT SUM(l.quantity) FROM supplier_purchase_order_lines l WHERE l.order_id=p.id),p.quantity) AS quantity,COALESCE((SELECT SUM(rl.accepted_quantity) FROM procurement_receipt_lines rl JOIN supplier_purchase_order_lines l ON l.id=rl.order_line_id WHERE l.order_id=p.id),CASE WHEN p.status='received' THEN p.quantity ELSE 0 END) AS "receivedQuantity" ${from}${where} ORDER BY p.created_at DESC,p.id DESC LIMIT 26 OFFSET ?`).bind(...values,(v.page-1)*25),
  db.prepare('SELECT COUNT(*) total'+from+where).bind(...values),db.prepare("SELECT COUNT(*) total,COUNT(*) FILTER (WHERE status='draft') draft,COUNT(*) FILTER (WHERE status='approved') approved FROM supplier_purchase_orders WHERE owner_id=?").bind(context.actorId),
  db.prepare("SELECT id,legal_name AS \"legalName\",document FROM suppliers WHERE owner_id=? AND status='active' ORDER BY legal_name LIMIT 100").bind(context.actorId),db.prepare('SELECT id,sku,name,unit FROM inventory_items WHERE owner_id=? ORDER BY sku LIMIT 200').bind(context.actorId),
 ]);return respond({items:r[0].results.slice(0,25),hasMore:r[0].results.length>25,page:v.page,total:Number((r[1].results[0] as {total:number}).total),summary:r[2].results[0],suppliers:r[3].results,inventoryItems:r[4].results},context);
}catch(error){return failure(error,context);}}

export async function POST(request:Request){let context:RequestContext|undefined;let retry:{key:string;hash:string}|undefined;try{
 context=requestContext(request,true);const parsed=create.safeParse(await jsonBody(request));if(!parsed.success)throw new ApiError(400,'VALIDATION_FAILED','Confira os dados do fornecedor ou do pedido.');const data=parsed.data,hash=await fingerprint({actor:context.actorId,scope:'procurement.create',data});retry={key:data.id,hash};const prior=await procurementReplay(data.id,hash,context.actorId);if(prior)return respond(prior,context,201);
 const db=database(),now=new Date().toISOString(),result={ok:true,resource:{type:data.type==='supplier'?'supplier':'supplierPurchaseOrder',id:data.id,rowVersion:1}};
 if(data.type==='supplier')await db.batch([db.prepare('INSERT INTO suppliers(id,owner_id,legal_name,document,email,created_at,updated_at,request_hash) VALUES(?,?,?,?,?,?,?,?)').bind(data.id,context.actorId,data.legalName,data.document,data.email,now,now,hash),procurementReceipt(context,{key:data.id,type:'supplier',id:data.id,command:'register',hash,result,now})]);
 else{const source=data.lines??[{id:data.id,itemId:data.itemId!,quantity:data.quantity!,unitPrice:data.unitPrice!,discount:0,tax:0}];
  await createPurchaseOrder(context,{id:data.id,supplierId:data.supplierId,reference:data.reference,expectedOn:data.expectedOn,freight:data.freight,additionalCosts:data.additionalCosts,lines:source},hash);
 }return respond(result,context,201);
}catch(error){if(context&&retry&&!(error instanceof ApiError)){try{const prior=await procurementReplay(retry.key,retry.hash,context.actorId);if(prior)return respond(prior,context,201);}catch(replay){if(replay instanceof ApiError)return failure(replay,context);}const pg=error&&typeof error==='object'?error as {code?:unknown;constraint?:unknown}:null;
 if(pg?.code==='23503'){
  const fk=String(pg.constraint??'');
  if(fk==='supplier_purchase_orders_supplier_id_suppliers_id_fk')
   return failure(new ApiError(409,'INVALID_SUPPLIER','Fornecedor indisponível.'),context);
  if(fk==='supplier_purchase_orders_item_id_inventory_items_id_fk'||
   fk==='supplier_purchase_order_lines_item_id_inventory_items_id_fk')
   return failure(new ApiError(409,'INVALID_ITEM','Material indisponível.'),context);
 }
 const m=error instanceof Error?error.message:'';if(m.includes('suppliers.owner_id'))return failure(new ApiError(409,'DUPLICATE_SUPPLIER','Fornecedor já cadastrado com este documento.'),context);if(m.includes('supplier_purchase_orders.owner_id'))return failure(new ApiError(409,'DUPLICATE_REFERENCE','Referência de compra já utilizada.'),context);if(m.includes('CISNE_PROCUREMENT_SUPPLIER'))return failure(new ApiError(409,'INVALID_SUPPLIER','Fornecedor indisponível.'),context);if(m.includes('CISNE_PROCUREMENT_ITEM'))return failure(new ApiError(409,'INVALID_ITEM','Material indisponível.'),context);}return failure(error,context);}}
