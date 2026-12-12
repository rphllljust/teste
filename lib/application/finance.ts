import { database } from '../../db/raw';
import { ApiError, validDate, type RequestContext } from '../api/http';
import { postReceiptIfConfigured,reverseReceiptPostingIfAny,savedReceiptPosting } from './receivable-posting';
import { postPayablePaymentIfConfigured,reversePayablePaymentPostingIfAny,savedPayablePaymentPosting } from './payable-posting';
import { getPayableCloseReadiness } from './payable-close-readiness';

type Query = (sql: string, params?: unknown[]) => Promise<{ rows: Array<Record<string, unknown>>; rowCount: number | null }>;
const MAX_INT4 = 2147483647;
const audit = (query: Query, context: RequestContext, entityType: string, entityId: string, action: string, requestHash: string, metadata: Record<string, unknown>) => query(`INSERT INTO finance_audit_events (id,entity_type,entity_id,action,actor_id,request_hash,correlation_id,metadata,occurred_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`, [crypto.randomUUID(), entityType, entityId, action, context.actorId, requestHash, context.correlationId, JSON.stringify(metadata), new Date().toISOString()]);
// All finance mutations and period closes share the same actor-scoped transaction lock.
// This serializes the close with in-flight postings and prevents a stale open-period check.
export async function lockFinancePeriodScope(query: Query, actorId: string) {
  await query('SELECT pg_advisory_xact_lock(hashtextextended($1::text, 0))', ['cisne-finance-period:' + actorId]);
}
export async function assertFinancePeriodOpen(query: Query, actorId: string, effectiveDate: string) {
  await lockFinancePeriodScope(query, actorId);
  const closed = await query("SELECT 1 FROM finance_period_closes WHERE actor_id=$1 AND status='closed' AND period_start<=$2 AND period_end>=$2 LIMIT 1", [actorId, effectiveDate]);
  if (closed.rows.length) throw new ApiError(409, 'FINANCE_PERIOD_CLOSED', 'O período financeiro está fechado para novos lançamentos.');
}

/**
 * A financially closed month cannot contain invoices without an unrevoked,
 * period-matched, balanced journal. This operates solely on the authenticated
 * owner's invoices and does not interpret free-text source references as keys.
 * In a close transaction, the caller MUST hold lockFinancePeriodScope first.
 */
export const RECEIVABLE_SETTLEMENT_VALID_SQL =
    "l.actor_id=o.owner_id AND s.actor_id=o.owner_id AND l.kind=s.kind AND l.amount=s.amount AND l.effective_date=s.effective_date "+
    "AND j.status='posted' AND j.effective_date=s.effective_date "+
    'AND (SELECT COALESCE(SUM(debit),0) FROM journal_lines WHERE entry_id=j.id)=s.amount '+
    'AND (SELECT COALESCE(SUM(credit),0) FROM journal_lines WHERE entry_id=j.id)=s.amount '+
    "AND ((s.kind='receipt' AND j.reversal_of IS NULL) OR "+
    "(s.kind='reversal' AND COALESCE(j.reversal_of=(SELECT orig.journal_id "+
    "FROM accounting_settlement_links orig WHERE orig.settlement_id=s.reverses_id "+
    "AND orig.actor_id=o.owner_id),FALSE)))";

