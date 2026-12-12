import { ApiError } from '../api/http';
import { getPeriodCloseReadiness, RECEIVABLE_SETTLEMENT_VALID_SQL } from './finance';
import { PAYABLE_ACCRUAL_VALID_SQL, PAYABLE_PAYMENT_VALID_SQL } from './payable-close-readiness';

// Canonical source IDs and persisted accounting links, never journal text.
// This is an evidence-only view, not a backfill or authorization to post.
type Query=(sql:string,params?:unknown[])=>Promise<{rows:Array<Record<string,unknown>>;rowCount:number|null}>;
const sources=`
WITH exceptions AS (
 SELECT 'invoice'::text AS "sourceType",i.id AS "sourceId",LEFT(i.created_at,10) AS "competenceDate",
 i.created_at AS "recordedAt",i.amount::text AS "amountScaled",('invoice:'||i.id)::text AS "sourceReference",
 o.id AS "orderId",o.contract_id AS "contractId",i.measurement_id AS "measurementId",
 i.id AS "invoiceId",NULL::text AS "receivableId",NULL::text AS "payableId",
 NULL::text AS "paymentId",NULL::text AS "eventKind",
 (SELECT fd.id FROM fiscal_documents fd WHERE fd.actor_id=o.owner_id AND fd.billing_id=i.id
  AND fd.status='registered' ORDER BY fd.id LIMIT 1) AS "fiscalDocumentId",
 NULL::text AS "procurementInvoiceId",l.journal_id AS "journalId",
 'invoice_billing'::text AS "postingRule",
 CASE WHEN l.id IS NULL THEN 'missing_source_journal' ELSE 'invalid_source_journal' END AS "exception"
 FROM invoices i JOIN service_orders o ON o.id=i.order_id
 LEFT JOIN accounting_invoice_links l ON l.invoice_id=i.id AND l.actor_id=o.owner_id
 LEFT JOIN journal_entries j ON j.id=l.journal_id AND j.actor_id=o.owner_id
 LEFT JOIN journal_entries rev ON rev.reversal_of=j.id
 WHERE o.owner_id=$1 AND LEFT(i.created_at,10)>=$2 AND LEFT(i.created_at,10)<=$3
 AND NOT COALESCE((l.id IS NOT NULL AND l.amount=i.amount
 AND j.status='posted' AND j.reversal_of IS NULL AND rev.id IS NULL
 AND j.effective_date>=$2 AND j.effective_date<=$3
 AND (SELECT COALESCE(SUM(x.debit),0) FROM journal_lines x WHERE x.entry_id=j.id)=i.amount
 AND (SELECT COALESCE(SUM(x.credit),0) FROM journal_lines x WHERE x.entry_id=j.id)=i.amount),FALSE)
 UNION ALL
 SELECT 'receivable_settlement',s.id,s.effective_date,s.created_at,s.amount::text,s.reference,
 o.id,o.contract_id,i.measurement_id,i.id,r.id,NULL::text,NULL::text,s.kind,
 (SELECT fd.id FROM fiscal_documents fd WHERE fd.actor_id=o.owner_id AND fd.receivable_id=r.id
  AND fd.status='registered' ORDER BY fd.id LIMIT 1),
 NULL::text,l.journal_id,'receivable_receipt',
 CASE WHEN l.id IS NULL THEN 'missing_source_journal' ELSE 'invalid_source_journal' END
 FROM receivable_settlements s JOIN receivables r ON r.id=s.receivable_id
 JOIN invoices i ON i.id=r.invoice_id JOIN service_orders o ON o.id=i.order_id
 LEFT JOIN accounting_settlement_links l ON l.settlement_id=s.id AND l.actor_id=o.owner_id
 LEFT JOIN journal_entries j ON j.id=l.journal_id AND j.actor_id=o.owner_id
 WHERE o.owner_id=$1 AND s.effective_date>=$2 AND s.effective_date<=$3
 AND NOT COALESCE((__CASH_VALID__),FALSE)
 UNION ALL
 SELECT 'payable',p.id,LEFT(p.created_at,10),p.created_at,p.amount::text,p.source_reference,
 NULL::text,NULL::text,NULL::text,NULL::text,NULL::text,p.id,NULL::text,NULL::text,NULL::text,
 (SELECT pi.id FROM procurement_supplier_invoices pi WHERE pi.payable_id=p.id
  AND pi.owner_id=p.actor_id ORDER BY pi.id LIMIT 1),
 l.journal_id,'payable_accrual',
 CASE WHEN l.id IS NULL THEN 'missing_source_journal' ELSE 'invalid_source_journal' END
 FROM payables p LEFT JOIN accounting_payable_links l ON l.payable_id=p.id AND l.actor_id=p.actor_id
 LEFT JOIN journal_entries j ON j.id=l.journal_id AND j.actor_id=p.actor_id
 WHERE p.actor_id=$1 AND LEFT(p.created_at,10)>=$2 AND LEFT(p.created_at,10)<=$3
 AND NOT COALESCE((__AP_VALID__),FALSE)
 UNION ALL
 SELECT 'payable_payment',e.id,e.effective_date,e.created_at,e.amount::text,e.reference,
 NULL::text,NULL::text,NULL::text,NULL::text,NULL::text,p.id,e.id,e.kind,NULL::text,
 (SELECT pi.id FROM procurement_supplier_invoices pi WHERE pi.payable_id=p.id
  AND pi.owner_id=p.actor_id ORDER BY pi.id LIMIT 1),
 l.journal_id,'payable_payment',
 CASE WHEN l.id IS NULL THEN 'missing_source_journal' ELSE 'invalid_source_journal' END
 FROM payable_payments e JOIN payables p ON p.id=e.payable_id
 LEFT JOIN accounting_payable_payment_links l ON l.payment_id=e.id AND l.actor_id=p.actor_id
 LEFT JOIN journal_entries j ON j.id=l.journal_id AND j.actor_id=p.actor_id
 WHERE p.actor_id=$1 AND e.effective_date>=$2 AND e.effective_date<=$3
 AND NOT COALESCE((__AP_PAYMENT_VALID__),FALSE)
)
`.replace('__CASH_VALID__',RECEIVABLE_SETTLEMENT_VALID_SQL)
 .replace('__AP_VALID__',PAYABLE_ACCRUAL_VALID_SQL)
 .replace('__AP_PAYMENT_VALID__',PAYABLE_PAYMENT_VALID_SQL);

