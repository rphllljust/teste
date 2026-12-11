import { z } from 'zod';
import { database } from '../../../../../db/raw';
import { ApiError, failure, requestContext, respond, type RequestContext } from '../../../../../lib/api/http';

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  let context: RequestContext | undefined;
  try {
    context = requestContext(request);
    const statementId = (await params).id;
    if (!z.string().uuid().safeParse(statementId).success) throw new ApiError(400, 'VALIDATION_FAILED', 'Extrato inválido.');
    const url = new URL(request.url);
    const filters = url.searchParams;
    const allowed = new Set(['state', 'lineId', 'page', 'pageSize']);
    if ([...filters.keys()].some(key => !allowed.has(key)) ||
        [...allowed].some(key => filters.getAll(key).length > 1)) {
      throw new ApiError(400, 'VALIDATION_FAILED', 'Filtros do extrato inválidos.');
    }
    const state = filters.get('state') ?? 'unmatched';
    if (!['matched', 'unmatched', 'all'].includes(state)) {
      throw new ApiError(400, 'VALIDATION_FAILED', 'Estado das linhas inválido.');
    }
    const lineId = filters.get('lineId') ?? '';
    if (lineId && !z.string().uuid().safeParse(lineId).success) {
      throw new ApiError(400, 'VALIDATION_FAILED', 'Linha bancária inválida.');
    }
    const rawPage = filters.get('page') ?? '1';
    const rawPageSize = filters.get('pageSize') ?? '25';
    const page = Number(rawPage), pageSize = Number(rawPageSize);
    if (!/^[1-9][0-9]{0,3}$/.test(rawPage) || page > 10000 ||
        !/^[1-9][0-9]{0,2}$/.test(rawPageSize) ||
        pageSize < 10 || pageSize > 100) {
      throw new ApiError(400, 'VALIDATION_FAILED', 'Paginação do extrato inválida.');
    }
    const db = database();
    const statement = await db.prepare('SELECT id,account_reference AS "accountReference",source_reference AS "sourceReference",period_start AS "periodStart",period_end AS "periodEnd",CAST(opening_balance AS TEXT) AS "openingBalanceScaled",CAST(closing_balance AS TEXT) AS "closingBalanceScaled",expected_count AS "lineCount" FROM bank_statements WHERE id=? AND actor_id=?').bind(statementId, context.actorId).first();
    if (!statement) throw new ApiError(404, 'NOT_FOUND', 'Extrato indisponível.');
    const matchExists = `EXISTS (SELECT 1 FROM bank_reconciliation_events m WHERE m.line_id=l.id AND m.kind='match' AND NOT EXISTS (SELECT 1 FROM bank_reconciliation_events u WHERE u.reverses_id=m.id))`;
    const stateClause = state === 'matched' ? `AND ${matchExists}` : state === 'unmatched' ? `AND NOT ${matchExists}` : '';
    const lines = await db.prepare(`SELECT l.id,l.external_key AS "externalKey",l.booked_date AS "bookedDate",l.description,CAST(l.amount AS TEXT) AS "amountScaled",(SELECT m.id FROM bank_reconciliation_events m WHERE m.line_id=l.id AND m.kind='match' AND NOT EXISTS (SELECT 1 FROM bank_reconciliation_events u WHERE u.reverses_id=m.id) ORDER BY m.created_at DESC LIMIT 1) AS "matchId",(SELECT m.receipt_id FROM bank_reconciliation_events m WHERE m.line_id=l.id AND m.kind='match' AND NOT EXISTS (SELECT 1 FROM bank_reconciliation_events u WHERE u.reverses_id=m.id) ORDER BY m.created_at DESC LIMIT 1) AS "receiptId",(SELECT m.payment_id FROM bank_reconciliation_events m WHERE m.line_id=l.id AND m.kind='match' AND NOT EXISTS (SELECT 1 FROM bank_reconciliation_events u WHERE u.reverses_id=m.id) ORDER BY m.created_at DESC LIMIT 1) AS "paymentId",1 AS "rowVersion" FROM bank_statement_lines l WHERE l.statement_id=? ${stateClause} ${lineId ? 'AND l.id=?' : ''} ORDER BY l.booked_date DESC,l.id DESC LIMIT ? OFFSET ?`).bind(...(lineId ? [statementId, lineId] : [statementId]), pageSize + 1, (page - 1) * pageSize).all();
    const summary = await db.prepare(`SELECT COUNT(*)::int AS total,COUNT(*) FILTER (WHERE ${matchExists})::int AS matched,COUNT(*) FILTER (WHERE NOT ${matchExists})::int AS unmatched FROM bank_statement_lines l WHERE l.statement_id=?`).bind(statementId).first<{ total: number; matched: number; unmatched: number }>();
    let candidates: Array<Record<string, unknown>> = [];
    if (lineId) {
      const line = await db.prepare('SELECT CAST(amount AS TEXT) AS amount FROM bank_statement_lines WHERE id=? AND statement_id=?').bind(lineId, statementId).first<{ amount: string }>();
      if (line) {
        // PostgreSQL BIGINT is monetary 1/10,000 precision. Never coerce
        // persisted values to IEEE-754 Number before equality matching.
        const { positive, absolute: unsignedAmount } = exactBankMatchAmount(line.amount);
        const table = positive ? 'receivable_settlements' : 'payable_payments';
        const kind = positive ? 'receipt' : 'payment';
        const parent = positive ? 'receipt_id' : 'payment_id';
        candidates = (await db.prepare(`SELECT s.id,s.kind,CAST(s.amount AS TEXT) AS "amountScaled",${table === 'receivable_settlements' ? "'Recebível'" : "'Fornecedor'"} AS counterpart,s.reference FROM ${table} s WHERE s.actor_id=? AND s.kind=? AND s.amount=? AND NOT EXISTS (SELECT 1 FROM bank_reconciliation_events e WHERE e.${parent}=s.id AND e.kind='match' AND NOT EXISTS (SELECT 1 FROM bank_reconciliation_events u WHERE u.reverses_id=e.id)) ORDER BY s.created_at DESC LIMIT 50`).bind(context.actorId, kind, unsignedAmount).all()).results as Array<Record<string, unknown>>;
      }
    }
    return respond({ statement, items: lines.results.slice(0, pageSize), pageInfo: { total: Number(summary?.total ?? 0), hasMore: lines.results.length > pageSize }, summary: { total: Number(summary?.total ?? 0), matched: Number(summary?.matched ?? 0), unmatched: Number(summary?.unmatched ?? 0) }, candidates, warnings: ['Conciliação é manual e exige valor, sinal e proprietário compatíveis.'] }, context);
  } catch (error) { return failure(error, context); }
}

/** Keep exact 1/10,000 BRL values even beyond IEEE-754's safe integer limit. */
export function exactBankMatchAmount(raw: string): {positive: boolean; absolute: string} {
  if (!/^-?\d+$/.test(raw)) throw new Error('BANK_AMOUNT_NOT_INTEGER');
  const signed = BigInt(raw);
  return {positive: signed >= 0n, absolute: (signed >= 0n ? signed : -signed).toString()};
}