export async function getPeriodCloseReadiness(query: Query, actorId: string, periodStart: string, periodEnd: string) {
  const result = await query(
    'SELECT COUNT(*)::int AS "blockingInvoices", '+
    'COALESCE(SUM(i.amount),0)::text AS "blockingAmountScaled" '+
    'FROM invoices i JOIN service_orders o ON o.id=i.order_id '+
    'LEFT JOIN accounting_invoice_links l ON l.invoice_id=i.id AND l.actor_id=o.owner_id '+
    'LEFT JOIN journal_entries j ON j.id=l.journal_id AND j.actor_id=o.owner_id '+
    'LEFT JOIN journal_entries rev ON rev.reversal_of=j.id '+
    'WHERE o.owner_id=$1 AND LEFT(i.created_at,10)>=$2 AND LEFT(i.created_at,10)<=$3 '+
    'AND NOT COALESCE((l.id IS NOT NULL AND l.amount=i.amount '+
    "AND j.status='posted' AND j.reversal_of IS NULL AND rev.id IS NULL "+
    'AND j.effective_date>=$2 AND j.effective_date<=$3 '+
    'AND (SELECT COALESCE(SUM(jl.debit),0) FROM journal_lines jl WHERE jl.entry_id=j.id)=i.amount '+
    'AND (SELECT COALESCE(SUM(jl.credit),0) FROM journal_lines jl WHERE jl.entry_id=j.id)=i.amount),FALSE)',
    [actorId,periodStart,periodEnd],
  );
  // Legacy cash events without a source journal are evidence gaps. They are
  // never backfilled automatically, and block a new certified close. Any
  // persisted accounting link must also reconcile exactly.
  const cashValid = RECEIVABLE_SETTLEMENT_VALID_SQL;
  const invalidLink='l.id IS NOT NULL AND NOT COALESCE(('+cashValid+'),FALSE)';
  const cash=await query(
    'SELECT COUNT(*) FILTER (WHERE l.id IS NULL)::int AS "unpostedCashEvents", '+
    'COALESCE(SUM(s.amount) FILTER (WHERE l.id IS NULL),0)::text AS "unpostedCashAmountScaled", '+
    'COUNT(*) FILTER (WHERE '+invalidLink+')::int AS "invalidCashLinks" '+
    'FROM receivable_settlements s '+
    'JOIN receivables r ON r.id=s.receivable_id '+
    'JOIN invoices i ON i.id=r.invoice_id '+
    'JOIN service_orders o ON o.id=i.order_id '+
    'LEFT JOIN accounting_settlement_links l ON l.settlement_id=s.id AND l.actor_id=o.owner_id '+
    'LEFT JOIN journal_entries j ON j.id=l.journal_id AND j.actor_id=o.owner_id '+
    'WHERE o.owner_id=$1 AND s.effective_date>=$2 AND s.effective_date<=$3',
    [actorId,periodStart,periodEnd],
  );
  const payable=await getPayableCloseReadiness(query,actorId,periodStart,periodEnd);
  const row=result.rows[0],cashRow=cash.rows[0];
  return {
    ...payable,
    blockingInvoices:Number(row?.blockingInvoices??0),
    blockingAmountScaled:String(row?.blockingAmountScaled??'0'),
    invalidCashLinks:Number(cashRow?.invalidCashLinks??0),
    unpostedCashEvents:Number(cashRow?.unpostedCashEvents??0),
    unpostedCashAmountScaled:String(cashRow?.unpostedCashAmountScaled??'0'),
  };
}
export async function assertPeriodReadyToClose(query: Query, actorId: string, periodStart: string, periodEnd: string) {
  const readiness = await getPeriodCloseReadiness(query, actorId, periodStart, periodEnd);
  if (readiness.blockingInvoices > 0)
    throw new ApiError(409, 'FINANCE_CLOSE_BLOCKED',
      'O fechamento exige que todas as faturas do período possuam contabilização publicada, conciliada e não estornada.');
  if(readiness.invalidCashLinks>0)
    throw new ApiError(409,'FINANCE_CASH_LEDGER_INTEGRITY',
      'Fechamento bloqueado: há baixas financeiras com vínculo contábil persistido inconsistente.');
  if(readiness.invalidPayableLinks>0||readiness.invalidPayablePaymentLinks>0)
    throw new ApiError(409,'FINANCE_PAYABLE_LEDGER_INTEGRITY',
      'Fechamento bloqueado: obrigações ou pagamentos têm vínculo contábil de origem inconsistente.');
  // A financial close certifies the books, not merely the absence of corrupt links.
  // Historical documents without journals are surfaced as adoption blockers;
  // they are never silently written to the ledger or waived by a UI checkbox.
  if(readiness.unpostedCashEvents>0||readiness.unpostedPayables>0||
     readiness.unpostedPayablePayments>0)
    throw new ApiError(409,'FINANCE_UNPOSTED_SOURCE_BLOCKED',
      'Fechamento Tier 1 bloqueado: existem baixas, obrigações ou pagamentos sem diário contábil comprovado. Regularize os fatos antes de encerrar.');
  return readiness;
}

export type SettlementInput = {
  receivableId: string;
  amount: number;
  effectiveDate: string;
  reference: string;
  commandKey: string;
  requestHash: string;
};

