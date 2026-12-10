import { z } from 'zod';
import { database } from '../../../../db/raw';
import { failure, requestContext, respond, validDate, type RequestContext } from '../../../../lib/api/http';
import { outstandingExpression } from '../../../../lib/projections/operation';
import { payableBalance } from '../../../../lib/projections/payables';

const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(validDate);

type AggregateRow = { count?: number | string; value?: string | null };

export async function GET(request: Request) {
  let context: RequestContext | undefined;
  try {
    context = requestContext(request);
    const url = new URL(request.url);
    const asOf = url.searchParams.get('asOf') ?? new Date().toISOString().slice(0, 10);
    if (!date.safeParse(asOf).success) {
      return Response.json(
        { error: 'Data de referência financeira inválida.', code: 'VALIDATION_FAILED', correlationId: context.correlationId },
        { status: 400, headers: { 'Cache-Control': 'no-store', 'X-Correlation-Id': context.correlationId } },
      );
    }

    // Cumulative financial facts are never confused with receivables or cash.
    // As-of affects overdue metrics and the current calendar-month close only.
    const monthStart=asOf.slice(0,7)+'-01';
    const [year,month]=asOf.slice(0,7).split('-').map(Number);
    const monthEnd=new Date(Date.UTC(year,month,0)).toISOString().slice(0,10);
    const db = database();
    const results = await db.batch([
      // All financial stages observe the same read-only PostgreSQL snapshot.
      db.prepare('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY').bind(),
      db.prepare(`SELECT COUNT(*) AS count,CAST(COALESCE(SUM(${outstandingExpression}),0) AS TEXT) AS value
        FROM receivables r
        JOIN invoices i ON i.id=r.invoice_id
        JOIN service_orders o ON o.id=i.order_id
        WHERE o.owner_id=? AND ${outstandingExpression}>0`).bind(context.actorId),
      db.prepare(`SELECT COUNT(*) AS count,CAST(COALESCE(SUM(${outstandingExpression}),0) AS TEXT) AS value
        FROM receivables r
        JOIN invoices i ON i.id=r.invoice_id
        JOIN service_orders o ON o.id=i.order_id
        WHERE o.owner_id=? AND ${outstandingExpression}>0 AND r.due_date<?`).bind(context.actorId, asOf),
      db.prepare(`SELECT COUNT(*) AS count,CAST(COALESCE(SUM(${payableBalance}),0) AS TEXT) AS value
        FROM payables p
        WHERE p.actor_id=? AND ${payableBalance}>0`).bind(context.actorId),
      db.prepare(`SELECT COUNT(*) AS count,CAST(COALESCE(SUM(${payableBalance}),0) AS TEXT) AS value
        FROM payables p
        WHERE p.actor_id=? AND ${payableBalance}>0 AND p.due_date<?`).bind(context.actorId, asOf),
      // Billing: issued invoice principal, not outstanding receivables.
      db.prepare(`SELECT COUNT(*) AS count,COALESCE(SUM(i.amount),0)::text AS value
        FROM invoices i JOIN service_orders o ON o.id=i.order_id
        WHERE o.owner_id=?`).bind(context.actorId),
      // Cash: net receipt/reversal facts, not bank-account or invoice balances.
      db.prepare(`SELECT COUNT(*) FILTER (WHERE s.kind='receipt'
          AND NOT EXISTS(SELECT 1 FROM receivable_settlements undo WHERE undo.reverses_id=s.id)) AS count,
        COALESCE(SUM(CASE WHEN s.kind='receipt' THEN s.amount ELSE -s.amount END),0)::text AS value
        FROM receivable_settlements s JOIN receivables r ON r.id=s.receivable_id
        JOIN invoices i ON i.id=r.invoice_id
        JOIN service_orders o ON o.id=i.order_id
        WHERE o.owner_id=? AND s.actor_id=?`).bind(context.actorId,context.actorId),
      // Verified invoiced revenue only: never double count cash/receivable postings.
      db.prepare(`SELECT COUNT(*) AS count,COALESCE(SUM(i.amount),0)::text AS value
        FROM invoices i JOIN service_orders o ON o.id=i.order_id
        JOIN accounting_invoice_links l ON l.invoice_id=i.id AND l.actor_id=o.owner_id AND l.amount=i.amount
        JOIN journal_entries j ON j.id=l.journal_id AND j.actor_id=o.owner_id
        WHERE o.owner_id=? AND j.status='posted' AND j.reversal_of IS NULL
          AND NOT EXISTS(SELECT 1 FROM journal_entries undo WHERE undo.reversal_of=j.id)
          AND (SELECT COALESCE(SUM(jl.debit),0) FROM journal_lines jl WHERE jl.entry_id=j.id)=i.amount
          AND (SELECT COALESCE(SUM(jl.credit),0) FROM journal_lines jl WHERE jl.entry_id=j.id)=i.amount`).bind(context.actorId),
      // A full monthly close is certified only by a persisted, complete period.
      db.prepare(`SELECT COUNT(*) AS count,CASE WHEN COUNT(*)>0 THEN '1' ELSE '0' END AS value
        FROM finance_period_closes p
        WHERE p.actor_id=? AND p.status='closed' AND p.period_start<=? AND p.period_end>=?`
      ).bind(context.actorId,monthStart,monthEnd),
    ]);

    const row = (index: number): AggregateRow => {
      const result=results[index+1]?.results[0] as AggregateRow|undefined;
      const safeCount=Number(result?.count);
      // Missing/corrupt projections must not be interpreted as real zero.
      if(!result||typeof result.value!=='string'||!/^\\d+$/.test(result.value)||
         !Number.isSafeInteger(safeCount)||safeCount<0)
        throw new Error('FINANCE_DASHBOARD_PROJECTION_INVALID');
      return result;
    };
    const metric = (
      metricId: string,
      label: string,
      aggregate: AggregateRow,
      authority: string,
      viewKey: string,
      filters: Record<string, string>,
    ) => ({
      metricId,
      label,
      value: aggregate.value ?? '0',
      count: Number(aggregate.count ?? 0),
      status: 'available',
      authority,
      drilldown: { viewKey, filters },
    });

    const generatedAt = new Date().toISOString();
    return respond({
      asOf,
      generatedAt,
      metrics: [
        metric('receivables.outstanding', 'Contas a receber', row(0), 'receivables.persistedSettlementLedger.v1', 'operation.receivables', { settlementState: 'outstanding', sort: 'dueDate.asc' }),
        metric('receivables.overdue', 'Recebíveis vencidos', row(1), 'receivables.persistedSettlementLedger.v1', 'operation.receivables', { settlementState: 'outstanding', dueTo: asOf, sort: 'dueDate.asc' }),
        metric('payables.outstanding', 'Contas a pagar', row(2), 'payables.persistedLedger.v1', 'payables.worklist', { state: 'outstanding', sort: 'dueDate.asc' }),
        metric('payables.overdue', 'Pagamentos vencidos', row(3), 'payables.persistedLedger.v1', 'payables.worklist', { state: 'outstanding', dueTo: asOf, sort: 'dueDate.asc' }),
        metric('billing.invoiced', 'Faturamento emitido', row(4), 'billing.persistedInvoiceLedger.v1', 'operation.invoices', { sort: 'createdAt.desc' }),
        metric('receivables.settled', 'Baixas líquidas de estornos', row(5), 'receivables.persistedSettlementLedger.v1', 'operation.receivables', { sort: 'createdAt.desc' }),
        metric('accounting.invoices.posted', 'Faturamento contabilizado', row(6), 'accounting.verifiedInvoiceJournal.v1', 'accounting.ledger', { source: 'invoice' }),
        metric('finance.period.closed', 'Competência fechada', row(7), 'finance.persistedPeriodCloses.v1', 'finance.periods', { month: asOf.slice(0,7) }),
      ],
      availableCash: {
        value: null,
        reason: 'Depende de extrato bancário importado e conciliado; títulos em aberto não representam saldo disponível.',
      },
      warnings: [
        'Faturamento corresponde a faturas emitidas persistidas, não a recebíveis.',
        'Baixas representam recebimentos líquidos de estornos, não saldo bancário.',
        'Contabilizado inclui somente faturas com lançamentos íntegros e não estornados.',
        'O fechamento mostra apenas competência integralmente registrada como fechada.',
        'Valores vencidos usam vencimento anterior à data de referência.',
        'Saldos consideram recebimentos, pagamentos e estornos persistidos.',
      ],
    }, context);
  } catch (error) {
    return failure(error, context);
  }
}
