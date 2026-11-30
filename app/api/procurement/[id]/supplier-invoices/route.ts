import {z} from 'zod';
import {database} from '../../../../../db/raw';
import {ApiError,failure,fingerprint,jsonBody,requestContext,respond,validDate,type RequestContext} from '../../../../../lib/api/http';
import {assertFinancePeriodOpen} from '../../../../../lib/application/finance';
import {postPayableAccrualIfConfigured,savedPayableAccrual} from '../../../../../lib/application/payable-posting';

export const dynamic='force-dynamic';
// All amounts use four stored decimal places. The API will refuse a value
// beyond the currently supported int32 accounting limit; no silent rounding.
const money=z.string().trim().regex(/^\d{1,9}(?:[,.]\d{1,4})?$/)
 .transform(v=>{const [w,f='']=v.split(/[,.]/);return Number(w)*10000+Number(f.padEnd(4,'0'));})
 .refine(v=>Number.isSafeInteger(v)&&v>0&&v<=2147483647);
const input=z.object({
 key:z.string().uuid(),supplierId:z.string().uuid(),
 documentNumber:z.string().trim().min(3).max(80).transform(v=>v.toUpperCase()),
 issueDate:z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
 dueDate:z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
 amount:money,
 receiptLineIds:z.array(z.string().uuid()).min(1).max(100),
}).strict();
type Query=(sql:string,params?:unknown[])=>Promise<{rows:Array<Record<string,unknown>>;rowCount:number|null}>;
type PoLine={id:string;item_id:string;quantity:number;unit_price:number;discount:number;tax:number;subtotal:number};
type Receipt={id:string;order_line_id:string;item_id:string;accepted_quantity:number;rejected_quantity:number;assigned_invoice:string|null;receipt_id:string};
const integer=(v:unknown)=>BigInt(String(v));
const threshold=2147483647n;
type TxResponse={ok:true;replayed:boolean;resource:{id:string;payableId:string;orderId:string;amountScaled:string;accounting:unknown}};

/** Real multi-document workflow. Each immutable physical receipt-line can be
 * invoiced once, as a whole; the final receipt receives all rounding remainder.
 * This does NOT create/send fiscal documents outside CISNE.
 */