export async function registerReceivableSettlement(context: RequestContext, input: SettlementInput) {
  return database().transaction(query => registerReceivableSettlementWithQuery(query, context, input));
}

export async function registerReceivableSettlementWithQuery(query: Query, context: RequestContext, input: SettlementInput) {
  if (!Number.isSafeInteger(input.amount) || input.amount <= 0 || input.amount > MAX_INT4) throw new ApiError(400, 'VALIDATION_FAILED', 'O valor da baixa está fora do limite suportado.');
  if (!validDate(input.effectiveDate)) throw new ApiError(400, 'VALIDATION_FAILED', 'A data da baixa é inválida.');
  if (!input.commandKey || !input.requestHash) throw new ApiError(400, 'VALIDATION_FAILED', 'A operação precisa de idempotência.');
  await lockFinancePeriodScope(query, context.actorId);

  const prior = await query('SELECT id, receivable_id, amount, effective_date, reference, request_hash, actor_id FROM receivable_settlements WHERE id=$1', [input.commandKey]);
  if (prior.rows.length) {
    const row = prior.rows[0];
    if (row.actor_id !== context.actorId || row.request_hash !== input.requestHash || row.receivable_id !== input.receivableId) throw new ApiError(409, 'IDEMPOTENCY_CONFLICT', 'Chave utilizada em outra operação.');
    const accounting=await savedReceiptPosting(query,input.commandKey,context.actorId);
    return { ok: true, replayed: true, resource: { type: 'receivableSettlement', id: row.id, receivableId: row.receivable_id, amount: String(row.amount), effectiveDate: row.effective_date, reference: row.reference, accounting } };
  }

    // An identical committed command is an immutable receipt, not a new posting.
    // Check after the actor-scoped advisory lock and before the closed-period gate.
    await assertFinancePeriodOpen(query, context.actorId, input.effectiveDate);
  const receivable = await query(`SELECT r.id, r.amount,
    COALESCE((SELECT SUM(CASE WHEN s.kind='receipt' THEN s.amount ELSE -s.amount END)
      FROM receivable_settlements s WHERE s.receivable_id=r.id),0) AS settled
    FROM receivables r
    JOIN invoices i ON i.id=r.invoice_id
    JOIN service_orders o ON o.id=i.order_id
    WHERE r.id=$1 AND o.owner_id=$2 FOR UPDATE OF r`, [input.receivableId, context.actorId]);
  if (!receivable.rows.length) throw new ApiError(404, 'NOT_FOUND', 'Título financeiro não encontrado.');
  const row = receivable.rows[0];
  // Ledger BIGINT can exceed IEEE-754 safe integer range (legacy/migrated facts).
  // A validated command amount is safe, but conversion of the persisted total
  // or accumulated settlements to Number silently rounds the remaining balance.
  const balance = BigInt(String(row.amount)) - BigInt(String(row.settled));
  if (BigInt(input.amount) > balance) throw new ApiError(409, 'SETTLEMENT_EXCEEDS_BALANCE', 'A baixa excede o saldo do título.');

  await query(`INSERT INTO receivable_settlements
    (id, receivable_id, kind, amount, effective_date, reference, created_at, actor_id, request_hash, correlation_id)
    VALUES ($1,$2,'receipt',$3,$4,$5,$6,$7,$8,$9)`,
    [input.commandKey, input.receivableId, input.amount, input.effectiveDate, input.reference,
      new Date().toISOString(), context.actorId, input.requestHash, context.correlationId]);
  const accounting=await postReceiptIfConfigured(query,context,{settlementId:input.commandKey,
    receivableId:input.receivableId,amount:input.amount,effectiveDate:input.effectiveDate,requestHash:input.requestHash});
  await audit(query, context, 'receivable', input.receivableId, 'receipt_registered', input.requestHash, { settlementId: input.commandKey, amount: input.amount, reference: input.reference });

  return { ok: true, replayed: false, resource: { type: 'receivableSettlement', id: input.commandKey, receivableId: input.receivableId, amount: String(input.amount), balance: String(balance - BigInt(input.amount)), accounting } };
}

