import {getPeriodCloseReadiness} from './finance';

/**
 * Read-only, owner-scoped accounting-integrity inventory. This does NOT post,
 * repair or silently reinterpret historical journals. The caller provides a
 * single PostgreSQL REPEATABLE READ READ ONLY transaction for every query.
 */
type Query=(sql:string,params?:unknown[])=>Promise<{rows:Array<Record<string,unknown>>;rowCount:number|null}>;
const asCount=(v:unknown)=>{const n=Number(v??0);if(!Number.isSafeInteger(n)||n<0)throw Error('ACCOUNTING_INTEGRITY_INVALID_COUNT');return n;};
export async function getHistoricalLedgerIntegrity(query:Query,actorId:string,start:string,end:string){
 const totals=await query(`
 WITH scope AS (
  SELECT j.id,j.status,j.source_reference,j.reversal_of,j.expected_count,
    (j.reversal_of IS NOT NULL AND (parent.id IS NULL OR parent.status<>'posted')) AS bad_reversal
  FROM journal_entries j
  LEFT JOIN journal_entries parent ON parent.id=j.reversal_of AND parent.actor_id=j.actor_id
  WHERE j.actor_id=$1 AND j.effective_date>=$2 AND j.effective_date<=$3
 ), journal_rows AS (
  SELECT s.id,s.status,s.expected_count,s.bad_reversal,
    count(l.id)::int AS lines,
    COALESCE(sum(l.debit),0)::numeric AS debit,
    COALESCE(sum(l.credit),0)::numeric AS credit,
    count(l.id) FILTER (WHERE a.id IS NULL OR a.actor_id<>$1)::int AS wrong_accounts,
    count(l.id) FILTER (WHERE l.cost_center_id IS NOT NULL
       AND (c.id IS NULL OR c.owner_id<>$1))::int AS wrong_centers,
    count(l.id) FILTER (WHERE (l.debit=0 AND l.credit=0)
       OR (l.debit<>0 AND l.credit<>0) OR l.debit<0 OR l.credit<0)::int AS invalid_lines
  FROM scope s
  LEFT JOIN journal_lines l ON l.entry_id=s.id
  LEFT JOIN chart_accounts a ON a.id=l.account_id
  LEFT JOIN accounting_cost_centers c ON c.id=l.cost_center_id
  GROUP BY s.id,s.status,s.expected_count,s.bad_reversal
 )
 SELECT count(*)::text AS "journalCount",
  count(*) FILTER (WHERE status='posted')::text AS "postedJournals",
  count(*) FILTER (WHERE status='posted' AND debit<>credit)::text AS "unbalancedJournals",
  count(*) FILTER (WHERE status='posted' AND (lines<2 OR lines<>expected_count))::text AS "invalidLineCounts",
  COALESCE(sum(wrong_accounts),0)::text AS "wrongOwnerAccounts",
  COALESCE(sum(wrong_centers),0)::text AS "wrongOwnerCostCenters",
  COALESCE(sum(invalid_lines),0)::text AS "invalidDebitCreditLines",
  count(*) FILTER (WHERE bad_reversal)::text AS "invalidReversalOrigins",
  COALESCE(sum(debit),0)::text AS "totalDebitScaled",
  COALESCE(sum(credit),0)::text AS "totalCreditScaled"
 FROM journal_rows`,[actorId,start,end]);
 const duplicates=await query(`
 SELECT count(*)::text AS "duplicateCanonicalReferences",
   COALESCE(sum(n-1),0)::text AS "excessJournalRows"
 FROM (
  SELECT j.source_reference,count(*) AS n
  FROM journal_entries j
  WHERE j.actor_id=$1 AND j.effective_date>=$2 AND j.effective_date<=$3
   AND j.source_reference ~ '^(invoice|settlement|settlement-reversal|payable|payable-payment|payable-payment-reversal):[0-9a-fA-F-]{36}$'
  GROUP BY j.source_reference HAVING count(*)>1
 ) repeated`,[actorId,start,end]);
 const populations=await query(`
 SELECT
 (SELECT count(*) FROM invoices i JOIN service_orders o ON o.id=i.order_id
  WHERE o.owner_id=$1 AND left(i.created_at,10)>=$2 AND left(i.created_at,10)<=$3)::text AS "invoices",
 (SELECT count(*) FROM receivable_settlements s JOIN receivables r ON r.id=s.receivable_id
  JOIN invoices i ON i.id=r.invoice_id JOIN service_orders o ON o.id=i.order_id
  WHERE o.owner_id=$1 AND s.effective_date>=$2 AND s.effective_date<=$3)::text AS "settlements",
 (SELECT count(*) FROM payables p WHERE p.actor_id=$1
  AND left(p.created_at,10)>=$2 AND left(p.created_at,10)<=$3)::text AS "payables",
 (SELECT count(*) FROM payable_payments e JOIN payables p ON p.id=e.payable_id
  WHERE p.actor_id=$1 AND e.effective_date>=$2 AND e.effective_date<=$3)::text AS "payablePayments"`,[actorId,start,end]);
 const readiness=await getPeriodCloseReadiness(query,actorId,start,end);
 const j=totals.rows[0]??{},d=duplicates.rows[0]??{},p=populations.rows[0]??{};
 const journalCounts={
  total:asCount(j.journalCount),posted:asCount(j.postedJournals),
  unbalanced:asCount(j.unbalancedJournals),
  invalidLineCounts:asCount(j.invalidLineCounts),
  wrongOwnerAccounts:asCount(j.wrongOwnerAccounts),
  wrongOwnerCostCenters:asCount(j.wrongOwnerCostCenters),
  invalidDebitCreditLines:asCount(j.invalidDebitCreditLines),
  invalidReversalOrigins:asCount(j.invalidReversalOrigins),
  duplicateCanonicalReferences:asCount(d.duplicateCanonicalReferences),
  excessJournalRows:asCount(d.excessJournalRows),
 };
 const sourcePopulation={
  invoices:asCount(p.invoices),settlements:asCount(p.settlements),
  payables:asCount(p.payables),payablePayments:asCount(p.payablePayments),
 };
 const unpostedOrInvalidSources=readiness.blockingInvoices+readiness.invalidCashLinks+
  readiness.unpostedCashEvents+readiness.invalidPayableLinks+readiness.unpostedPayables+
  readiness.invalidPayablePaymentLinks+readiness.unpostedPayablePayments;
 const countedSources=Object.values(sourcePopulation).reduce((a,b)=>a+b,0);
 if(unpostedOrInvalidSources>countedSources)throw Error('ACCOUNTING_INTEGRITY_SOURCE_COUNT_MISMATCH');
 const journalAnomalies=journalCounts.unbalanced+journalCounts.invalidLineCounts+
  journalCounts.wrongOwnerAccounts+journalCounts.wrongOwnerCostCenters+
  journalCounts.invalidDebitCreditLines+journalCounts.invalidReversalOrigins+
  journalCounts.excessJournalRows;
 return {
  scope:{periodStart:start,periodEnd:end,ownerScoped:true,readOnly:true,
   isolation:'REPEATABLE READ READ ONLY'},
  population:{...sourcePopulation,totalFinancialSourceFacts:countedSources,
   journalEntries:journalCounts.total},
  journals:journalCounts,
  sums:{debitScaled:String(j.totalDebitScaled??'0'),creditScaled:String(j.totalCreditScaled??'0')},
  missingOrInvalidSourceJournals:unpostedOrInvalidSources,
  journalAnomalies,
  ready:journalAnomalies===0&&unpostedOrInvalidSources===0,
  policy:'OBSERVATION_ONLY_NO_HISTORICAL_MUTATIONS',
  limitations:'Owner-scoped accounting journals and four canonical financial sources; not a global scan of unowned records, bank transmission or native NextCRM ledgers.',
 };
}