export type SourceType='all'|'invoice'|'receivable_settlement'|'payable'|'payable_payment';
export async function getFinanceSourceExceptions(query:Query,actorId:string,start:string,end:string,page:number,sourceType:SourceType){
 // Caller MUST use one read-only REPEATABLE READ snapshot for all three reads.
 const groups=await query(sources+' SELECT "sourceType","exception",COUNT(*)::int AS count,'+
  ' COALESCE(SUM("amountScaled"::numeric),0)::text AS "amountScaled" FROM exceptions '+
  ' GROUP BY "sourceType","exception" ORDER BY "sourceType","exception"',[actorId,start,end]);
 const items=await query(sources+' SELECT "sourceType","sourceId","competenceDate","recordedAt",'+
  ' "amountScaled","sourceReference","orderId","contractId","measurementId","invoiceId",'+
  ' "receivableId","payableId","paymentId","eventKind","fiscalDocumentId",'+
  ' "procurementInvoiceId","journalId","postingRule","exception" FROM exceptions '+
  ' WHERE ($4=\'all\' OR "sourceType"=$4) '+
  ' ORDER BY "competenceDate","sourceType","sourceId" LIMIT $5 OFFSET $6',
  [actorId,start,end,sourceType,25,(page-1)*25]);
 const readiness=await getPeriodCloseReadiness(query,actorId,start,end);
 const counts=new Map<string,number>();
 for(const g of groups.rows){const name=String(g.sourceType);counts.set(name,(counts.get(name)??0)+Number(g.count));}
 const expected=new Map<string,number>([
  ['invoice',readiness.blockingInvoices],
  ['receivable_settlement',readiness.unpostedCashEvents+readiness.invalidCashLinks],
  ['payable',readiness.unpostedPayables+readiness.invalidPayableLinks],
  ['payable_payment',readiness.unpostedPayablePayments+readiness.invalidPayablePaymentLinks],
 ]);
 for(const [source,count] of expected){
  if((counts.get(source)??0)!==count)throw new ApiError(503,'FINANCE_AUDIT_CLOSE_GATE_MISMATCH',
    'Inventário e bloqueio contábil divergem: nenhuma competência foi certificada.');
 }
 const allCount=[...counts.values()].reduce((sum,value)=>sum+value,0);
 const selected=sourceType==='all'?allCount:(counts.get(sourceType)??0);
 return{
  items:items.rows.map(item=>({
   ...item,
   documentaryEvidenceStatus:item.fiscalDocumentId||item.procurementInvoiceId
    ?'linked_but_requires_validation':'source_origin_requires_document_review',
   requiredAction:item.exception==='missing_source_journal'
    ?'verify_legal_source_before_any_adjustment':'investigate_inconsistent_canonical_link',
   canAutoRegularize:false,
  })),
  summary:{
   periodStart:start,periodEnd:end,totalExceptions:allCount,ready:allCount===0,
   groups:groups.rows.map(g=>({sourceType:String(g.sourceType),exception:String(g.exception),
    count:Number(g.count),amountScaled:String(g.amountScaled)})),
   policy:'read_only_no_automatic_legacy_journal_posting',
  },
  pageInfo:{page,pageSize:25,total:selected,hasMore:page*25<selected},
 };
}