export async function reverseReceivableSettlement(context: RequestContext, input: { settlementId: string; commandKey: string; requestHash: string; effectiveDate: string; reference: string }) {
  return database().transaction(async query => {
    if (!validDate(input.effectiveDate)) throw new ApiError(400, 'VALIDATION_FAILED', 'A data do estorno é inválida.');
    await lockFinancePeriodScope(query, context.actorId);
    const prior = await query('SELECT id, receivable_id, amount, request_hash, actor_id FROM receivable_settlements WHERE id=$1', [input.commandKey]);
    if (prior.rows.length) {
      const row = prior.rows[0];
      if (row.actor_id !== context.actorId || row.request_hash !== input.requestHash) throw new ApiError(409, 'IDEMPOTENCY_CONFLICT', 'Chave utilizada em outra operação.');
      const accounting=await savedReceiptPosting(query,input.commandKey,context.actorId);
      return { ok: true, replayed: true, resource: { type: 'receivableReversal', id: row.id, receivableId: row.receivable_id, amount: String(row.amount),accounting } };
    }
    // An identical committed command is an immutable receipt, not a new posting.
    // Check after the actor-scoped advisory lock and before the closed-period gate.
    await assertFinancePeriodOpen(query, context.actorId, input.effectiveDate);
    const original = await query(`SELECT s.id, s.receivable_id, s.amount, s.effective_date, r.id AS title_id
      FROM receivable_settlements s
      JOIN receivables r ON r.id=s.receivable_id
      JOIN invoices i ON i.id=r.invoice_id
      JOIN service_orders o ON o.id=i.order_id
      WHERE s.id=$1 AND s.kind='receipt' AND o.owner_id=$2 FOR UPDATE OF s, r`, [input.settlementId, context.actorId]);
    if (!original.rows.length) throw new ApiError(404, 'NOT_FOUND', 'Baixa não encontrada.');
    const row = original.rows[0];
    // A later-dated reversal cannot silently reopen the source period.
    const closedOrigin = await query(
      "SELECT 1 FROM finance_period_closes WHERE actor_id=$1 AND status='closed' AND period_start<=$2 AND period_end>=$2 LIMIT 1",
      [context.actorId, String(row.effective_date)],
    );
    if (closedOrigin.rows.length) throw new ApiError(409, 'ACCOUNTING_CLOSED_ORIGIN',
      'Não é possível estornar uma baixa originada em competência encerrada.');
    // An active bank reconciliation must be explicitly undone before its
    // immutable receipt source can be reversed. Symmetric with AP payments.
    // This runs while holding the source row lock, serializing with bank match.
    const activeBankMatch=await query(
      "SELECT 1 FROM bank_reconciliation_events e WHERE e.receipt_id=$1 AND e.actor_id=$2 AND e.kind='match' "+
      "AND NOT EXISTS (SELECT 1 FROM bank_reconciliation_events u WHERE u.reverses_id=e.id) LIMIT 1",
      [input.settlementId,context.actorId],
    );
    if(activeBankMatch.rows.length)throw new ApiError(409,'BANK_RECONCILIATION_ACTIVE',
      'Desfaça a conciliação bancária antes de estornar o recebimento.');
    const alreadyReversed = await query("SELECT 1 FROM receivable_settlements WHERE reverses_id=$1", [input.settlementId]);
    if (alreadyReversed.rows.length) throw new ApiError(409, 'SETTLEMENT_ALREADY_REVERSED', 'Esta baixa já foi estornada.');
    await query(`INSERT INTO receivable_settlements
      (id, receivable_id, kind, amount, effective_date, reference, reverses_id, created_at, actor_id, request_hash, correlation_id)
      VALUES ($1,$2,'reversal',$3,$4,$5,$6,$7,$8,$9,$10)`,
      [input.commandKey, row.receivable_id, row.amount, input.effectiveDate, input.reference, input.settlementId,
        new Date().toISOString(), context.actorId, input.requestHash, context.correlationId]);
    const accounting=await reverseReceiptPostingIfAny(query,context,{originalSettlementId:input.settlementId,
      reversalSettlementId:input.commandKey,receivableId:String(row.receivable_id),amount:Number(row.amount),
      effectiveDate:input.effectiveDate,requestHash:input.requestHash});
    await audit(query, context, 'receivable', row.receivable_id as string, 'receipt_reversed', input.requestHash, { settlementId: input.settlementId, reversalId: input.commandKey, reference: input.reference });
    return { ok: true, replayed: false, resource: { type: 'receivableReversal', id: input.commandKey, receivableId: row.receivable_id, amount: String(row.amount),accounting } };
  });
}