export async function POST(request:Request,{params}:{params:Promise<{id:string}>}){
 let context:RequestContext|undefined;
 try{
  context=requestContext(request,true);
  const orderId=(await params).id;
  if(!z.string().uuid().safeParse(orderId).success)
   throw new ApiError(400,'VALIDATION_FAILED','Pedido inválido.');
  const parsed=input.safeParse(await jsonBody(request));
  if(!parsed.success)throw new ApiError(400,'VALIDATION_FAILED','Documento manual de fornecedor inválido.');
  const data=parsed.data;
  if(!validDate(data.issueDate)||!validDate(data.dueDate)||data.dueDate<data.issueDate||
    data.issueDate>new Date().toISOString().slice(0,10))
   throw new ApiError(400,'VALIDATION_FAILED','Datas de documento inconsistentes.');
  if(new Set(data.receiptLineIds).size!==data.receiptLineIds.length)
   throw new ApiError(400,'DUPLICATE_RECEIPT_LINE','Um recebimento físico não pode aparecer duas vezes no mesmo documento.');
  const canonicalReceiptIds=[...data.receiptLineIds].sort();
  const requestHash=await fingerprint({actor:context.actorId,orderId,scope:'procurement.partial_supplier_document',
   data:{...data,receiptLineIds:canonicalReceiptIds}});
  const result=await database().transaction(async(query:Query):Promise<TxResponse>=>{
   const today=new Date().toISOString().slice(0,10);
   await assertFinancePeriodOpen(query,context!.actorId,today);
   const poResult=await query(
    'SELECT p.id,p.owner_id,p.supplier_id,p.reference,p.status,p.total,p.freight,p.additional_costs,p.currency,'+
    's.legal_name,s.status AS supplier_status FROM supplier_purchase_orders p '+
    'JOIN suppliers s ON s.id=p.supplier_id AND s.owner_id=p.owner_id '+
    'WHERE p.id=$1 AND p.owner_id=$2 FOR UPDATE OF p',[orderId,context!.actorId]);
   const po=poResult.rows[0];
   if(!po)throw new ApiError(404,'NOT_FOUND','Pedido indisponível.');
   const prior=await query(
    'SELECT id,owner_id,order_id,request_hash,payable_id,amount FROM procurement_supplier_invoices WHERE id=$1',
    [data.key]);
   if(prior.rows.length){
    const old=prior.rows[0];
    if(old.owner_id!==context!.actorId||old.order_id!==orderId||old.request_hash!==requestHash)
     throw new ApiError(409,'IDEMPOTENCY_CONFLICT','Identificador utilizado em outro documento.');
    const accounting=await savedPayableAccrual(query,String(old.payable_id),context!.actorId);
    return {ok:true,replayed:true,resource:{id:data.key,payableId:String(old.payable_id),
     orderId,amountScaled:String(old.amount),accounting}};
   }
   if(po.supplier_id!==data.supplierId)
    throw new ApiError(409,'SUPPLIER_MISMATCH','Documento pertence a outro fornecedor.');
   if(!['approved','received'].includes(String(po.status))||po.currency!=='BRL'||
      po.supplier_status!=='active')
    throw new ApiError(409,'THREE_WAY_ORDER_NOT_READY','Pedido precisa estar aprovado e fornecedor ativo.');
   const conflict=await query(
    'SELECT 1 FROM procurement_supplier_invoices WHERE owner_id=$1 AND supplier_id=$2 AND document_number=$3 LIMIT 1',
    [context!.actorId,data.supplierId,data.documentNumber]);
   if(conflict.rows.length)
    throw new ApiError(409,'SUPPLIER_INVOICE_DUPLICATE','Número de documento já utilizado para o fornecedor.');
   const occupied=await query('SELECT 1 FROM payables WHERE id=$1',[data.key]);
   if(occupied.rows.length)
    throw new ApiError(409,'IDEMPOTENCY_CONFLICT','Chave de obrigação já utilizada.');
   const rows=await query(
    'SELECT id,item_id,quantity,unit_price,discount,tax,subtotal FROM supplier_purchase_order_lines '+
    'WHERE order_id=$1 AND owner_id=$2 ORDER BY position,id',[orderId,context!.actorId]);
   const lines=rows.rows as unknown as PoLine[];
   if(!lines.length)throw new ApiError(409,'THREE_WAY_NO_ORDER_LINES','Pedido sem itens.');
   const map=new Map<string,{line:PoLine;accepted:bigint;rejected:bigint;value:bigint}>();
   let merchandise=0n,orderedValue=0n;
   for(const line of lines){
    const quantity=integer(line.quantity),unit=integer(line.unit_price);
    if(quantity<=0n||unit<=0n||unit>threshold)
     throw new ApiError(409,'THREE_WAY_INVALID_LINE','Item inválido.');
    const lineValue=(quantity*unit+500n)/1000n-integer(line.discount)+integer(line.tax);
    if(lineValue!==integer(line.subtotal)||lineValue<=0n)
     throw new ApiError(409,'THREE_WAY_PRICE_MISMATCH','Linha diferente do pedido aprovado.');
    merchandise+=lineValue;orderedValue+=quantity;
    map.set(line.id,{line,accepted:0n,rejected:0n,value:0n});
   }
   const overhead=integer(po.freight)+integer(po.additional_costs);
   if(overhead<0n||integer(po.total)!==merchandise+overhead||merchandise<=0n)
    throw new ApiError(409,'THREE_WAY_AMOUNT_MISMATCH','Total do pedido inconsistente.');
   const receipts=await query(
    'SELECT rl.id,rl.order_line_id,rl.item_id,rl.accepted_quantity,rl.rejected_quantity,'+
    'pr.id AS receipt_id,assignment.supplier_invoice_id AS assigned_invoice '+
    'FROM procurement_receipt_lines rl '+
    'JOIN procurement_receipts pr ON pr.id=rl.receipt_id '+
    'LEFT JOIN procurement_supplier_invoice_receipts assignment ON assignment.receipt_line_id=rl.id '+
    'WHERE pr.order_id=$1 AND pr.owner_id=$2 ORDER BY pr.created_at,pr.id,rl.id',
    [orderId,context!.actorId]);
   const selected=new Set(canonicalReceiptIds);
   let expected=0n,covered=0,earnedMerch=0n,prevOverhead=0n;
   const selectedByLine=new Map<string,{quantity:bigint;amount:bigint}>();
   const selectedRows:Receipt[]=[];
   for(const receipt of receipts.rows as unknown as Receipt[]){
    const entry=map.get(receipt.order_line_id);
    if(!entry||entry.line.item_id!==receipt.item_id)
     throw new ApiError(409,'THREE_WAY_RECEIPT_SKU_MISMATCH','Recebimento incompatível com o SKU.');
    const accepted=integer(receipt.accepted_quantity);
    const rejected=integer(receipt.rejected_quantity);
    if(accepted<0n||rejected<0n||entry.accepted+entry.rejected+accepted+rejected>integer(entry.line.quantity))
     throw new ApiError(409,'THREE_WAY_RECEIPT_MISMATCH','Quantidade recebida excede a aprovada.');
    const before=entry.value;
    entry.accepted+=accepted;
    entry.rejected+=rejected;
    entry.value=(integer(entry.line.subtotal)*entry.accepted)/integer(entry.line.quantity);
    const amount=entry.value-before;
    earnedMerch+=amount;
    const overheadTotal=(overhead*earnedMerch)/merchandise;
    const earned=amount+overheadTotal-prevOverhead;
    prevOverhead=overheadTotal;
    if(!selected.has(receipt.id))continue;
    covered++;
    if(accepted<=0n||receipt.assigned_invoice)
     throw new ApiError(409,'RECEIPT_ALREADY_INVOICED','Recebimento não aceito ou já associado a documento.');
    const movement=await query(
     'SELECT COUNT(*)::int AS n,COALESCE(SUM(delta),0)::bigint AS value FROM inventory_movements '+
     'WHERE procurement_receipt_line_id=$1 AND procurement_order_id=$2 AND owner_id=$3 AND item_id=$4',
     [receipt.id,orderId,context!.actorId,entry.line.item_id]);
    if(Number(movement.rows[0]?.n)!==1||integer(movement.rows[0]?.value)!==accepted)
     throw new ApiError(409,'THREE_WAY_INVENTORY_MISMATCH','Recebimento não conferido no estoque.');
    expected+=earned;
    selectedRows.push(receipt);
    const priorLine=selectedByLine.get(entry.line.id)??{quantity:0n,amount:0n};
    selectedByLine.set(entry.line.id,{
     quantity:priorLine.quantity+accepted,amount:priorLine.amount+amount,
    });
   }
   if(covered!==selected.size)
    throw new ApiError(409,'THREE_WAY_RECEIPT_MISMATCH','Linha não pertence a recebimento deste pedido.');
   if(expected<=0n||expected>threshold||expected!==integer(data.amount))
    throw new ApiError(409,'THREE_WAY_AMOUNT_MISMATCH',
     'O valor do documento precisa ser exatamente o montante proporcional dos recebimentos selecionados.');
   const now=new Date().toISOString();
   await query(
    'INSERT INTO payables(id,supplier,source_reference,description,amount,due_date,created_at,actor_id,request_hash,correlation_id) '+
    'VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)',
    [data.key,String(po.legal_name),data.documentNumber,
     'Documento manual parcial de fornecedor / PO '+String(po.reference),data.amount,
     data.dueDate,now,context!.actorId,requestHash,context!.correlationId]);
   const accounting=await postPayableAccrualIfConfigured(query,context!,{
    payableId:data.key,amount:data.amount,effectiveDate:today,requestHash,
   });
   await query('INSERT INTO procurement_supplier_invoices('+
    'id,owner_id,order_id,supplier_id,payable_id,document_number,issue_date,due_date,amount,request_hash,correlation_id,created_at) '+
    'VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)',
    [data.key,context!.actorId,orderId,data.supplierId,data.key,data.documentNumber,
     data.issueDate,data.dueDate,data.amount,requestHash,context!.correlationId,now]);
   for(const [lineId,dataLine] of selectedByLine){
    await query('INSERT INTO procurement_supplier_invoice_lines('+
     'id,supplier_invoice_id,order_line_id,accepted_quantity,unit_price,subtotal) VALUES($1,$2,$3,$4,$5,$6)',
     [crypto.randomUUID(),data.key,lineId,dataLine.quantity.toString(),
      map.get(lineId)!.line.unit_price,dataLine.amount.toString()]);
   }
   for(const receipt of selectedRows)
    await query('INSERT INTO procurement_supplier_invoice_receipts('+
     'id,supplier_invoice_id,receipt_line_id,accepted_quantity) VALUES($1,$2,$3,$4)',
     [crypto.randomUUID(),data.key,receipt.id,receipt.accepted_quantity]);
   await query('INSERT INTO finance_audit_events('+
    'id,entity_type,entity_id,action,actor_id,request_hash,correlation_id,metadata,occurred_at) '+
    "VALUES($1,'procurement_supplier_invoice',$2,'partial_three_way_matched',$3,$4,$5,$6,$7)",
    [crypto.randomUUID(),data.key,context!.actorId,requestHash,context!.correlationId,
     JSON.stringify({orderId,documentNumber:data.documentNumber,receiptLines:selectedRows.length,
      amountScaled:String(data.amount),payableId:data.key,manual:true}),now]);
   return {ok:true,replayed:false,resource:{id:data.key,payableId:data.key,orderId,
    amountScaled:String(data.amount),accounting}};
  });
  return respond(result,context,result.replayed?200:201);
 }catch(e){return failure(e,context);}
}

