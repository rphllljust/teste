import {databasePool} from '../../db/raw';
import {ApiError} from '../api/http';
import {classifyProcureToPay,buildProcureToPayTotals} from '../domain/procure-to-pay-status.mjs';
import type {PoolClient} from 'pg';
type Row=Record<string,unknown>;
const txt=(v:unknown)=>v==null?'':String(v);
const n=(v:unknown)=>Number(v??0);
const stage=(key:string,title:string,state:'linked'|'pending'|'exception',items:Row[],module:string)=>({
 key,title,state,module,items:items.slice(0,50).map(v=>({
  id:txt(v.id),reference:txt(v.reference??v.document_number??v.source_reference??v.id),
  state:txt(v.status??v.kind??'documentado'),createdAt:v.created_at?txt(v.created_at):null,
  amountScaled:v.amount!=null?txt(v.amount):undefined
 })),truncated:items.length>50
});
/** An immutable, actor-scoped read model of persisted procurement/AP/GL/bank facts.
 * Not an approval or settlement service. All queries run under one repeatable-read snapshot.
 * A missing posting or match remains unverified, never counted as completed.
 */
export async function getProcureToPayDossier(actorId:string,orderId:string){
 const db:PoolClient=await databasePool().connect();
 try{
  await db.query('BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');
  const read=async(sql:string,values:unknown[]=[])=> (await db.query(sql,values)).rows as Row[];
  const order=(await read(
   'SELECT po.id,po.reference,po.total,po.status,po.created_at,po.expected_on,po.supplier_id,'+
   's.legal_name AS supplier,s.status AS supplier_status '+
   'FROM supplier_purchase_orders po JOIN suppliers s ON s.id=po.supplier_id AND s.owner_id=po.owner_id '+
   'WHERE po.id=$1 AND po.owner_id=$2 LIMIT 1',[orderId,actorId]))[0];
  if(!order)throw new ApiError(404,'NOT_FOUND','Pedido de compra indisponível neste contexto.');
  const lines=await read(
   'SELECT l.id,l.position,l.quantity,l.subtotal,l.item_id,i.sku,i.name,'+
    'COALESCE((SELECT SUM(rl.accepted_quantity) FROM procurement_receipt_lines rl '+
    'JOIN procurement_receipts r ON r.id=rl.receipt_id AND r.owner_id=$2 '+
    'WHERE rl.order_line_id=l.id AND r.order_id=$1),0)::text AS accepted,'+
    'COALESCE((SELECT SUM(rl.rejected_quantity) FROM procurement_receipt_lines rl '+
    'JOIN procurement_receipts r ON r.id=rl.receipt_id AND r.owner_id=$2 '+
    'WHERE rl.order_line_id=l.id AND r.order_id=$1),0)::text AS rejected,'+
    'COALESCE((SELECT SUM(im.delta) FROM inventory_movements im '+
    'WHERE im.procurement_order_id=$1 AND im.owner_id=$2 AND im.item_id=l.item_id '+
    'AND im.procurement_receipt_line_id IN (SELECT rl.id FROM procurement_receipt_lines rl '+
     'JOIN procurement_receipts r ON r.id=rl.receipt_id '+
     'WHERE rl.order_line_id=l.id AND r.order_id=$1 AND r.owner_id=$2)),0)::text AS stock_delta '+
   'FROM supplier_purchase_order_lines l JOIN inventory_items i ON i.id=l.item_id AND i.owner_id=l.owner_id '+
   'WHERE l.order_id=$1 AND l.owner_id=$2 ORDER BY l.position,l.id',[orderId,actorId]);
  const receipts=await read(
   'SELECT id,reference,created_at FROM procurement_receipts WHERE order_id=$1 AND owner_id=$2 '+
   'ORDER BY created_at DESC,id DESC LIMIT 51',[orderId,actorId]);
  const invoices=await read('SELECT si.id,si.document_number,si.issue_date,si.due_date,si.amount,si.status,'+
   'si.created_at,si.payable_id FROM procurement_supplier_invoices si '+
   'WHERE si.order_id=$1 AND si.owner_id=$2 ORDER BY si.created_at DESC,si.id DESC LIMIT 51',[orderId,actorId]);
  // A single payable's journal/bank cannot certify every installment on an
  // order. Multi-document flows are visible and intentionally require a
  // consolidated P2P portfolio; never mark this single-payable dossier complete.
  const multiDocument=invoices.length>1;
  const invoice=invoices.length===1?invoices[0]:undefined;
  const payable=invoice?(await read(
   'SELECT p.id,p.supplier,p.source_reference,p.amount,p.due_date,p.created_at FROM payables p '+
   'WHERE p.id=$1 AND p.actor_id=$2 LIMIT 1',[invoice.payable_id,actorId]))[0]:undefined;
  const payments=payable?await read(
   'SELECT id,kind,reverses_id,amount::text AS "amountScaled",effective_date,reference,created_at '+
   'FROM payable_payments WHERE payable_id=$1 AND actor_id=$2 ORDER BY created_at DESC,id DESC',
   [payable.id,actorId]):[];
  // Every GL link is inspected, including cross-owner and duplicate rows.
  // A random LIMIT 1 is never proof of accounting reconciliation.
  const accrualRows=payable?await read(
   'SELECT al.id,al.journal_id AS "journalId",al.amount,j.status,j.effective_date,'+
   '(al.actor_id=$2 AND al.amount=$3 AND j.actor_id=$2 '+
    "AND j.status='posted' AND j.reversal_of IS NULL "+
    'AND j.effective_date=al.effective_date '+
    'AND NOT EXISTS(SELECT 1 FROM journal_entries undo WHERE undo.reversal_of=j.id) '+
    'AND j.expected_count=2 '+
    'AND (SELECT COUNT(*) FROM journal_lines jl WHERE jl.entry_id=j.id)=2 '+
    'AND (SELECT COALESCE(SUM(jl.debit),0) FROM journal_lines jl WHERE jl.entry_id=j.id)=$3 '+
    'AND (SELECT COALESCE(SUM(jl.credit),0) FROM journal_lines jl WHERE jl.entry_id=j.id)=$3) AS verified '+
   'FROM accounting_payable_links al LEFT JOIN journal_entries j ON j.id=al.journal_id '+
   'WHERE al.payable_id=$1 ORDER BY al.id',[payable.id,actorId,payable.amount]):[];
  const accrual=accrualRows.length===1?accrualRows[0]:undefined;
  const accrualVerified=accrualRows.length===1&&accrual?.verified===true;
  const paymentPostings=payable?await read(
   'SELECT p.id AS payment_id,l.journal_id,j.status,'+
   '(l.id IS NOT NULL AND l.actor_id=$2 AND l.kind=p.kind AND l.amount=p.amount '+
    'AND l.effective_date=p.effective_date AND j.actor_id=$2 '+
    "AND j.status='posted' AND j.effective_date=p.effective_date "+
    'AND j.expected_count=2 '+
    'AND (SELECT COUNT(*) FROM journal_lines jl WHERE jl.entry_id=j.id)=2 '+
    'AND (SELECT COALESCE(SUM(jl.debit),0) FROM journal_lines jl WHERE jl.entry_id=j.id)=p.amount '+
    'AND (SELECT COALESCE(SUM(jl.credit),0) FROM journal_lines jl WHERE jl.entry_id=j.id)=p.amount) AS verified '+
   'FROM payable_payments p LEFT JOIN accounting_payable_payment_links l ON l.payment_id=p.id '+
   'LEFT JOIN journal_entries j ON j.id=l.journal_id '+
   'WHERE p.payable_id=$1 AND p.actor_id=$2 ORDER BY p.created_at,p.id,l.id',[payable.id,actorId]):[];
  const paymentJournalRows=paymentPostings.filter(x=>x.journal_id!=null);
  const postCounts=new Map<string,Row[]>();
  for(const p of paymentPostings){
   const id=txt(p.payment_id);
   postCounts.set(id,[...(postCounts.get(id)??[]),p]);
  }
  const validPaymentPosting=(id:string)=>{
   const found=postCounts.get(id);
   return found?.length===1&&found[0]?.verified===true;
  };
  const bankMatches=payable?await read(
   "SELECT e.id,e.payment_id AS payment_id,e.created_at,bs.source_reference AS reference "+
   'FROM bank_reconciliation_events e '+
   'JOIN payable_payments pay ON pay.id=e.payment_id AND pay.actor_id=e.actor_id '+
   'JOIN bank_statement_lines line ON line.id=e.line_id '+
   'JOIN bank_statements bs ON bs.id=line.statement_id AND bs.actor_id=e.actor_id '+
   "WHERE pay.payable_id=$1 AND e.actor_id=$2 AND e.kind='match' AND line.amount=-pay.amount "+
   'AND NOT EXISTS(SELECT 1 FROM bank_reconciliation_events undo WHERE undo.reverses_id=e.id) '+
   "AND pay.kind='payment' AND NOT EXISTS(SELECT 1 FROM payable_payments rev "+
    "WHERE rev.actor_id=pay.actor_id AND rev.reverses_id=pay.id AND rev.kind='reversal') "+
   'ORDER BY e.created_at DESC,e.id DESC LIMIT 51',[payable.id,actorId]):[];
  // The 51-row timeline is a display limit, NEVER a limit on financial truth.
  // Count distinct matched active payments across the entire payable, including
  // older matches omitted from the timeline. Exclude reversed source payments.
  const bankCoverage=payable?(await read(
   'SELECT COUNT(DISTINCT e.payment_id)::int AS matched,COUNT(*)::int AS active_links FROM bank_reconciliation_events e '+
   'JOIN payable_payments pay ON pay.id=e.payment_id AND pay.actor_id=e.actor_id '+
   'JOIN bank_statement_lines line ON line.id=e.line_id '+
   'JOIN bank_statements bs ON bs.id=line.statement_id AND bs.actor_id=e.actor_id '+
   "WHERE pay.payable_id=$1 AND e.actor_id=$2 AND e.kind='match' AND line.amount=-pay.amount AND pay.kind='payment' "+
   'AND NOT EXISTS(SELECT 1 FROM bank_reconciliation_events undo WHERE undo.reverses_id=e.id) '+
   "AND NOT EXISTS(SELECT 1 FROM payable_payments rev WHERE rev.actor_id=pay.actor_id "+
    "AND rev.reverses_id=pay.id AND rev.kind='reversal')",
   [payable.id,actorId]))[0]:undefined;
  const costs=payable?await read(
   "SELECT a.id,a.service_order_id AS order_id,o.title AS reference,a.kind,a.amount::text AS amount,"+
   'a.created_at FROM enterprise_project_cost_allocations a '+
   'JOIN service_orders o ON o.id=a.service_order_id AND o.owner_id=a.actor_id '+
   'WHERE a.payable_id=$1 AND a.actor_id=$2 ORDER BY a.created_at DESC,a.id DESC LIMIT 51',
   [payable.id,actorId]):[];
  const costTotals=payable?await read(
   "SELECT COALESCE(SUM(CASE WHEN kind='allocate' THEN amount::bigint ELSE -amount::bigint END),0)::text AS total "+
   'FROM enterprise_project_cost_allocations WHERE payable_id=$1 AND actor_id=$2',[payable.id,actorId]):[];
  await db.query('COMMIT');
  const totals=buildProcureToPayTotals({
   orderAmount:order.total,invoiceAmount:invoice?.amount??0,payableAmount:payable?.amount??0,
   payments,allocated:costTotals[0]?.total??0
  });
  const lineCount=lines.length;
  const unreceivedCount=lines.filter(l=>BigInt(txt(l.accepted))<BigInt(txt(l.quantity))||BigInt(txt(l.rejected))>0n).length;
  const inventoryMismatchCount=lines.filter(l=>BigInt(txt(l.accepted))!==BigInt(txt(l.stock_delta))).length;

  const reversedPaymentIds=new Set(payments.filter(p=>p.kind==='reversal').map(p=>txt(p.reverses_id)));
  const activePayments=payments.filter(p=>p.kind==='payment'&&!reversedPaymentIds.has(txt(p.id)));
  const matchedActivePayments=Number(bankCoverage?.matched??0);
  const duplicateActiveBankLinks=Math.max(0,Number(bankCoverage?.active_links??0)-matchedActivePayments);
  // A duplicated active match for one payment cannot certify a healthy bank.
  const unmatchedActivePayments=Math.max(0,activePayments.length-matchedActivePayments)+duplicateActiveBankLinks;
  const warnings=classifyProcureToPay({
   lineCount,unreceivedCount,inventoryMismatchCount,orderStatus:order.status,
   hasInvoice:!!invoice,hasPayable:!!payable,
   invoiceAmount:invoice?.amount==null?'0':txt(invoice.amount),orderAmount:txt(order.total),
   payableAmount:payable?.amount==null?'0':txt(payable.amount),
   accrualVerified:accrualVerified,
   paymentCount:payments.length,
   unpostedPaymentCount:payments.filter(p=>!validPaymentPosting(txt(p.id))).length,
   unmatchedPaymentCount:unmatchedActivePayments,
   outstandingScaled:totals.outstandingScaled
  });
  const status=(present:boolean,verified=true):'linked'|'pending'|'exception'=>present?(verified?'linked':'exception'):'pending';
  return {order:{id:txt(order.id),reference:txt(order.reference),supplier:txt(order.supplier),
   status:txt(order.status),expectedOn:txt(order.expected_on),createdAt:txt(order.created_at)},
   stages:[
    stage('purchase','Pedido aprovado',status(true,['approved','received'].includes(txt(order.status))),[order],'Compras'),
    stage('receipt','Recebimento e estoque',status(receipts.length>0,lineCount>0&&unreceivedCount===0&&inventoryMismatchCount===0),receipts,'Estoque e compras'),
    stage('supplierDocument','Conciliação três vias',status(invoices.length>0,!multiDocument&&!!payable&&lineCount>0&&
      ['approved','received'].includes(txt(order.status))&&unreceivedCount===0&&inventoryMismatchCount===0&&
      txt(invoice?.amount)===txt(payable?.amount)&&txt(invoice?.amount)===txt(order.total)),
      invoices.map(x=>({...x,reference:x.document_number})),'Compras'),
    stage('payable','Obrigação financeira',status(!!payable,txt(invoice?.amount)===txt(payable?.amount)),payable?[{...payable,reference:payable.source_reference}]:[],'Contas a pagar'),
    stage('payments','Pagamentos e estornos',status(payments.length>0),payments.map(v=>({...v,amount:v.amountScaled})),'Contas a pagar'),
    stage('accrual','Reconhecimento contábil',status(accrualRows.length>0,accrualVerified),accrualRows.map(x=>({...x,id:x.journalId??x.id,reference:'Diário de reconhecimento'})),'Contabilidade'),
    stage('paymentJournals','Diários de pagamentos',status(paymentJournalRows.length>0,
      payments.every(v=>validPaymentPosting(txt(v.id)))),paymentJournalRows.map(p=>({...p,id:p.journal_id,reference:'Diário de baixa'})),'Contabilidade'),
    stage('bank','Conciliações bancárias',status(bankMatches.length>0,unmatchedActivePayments===0&&activePayments.length>0),bankMatches,'Caixa e conciliação'),
    stage('projectCost','Custo atribuído a OS',status(costs.length>0),costs,'Controladoria')
   ],financials:totals,
   checks:{lineCount,unreceivedCount,inventoryMismatchCount,
    documentCount:invoices.length,multiDocument,
    paymentCount:payments.length,accrualVerified:accrualVerified,
    bankMatches:matchedActivePayments,unmatchedActivePayments,duplicateActiveBankLinks,
    accrualLinkCount:accrualRows.length,attributionRows:costs.length},
   payableId:payable?txt(payable.id):null,
   documentNumber:invoice?txt(invoice.document_number):null,
   alerts:[
    ...warnings,
    ...(multiDocument?[{code:'MULTI_DOCUMENT_DOSSIER_PARTIAL',severity:'warning',
      message:'Este pedido possui múltiplos documentos de fornecedor. O dossiê de um único AP não comprova a jornada inteira; confira a carteira P2P agregada.'}]:[]),
    ...(duplicateActiveBankLinks>0?[{code:'DUPLICATE_ACTIVE_BANK_MATCH',severity:'warning',
      message:'Pagamento de fornecedor com mais de uma conciliação bancária ativa.'}]:[])
   ],
   provenance:{source:'postgres_owner_scoped_repeatable_read',readOnly:true,actorScoped:true,fullFinancialCoverage:!multiDocument,
    constraints:['Documentos vinculados não equivalem a operação aprovada ou encerrada.',
      'Conciliação bancária requer evento match ainda não estornado; caixa disponível não é inferido.',
      'Custo atribuído não prova escrituração, margem total, folha ou transmissão fiscal.']},
   generatedAt:new Date().toISOString()
  };
 }catch(error){try{await db.query('ROLLBACK')}catch{/* preserve original error */}throw error;
 }finally{db.release()}
}