export async function registerPayablePayment(context: RequestContext, input: { payableId: string; amount: number; effectiveDate: string; reference: string; commandKey: string; requestHash: string }) {
  return database().transaction(query => registerPayablePaymentWithQuery(query, context, input));
}

export async function registerPayablePaymentWithQuery(query: Query, context: RequestContext, input: { payableId: string; amount: number; effectiveDate: string; reference: string; commandKey: string; requestHash: string }) {
    if (!Number.isSafeInteger(input.amount) || input.amount <= 0 || input.amount > MAX_INT4) throw new ApiError(400, 'VALIDATION_FAILED', 'O valor do pagamento está fora do limite suportado.');
    if (!validDate(input.effectiveDate)) throw new ApiError(400, 'VALIDATION_FAILED', 'A data do pagamento é inválida.');
    await lockFinancePeriodScope(query, context.actorId);
    const prior = await query('SELECT id, payable_id, amount, request_hash, actor_id FROM payable_payments WHERE id=$1', [input.commandKey]);
    if (prior.rows.length) {
      const row = prior.rows[0];
      if (row.actor_id !== context.actorId || row.request_hash !== input.requestHash || row.payable_id !== input.payableId) throw new ApiError(409, 'IDEMPOTENCY_CONFLICT', 'Chave utilizada em outra operação.');
      const accounting=await savedPayablePaymentPosting(query,input.commandKey,context.actorId);
      return { ok: true, replayed: true, resource: { type: 'payablePayment', id: row.id, payableId: row.payable_id, amount: String(row.amount), accounting } };
    }
    // An identical committed command is an immutable receipt, not a new posting.
    // Check after the actor-scoped advisory lock and before the closed-period gate.
    await assertFinancePeriodOpen(query, context.actorId, input.effectiveDate);
    const payable = await query(`SELECT p.id, p.amount,
      COALESCE((SELECT SUM(CASE WHEN x.kind='payment' THEN x.amount ELSE -x.amount END)
        FROM payable_payments x WHERE x.payable_id=p.id),0) AS settled
      FROM payables p WHERE p.id=$1 AND p.actor_id=$2 FOR UPDATE`, [input.payableId, context.actorId]);
    if (!payable.rows.length) throw new ApiError(404, 'NOT_FOUND', 'Título a pagar não encontrado.');
    const row = payable.rows[0];
    // Persisted AP amounts are BIGINT: Number() can silently lose historical units above 2^53.
    const balance = BigInt(String(row.amount)) - BigInt(String(row.settled));
    if (BigInt(input.amount) > balance) throw new ApiError(409, 'PAYMENT_EXCEEDS_BALANCE', 'O pagamento excede o saldo do título.');
    await query(`INSERT INTO payable_payments
      (id, payable_id, kind, amount, effective_date, reference, created_at, actor_id, request_hash, correlation_id)
      VALUES ($1,$2,'payment',$3,$4,$5,$6,$7,$8,$9)`,
      [input.commandKey, input.payableId, input.amount, input.effectiveDate, input.reference,
        new Date().toISOString(), context.actorId, input.requestHash, context.correlationId]);
    const accounting=await postPayablePaymentIfConfigured(query,context,{payableId:input.payableId,
      paymentId:input.commandKey,amount:input.amount,effectiveDate:input.effectiveDate,requestHash:input.requestHash});
    await audit(query, context, 'payable', input.payableId, 'payment_registered', input.requestHash, { paymentId: input.commandKey, amount: input.amount, reference: input.reference });
    return { ok: true, replayed: false, resource: { type: 'payablePayment', id: input.commandKey, payableId: input.payableId, amount: String(input.amount), balance: String(balance - BigInt(input.amount)),accounting } };
}