export async function GET(request:Request,{params}:{params:Promise<{id:string}>}){
 let context:RequestContext|undefined;
 try{
  context=requestContext(request);
  const orderId=(await params).id,page=Number(new URL(request.url).searchParams.get('page')??'1');
  if(!z.string().uuid().safeParse(orderId).success||!Number.isSafeInteger(page)||page<1||page>10000)
   throw new ApiError(400,'VALIDATION_FAILED','Pedido ou página inválidos.');
  const db=database();
  const [po,items,total,receipts,physicalRows,merchandiseSummary]=await db.batch([
   db.prepare('SELECT id,reference,status,total,freight,additional_costs AS "additionalCosts",supplier_id AS "supplierId" FROM supplier_purchase_orders WHERE id=? AND owner_id=?').bind(orderId,context.actorId),
   db.prepare('SELECT i.id,i.document_number AS "documentNumber",i.amount,i.issue_date AS "issueDate",i.due_date AS "dueDate",i.payable_id AS "payableId",p.amount AS "payableAmount" FROM procurement_supplier_invoices i JOIN payables p ON p.id=i.payable_id AND p.actor_id=i.owner_id WHERE i.order_id=? AND i.owner_id=? ORDER BY i.created_at DESC,i.id DESC LIMIT 25 OFFSET ?').bind(orderId,context.actorId,(page-1)*25),
   db.prepare('SELECT COUNT(*)::int AS n,COALESCE(SUM(amount),0)::text AS amount FROM procurement_supplier_invoices WHERE order_id=? AND owner_id=?').bind(orderId,context.actorId),
   db.prepare('SELECT COUNT(*)::int AS n,COUNT(*) FILTER (WHERE ir.receipt_line_id IS NOT NULL)::int AS allocated FROM procurement_receipt_lines rl JOIN procurement_receipts pr ON pr.id=rl.receipt_id LEFT JOIN procurement_supplier_invoice_receipts ir ON ir.receipt_line_id=rl.id WHERE pr.order_id=? AND pr.owner_id=? AND rl.accepted_quantity>0').bind(orderId,context.actorId),
   db.prepare('SELECT rl.id,rl.order_line_id AS "orderLineId",rl.accepted_quantity AS "acceptedQuantity", '+
    'l.quantity,l.subtotal,l.item_id AS "itemId",it.name AS "itemName",it.sku, '+
    'ir.supplier_invoice_id AS "assignedInvoice" FROM procurement_receipt_lines rl '+
    'JOIN procurement_receipts pr ON pr.id=rl.receipt_id '+
    'JOIN supplier_purchase_order_lines l ON l.id=rl.order_line_id AND l.order_id=pr.order_id AND l.owner_id=pr.owner_id '+
    'JOIN inventory_items it ON it.id=l.item_id AND it.owner_id=l.owner_id '+
    'LEFT JOIN procurement_supplier_invoice_receipts ir ON ir.receipt_line_id=rl.id '+
    'WHERE pr.order_id=? AND pr.owner_id=? AND rl.accepted_quantity>0 '+
    'ORDER BY pr.created_at,pr.id,rl.id').bind(orderId,context.actorId),
   db.prepare('SELECT COALESCE(SUM(subtotal),0)::text AS merchandise FROM supplier_purchase_order_lines WHERE order_id=? AND owner_id=?').bind(orderId,context.actorId),
  ]);
  if(!po.results.length)throw new ApiError(404,'NOT_FOUND','Pedido indisponível.');
  const sum=total.results[0] as {n:number;amount:string};
  const r=receipts.results[0] as {n:number;allocated:number};
  const p=po.results[0] as {total:number;freight:number;additionalCosts:number};
  const merchandise=integer((merchandiseSummary.results[0] as {merchandise:string}).merchandise);
  const overhead=integer(p.freight)+integer(p.additionalCosts);
  const qtyByLine=new Map<string,bigint>();
  let accruedMerchandise=0n,previousOverhead=0n;
  const availableReceiptLines=[];
  for(const row of physicalRows.results as Array<{id:string;orderLineId:string;acceptedQuantity:number;
     quantity:number;subtotal:number;itemId:string;itemName:string;sku:string;assignedInvoice:string|null}>){
   const prev=qtyByLine.get(row.orderLineId)??0n,qty=integer(row.quantity),accepted=integer(row.acceptedQuantity);
   if(qty<=0n||accepted<=0n||prev+accepted>qty||merchandise<=0n)
    throw new ApiError(409,'THREE_WAY_RECEIPT_MISMATCH','Prova física de recebimento inconsistente.');
   const oldGross=integer(row.subtotal)*prev/qty,newGross=integer(row.subtotal)*(prev+accepted)/qty;
   qtyByLine.set(row.orderLineId,prev+accepted);
   accruedMerchandise+=newGross-oldGross;
   const nextOverhead=overhead*accruedMerchandise/merchandise;
   const projectedAmount=newGross-oldGross+nextOverhead-previousOverhead;
   previousOverhead=nextOverhead;
   if(!row.assignedInvoice)availableReceiptLines.push({
    id:row.id,orderLineId:row.orderLineId,itemName:row.itemName,sku:row.sku,
    acceptedQuantity:String(row.acceptedQuantity),suggestedAmountScaled:String(projectedAmount)
   });
  }
  return respond({order:po.results[0],items:items.results,availableReceiptLines:availableReceiptLines.slice(0,100),
   availableReceiptLineCount:availableReceiptLines.length,
   totals:{count:sum.n,documentedScaled:sum.amount,remainingScaled:
    (integer(p.total)-integer(sum.amount)).toString(),
    receiptLines:r.n,allocatedReceiptLines:r.allocated},
   pageInfo:{page,pageSize:25,total:sum.n,hasMore:page*25<sum.n},
   policy:'manual_supplier_documents_exact_full_receipt_line_allocations_no_external_fiscal_transmission'
  },context);
 }catch(e){return failure(e,context);}
}
