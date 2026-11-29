import {ApiError} from '../api/http';

export type FinanceQuery=(sql:string,params?:unknown[])=>Promise<{rows:Array<Record<string,unknown>>}>;

/**
 * Canonical cash-to-bank reconciliation for one fiscal interval.
 *
 * Uses active match events, not free-text bank references. Receipts and
 * payments already reversed are not payable/collectible evidence. Neither
 * internal bank import nor a match proves external bank connectivity.
 */
export async function getFinanceBankCloseProof(q:FinanceQuery,actorId:string,start:string,end:string){
 const receipts=await q(
  "SELECT count(*) FILTER(WHERE NOT EXISTS(SELECT 1 FROM bank_reconciliation_events b "+
  "JOIN bank_statement_lines line ON line.id=b.line_id "+
  "JOIN bank_statements statement ON statement.id=line.statement_id AND statement.actor_id=s.actor_id "+
  "WHERE b.actor_id=s.actor_id AND b.receipt_id=s.id AND b.kind='match' "+
  "AND line.amount=s.amount AND NOT EXISTS(SELECT 1 FROM bank_reconciliation_events rev WHERE rev.reverses_id=b.id)))::int AS unmatched,"+
  "COALESCE(sum(s.amount) FILTER(WHERE NOT EXISTS(SELECT 1 FROM bank_reconciliation_events b "+
  "JOIN bank_statement_lines line ON line.id=b.line_id "+
  "JOIN bank_statements statement ON statement.id=line.statement_id AND statement.actor_id=s.actor_id "+
  "WHERE b.actor_id=s.actor_id AND b.receipt_id=s.id AND b.kind='match' AND line.amount=s.amount "+
  "AND NOT EXISTS(SELECT 1 FROM bank_reconciliation_events rev WHERE rev.reverses_id=b.id))),0)::text AS amount "+
  "FROM receivable_settlements s WHERE s.actor_id=$1 AND s.kind='receipt' "+
  "AND s.effective_date BETWEEN $2 AND $3 "+
  "AND NOT EXISTS(SELECT 1 FROM receivable_settlements undo WHERE undo.reverses_id=s.id)",
  [actorId,start,end],
 );
 const payments=await q(
  "SELECT count(*) FILTER(WHERE NOT EXISTS(SELECT 1 FROM bank_reconciliation_events b "+
  "JOIN bank_statement_lines line ON line.id=b.line_id "+
  "JOIN bank_statements statement ON statement.id=line.statement_id AND statement.actor_id=p.actor_id "+
  "WHERE b.actor_id=p.actor_id AND b.payment_id=p.id AND b.kind='match' "+
  "AND line.amount=-p.amount AND NOT EXISTS(SELECT 1 FROM bank_reconciliation_events rev WHERE rev.reverses_id=b.id)))::int AS unmatched,"+
  "COALESCE(sum(p.amount) FILTER(WHERE NOT EXISTS(SELECT 1 FROM bank_reconciliation_events b "+
  "JOIN bank_statement_lines line ON line.id=b.line_id "+
  "JOIN bank_statements statement ON statement.id=line.statement_id AND statement.actor_id=p.actor_id "+
  "WHERE b.actor_id=p.actor_id AND b.payment_id=p.id AND b.kind='match' AND line.amount=-p.amount "+
  "AND NOT EXISTS(SELECT 1 FROM bank_reconciliation_events rev WHERE rev.reverses_id=b.id))),0)::text AS amount "+
  "FROM payable_payments p WHERE p.actor_id=$1 AND p.kind='payment' "+
  "AND p.effective_date BETWEEN $2 AND $3 "+
  "AND NOT EXISTS(SELECT 1 FROM payable_payments undo WHERE undo.reverses_id=p.id)",
  [actorId,start,end],
 );
 const invalid=await q(
  "SELECT count(*)::int AS count FROM bank_reconciliation_events b "+
  "JOIN bank_statement_lines line ON line.id=b.line_id "+
  "JOIN bank_statements statement ON statement.id=line.statement_id "+
  "LEFT JOIN receivable_settlements s ON s.id=b.receipt_id "+
  "LEFT JOIN payable_payments p ON p.id=b.payment_id "+
  "WHERE b.actor_id=$1 AND b.kind='match' AND statement.actor_id=$1 "+
  "AND line.booked_date BETWEEN $2 AND $3 "+
  "AND NOT EXISTS(SELECT 1 FROM bank_reconciliation_events undo WHERE undo.reverses_id=b.id) "+
  "AND ((b.receipt_id IS NOT NULL AND (s.id IS NULL OR s.actor_id<>$1 OR s.kind<>'receipt' "+
  "OR line.amount<>s.amount OR EXISTS(SELECT 1 FROM receivable_settlements reversal WHERE reversal.reverses_id=s.id))) "+
  "OR (b.payment_id IS NOT NULL AND (p.id IS NULL OR p.actor_id<>$1 OR p.kind<>'payment' "+
  "OR line.amount<>-p.amount OR EXISTS(SELECT 1 FROM payable_payments reversal WHERE reversal.reverses_id=p.id))))",
  [actorId,start,end],
 );
 const row=receipts.rows[0],paid=payments.rows[0],bad=invalid.rows[0];
 return {
  unmatchedReceipts:Number(row?.unmatched??0),
  unmatchedReceiptsAmountScaled:String(row?.amount??'0'),
  unmatchedPayments:Number(paid?.unmatched??0),
  unmatchedPaymentsAmountScaled:String(paid?.amount??'0'),
  invalidActiveBankMatches:Number(bad?.count??0),
  bankEvidenceMode:'persisted_internal_statements_and_reconciliation_events' as const,
  externalBankVerified:false,
 };
}
export type FinanceBankCloseProof=Awaited<ReturnType<typeof getFinanceBankCloseProof>>;

export function assertBankCloseProof(proof:FinanceBankCloseProof){
 if(proof.invalidActiveBankMatches>0)throw new ApiError(409,'FINANCE_BANK_INTEGRITY',
  'Fechamento bloqueado: existe conciliação ativa com valor, titularidade ou estorno incompatíveis.');
 if(proof.unmatchedReceipts>0||proof.unmatchedPayments>0)
  throw new ApiError(409,'FINANCE_BANK_RECONCILIATION_REQUIRED',
   'Fechamento bloqueado: recebimentos ou pagamentos ativos deste período não possuem conciliação bancária interna válida.');
}