export async function reversePayablePayment(context: RequestContext, input: { paymentId: string; commandKey: string; requestHash: string; effectiveDate: string; reference: string }) {
  return database().transaction(async query => {
    if (!validDate(input.effectiveDate)) throw new ApiError(400, 'VALIDATION_FAILED', 'A data do estorno é inválida.');
    await lockFinancePeriodScope(query, context.actorId);
    const prior = await query('SELECT id, payable_id, amount, request_hash, actor_id FROM payable_payments WHERE id=$1', [input.commandKey]);
    if (prior.rows.length) {
      const row = prior.rows[0];
      if (row.actor_id !== context.actorId || row.request_hash !== input.requestHash) throw new ApiError(409, 'IDEMPOTENCY_CONFLICT', 'Chave utilizada em outra operação.');
      const accounting=await savedPayablePaymentPosting(query,input.commandKey,context.actorId);
      return { ok: true, replayed: true, resource: { type: 'payableReversal', id: row.id, payableId: row.payable_id, amount: String(row.amount),accounting } };
    }
    // An identical committed command is an immutable receipt, not a new posting.
    // Check after the actor-scoped advisory lock and before the closed-period gate.
    await assertFinancePeriodOpen(query, context.actorId, input.effectiveDate);
    const original = await query("SELECT pp.id, pp.payable_id, pp.amount, pp.effective_date FROM payable_payments pp JOIN payables p ON p.id=pp.payable_id WHERE pp.id=$1 AND pp.kind='payment' AND p.actor_id=$2 FOR UPDATE OF pp, p", [input.paymentId, context.actorId]);
    if (!original.rows.length) throw new ApiError(404, 'NOT_FOUND', 'Pagamento não encontrado.');
    const row = original.rows[0];
    // A later-dated reversal cannot silently reopen the source period.
    const closedOrigin=await query("SELECT 1 FROM finance_period_closes WHERE actor_id=$1 AND status='closed' AND period_start<=$2 AND period_end>=$2 LIMIT 1",[context.actorId,String(row.effective_date)]);
    if(closedOrigin.rows.length)throw new ApiError(409,'ACCOUNTING_CLOSED_ORIGIN','Não é possível estornar pagamento originado em competência encerrada.');
    const activeBankMatch=await query(
      "SELECT 1 FROM bank_reconciliation_events e WHERE e.payment_id=$1 AND e.actor_id=$2 AND e.kind='match' "+
      "AND NOT EXISTS (SELECT 1 FROM bank_reconciliation_events u WHERE u.reverses_id=e.id) LIMIT 1",
      [input.paymentId,context.actorId],
    );
    if(activeBankMatch.rows.length)throw new ApiError(409,'BANK_RECONCILIATION_ACTIVE',
      'Desfaça a conciliação bancária antes de estornar o pagamento.');
    const alreadyReversed = await query('SELECT 1 FROM payable_payments WHERE reverses_id=$1', [input.paymentId]);
    if (alreadyReversed.rows.length) throw new ApiError(409, 'PAYMENT_ALREADY_REVERSED', 'Este pagamento já foi estornado.');
    await query(`INSERT INTO payable_payments
      (id, payable_id, kind, amount, effective_date, reference, reverses_id, created_at, actor_id, request_hash, correlation_id)
      VALUES ($1,$2,'reversal',$3,$4,$5,$6,$7,$8,$9,$10)`,
      [input.commandKey, row.payable_id, row.amount, input.effectiveDate, input.reference, input.paymentId,
        new Date().toISOString(), context.actorId, input.requestHash, context.correlationId]);
    const accounting=await reversePayablePaymentPostingIfAny(query,context,{payableId:String(row.payable_id),
      originalPaymentId:input.paymentId,reversalPaymentId:input.commandKey,amount:Number(row.amount),
      effectiveDate:input.effectiveDate,requestHash:input.requestHash});
    await audit(query, context, 'payable', row.payable_id as string, 'payment_reversed', input.requestHash, { paymentId: input.paymentId, reversalId: input.commandKey, reference: input.reference });
    return { ok: true, replayed: false, resource: { type: 'payableReversal', id: input.commandKey, payableId: row.payable_id, amount: String(row.amount),accounting } };
  });
}

export async function registerCashTransfer(context: RequestContext, input: { id: string; fromAccountReference: string; toAccountReference: string; amount: number; effectiveDate: string; reference: string; requestHash: string }) {
  return database().transaction(async query => {
    if (!Number.isSafeInteger(input.amount) || input.amount <= 0) throw new ApiError(400, 'VALIDATION_FAILED', 'O valor da transferência deve ser positivo.');
    if (input.fromAccountReference === input.toAccountReference) throw new ApiError(400, 'VALIDATION_FAILED', 'As contas de origem e destino devem ser diferentes.');
    await lockFinancePeriodScope(query, context.actorId);
    const prior = await query('SELECT id,from_account_reference,to_account_reference,amount,request_hash,actor_id FROM cash_transfers WHERE id=$1', [input.id]);
    if (prior.rows.length) {
      const row = prior.rows[0];
      if (row.request_hash !== input.requestHash || row.actor_id && row.actor_id !== context.actorId) throw new ApiError(409, 'IDEMPOTENCY_CONFLICT', 'Identificador de transferência já utilizado.');
      return { ok: true, replayed: true, resource: { type: 'cashTransfer', id: row.id, amount: String(row.amount) } };
    }
    // An identical committed command is an immutable receipt, not a new posting.
    // Check after the actor-scoped advisory lock and before the closed-period gate.
    await assertFinancePeriodOpen(query, context.actorId, input.effectiveDate);
    await query(`INSERT INTO cash_transfers (id,from_account_reference,to_account_reference,amount,effective_date,reference,status,actor_id,request_hash,correlation_id,created_at) VALUES ($1,$2,$3,$4,$5,$6,'posted',$7,$8,$9,$10)`, [input.id, input.fromAccountReference, input.toAccountReference, input.amount, input.effectiveDate, input.reference, context.actorId, input.requestHash, context.correlationId, new Date().toISOString()]);
    await audit(query, context, 'cash_transfer', input.id, 'transfer_registered', input.requestHash, { from: input.fromAccountReference, to: input.toAccountReference, amount: input.amount, reference: input.reference });
    return { ok: true, replayed: false, resource: { type: 'cashTransfer', id: input.id, amount: String(input.amount), from: input.fromAccountReference, to: input.toAccountReference } };
  });
}

export async function reverseCashTransfer(context: RequestContext, input: { transferId: string; commandKey: string; requestHash: string; effectiveDate: string; reference: string }) {
  return database().transaction(async query => {
    // Serialize with period closures even on a duplicate reversal replay.
    await lockFinancePeriodScope(query, context.actorId);
    const prior = await query('SELECT id,reversal_id FROM cash_transfers WHERE actor_id=$1 AND reversal_request_hash=$2', [context.actorId,input.requestHash]);
    if (prior.rows.length) return { ok: true, replayed: true, resource: { type: 'cashTransferReversal', id: prior.rows[0].reversal_id, transferId: input.transferId } };
    await assertFinancePeriodOpen(query, context.actorId, input.effectiveDate);
    const transfer = await query("SELECT id,from_account_reference,to_account_reference,amount,status,effective_date,reversal_id,reversal_request_hash FROM cash_transfers WHERE id=$1 AND actor_id=$2 FOR UPDATE", [input.transferId, context.actorId]);
    if (!transfer.rows.length) throw new ApiError(404, 'NOT_FOUND', 'Transferência não encontrada.');
    const row = transfer.rows[0];
    if(row.reversal_request_hash===input.requestHash)return { ok:true,replayed:true,resource:{type:'cashTransferReversal',id:row.reversal_id,transferId:input.transferId} };
    if (row.status !== 'posted') throw new ApiError(409, 'TRANSFER_ALREADY_REVERSED', 'A transferência já foi estornada.');
    const closedOrigin=await query("SELECT 1 FROM finance_period_closes WHERE actor_id=$1 AND status='closed' AND period_start<=$2 AND period_end>=$2 LIMIT 1",[context.actorId,String(row.effective_date)]);
    if(closedOrigin.rows.length)throw new ApiError(409,'ACCOUNTING_CLOSED_ORIGIN','Não é possível estornar uma transferência originada em competência encerrada.');
    await query("UPDATE cash_transfers SET status='reversed',reversal_id=$3,reversal_effective_date=$4,reversal_reference=$5,reversal_request_hash=$6 WHERE id=$1 AND actor_id=$2 AND status='posted'", [input.transferId, context.actorId, input.commandKey, input.effectiveDate, input.reference, input.requestHash]);
    await audit(query, context, 'cash_transfer_reversal', input.transferId, 'transfer_reversed', input.requestHash, { reversalId: input.commandKey, effectiveDate: input.effectiveDate, reference: input.reference, amount: row.amount });
    return { ok: true, replayed: false, resource: { type: 'cashTransferReversal', id: input.commandKey, transferId: input.transferId, amount: String(row.amount) } };
  });
}
