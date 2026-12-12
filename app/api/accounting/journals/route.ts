import { z } from 'zod';
import { ApiError, failure, fingerprint, jsonBody, requestContext, respond, validDate, type RequestContext } from '../../../../lib/api/http';
import { assertFinancePeriodOpen, lockFinancePeriodScope } from '../../../../lib/application/finance';
import { database } from '../../../../db/raw';
import {lockIdempotencyKey} from '../../../../lib/api/transaction-idempotency';

export const dynamic='force-dynamic';

const pageSize = 25;

export async function GET(request: Request) {
  let context: RequestContext | undefined;
  try {
    context = requestContext(request);
    const rawPage = new URL(request.url).searchParams.get('page') ?? '1';
    const page = Number(rawPage);
    if (!/^\d+$/.test(rawPage) || page < 1 || !Number.isSafeInteger(page * pageSize)) {
      throw new ApiError(400, 'VALIDATION_FAILED', 'Página de lançamentos inválida.');
    }

    const db = database();
    const [, rows, count] = await db.batch([
      db.prepare('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY').bind(),
      db.prepare(`SELECT j.id, j.effective_date AS "effectiveDate",
        j.source_reference AS "sourceReference", j.description, j.status,
        CAST(COALESCE((SELECT SUM(l.debit) FROM journal_lines l WHERE l.entry_id = j.id), 0) AS TEXT) AS "debitScaled",
        CAST(COALESCE((SELECT SUM(l.credit) FROM journal_lines l WHERE l.entry_id = j.id), 0) AS TEXT) AS "creditScaled",
        j.reversal_of AS "reversalOf"
        FROM journal_entries j WHERE j.actor_id = ?
        ORDER BY j.effective_date DESC, j.id DESC LIMIT ? OFFSET ?`)
        .bind(context.actorId, pageSize, (page - 1) * pageSize),
      db.prepare('SELECT COUNT(*)::int AS total FROM journal_entries WHERE actor_id = ?')
        .bind(context.actorId),
    ]);
    const total = Number((count.results[0] as {total:number}|undefined)?.total ?? 0);
    return respond({ items: rows.results, pageInfo: { page, total, hasMore: page * pageSize < total } }, context);
  } catch (error) {
    return failure(error, context);
  }
}

const amount = z.string().regex(/^(?:0|[1-9][0-9]{0,18})$/).refine(value => BigInt(value) <= 9223372036854775807n, 'Valor contábil fora da capacidade BIGINT.');
const journalLine = z.object({
  id: z.string().uuid(),
  accountId: z.string().uuid(),
  costCenterId: z.string().uuid().nullable().optional(),
  debit: amount,
  credit: amount,
}).strict().refine(
  line => (BigInt(line.debit) > 0n && BigInt(line.credit) === 0n) ||
          (BigInt(line.credit) > 0n && BigInt(line.debit) === 0n),
  'Cada linha deve ter débito ou crédito, mas não ambos.',
);
const command = z.object({
  id: z.string().uuid(),
  effectiveDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  sourceReference: z.string().trim().min(1).max(160),
  description: z.string().trim().min(1).max(500),
  lines: z.array(journalLine).min(2),
}).strict();

export async function POST(request:Request){let context:RequestContext|undefined;try{context=requestContext(request,true);const parsed=command.safeParse(await jsonBody(request));if(!parsed.success||!validDate(parsed.success?parsed.data.effectiveDate:''))throw new ApiError(400,'VALIDATION_FAILED','Lançamento contábil inválido.');const data=parsed.data;const debit=data.lines.reduce((sum,line)=>sum+BigInt(line.debit),0n),credit=data.lines.reduce((sum,line)=>sum+BigInt(line.credit),0n);if(debit!==credit)throw new ApiError(409,'JOURNAL_UNBALANCED','O lançamento deve possuir débitos e créditos equilibrados.');const hash=await fingerprint({actor:context.actorId,scope:'accounting.journal.post',data});const result=await database().transaction(async q=>{await lockFinancePeriodScope(q,context!.actorId);await lockIdempotencyKey(q,'business_commands',data.id);const prior=await q('SELECT actor_id,entity_type,entity_id,request_hash,result FROM business_commands WHERE id=$1 FOR UPDATE',[data.id]);if(prior.rows.length){const row=prior.rows[0] as {actor_id:string;entity_type:string;entity_id:string;request_hash:string;result:string};if(row.actor_id!==context!.actorId||row.entity_type!=='accountingJournal'||row.entity_id!==data.id||row.request_hash!==hash)throw new ApiError(409,'IDEMPOTENCY_CONFLICT','Chave de comando já utilizada.');return {...JSON.parse(row.result),replayed:true};}await assertFinancePeriodOpen(q,context!.actorId,data.effectiveDate);const accounts=await q('SELECT id FROM chart_accounts WHERE actor_id=$1 AND active=1 AND id=ANY($2::text[]) FOR SHARE',[context!.actorId,data.lines.map(line=>line.accountId)]);if(accounts.rowCount!==new Set(data.lines.map(line=>line.accountId)).size)throw new ApiError(409,'ACCOUNTING_OWNER_INVARIANT','Uma ou mais contas não pertencem ao contexto ativo.');const costCenterIds=[...new Set(data.lines.map(line=>line.costCenterId).filter((id):id is string=>Boolean(id)))];if(costCenterIds.length){const centers=await q("SELECT id FROM accounting_cost_centers WHERE owner_id=$1 AND id=ANY($2::text[]) AND status='active' ORDER BY id FOR SHARE",[context!.actorId,costCenterIds]);if(centers.rowCount!==costCenterIds.length)throw new ApiError(409,'COST_CENTER_OWNER_INVARIANT','Centro de custo inativo ou pertencente a outra empresa.');}await q('INSERT INTO journal_entries(id,effective_date,source_reference,description,status,expected_count,created_at,actor_id,request_hash,correlation_id) VALUES($1,$2,$3,$4,\'posted\',$5,$6,$7,$8,$9)',[data.id,data.effectiveDate,data.sourceReference,data.description,data.lines.length,new Date().toISOString(),context!.actorId,hash,context!.correlationId]);for(const line of data.lines)await q('INSERT INTO journal_lines(id,entry_id,account_id,debit,credit,cost_center_id) VALUES($1,$2,$3,$4,$5,$6)',[line.id,data.id,line.accountId,line.debit,line.credit,line.costCenterId??null]);const receipt={ok:true,resource:{type:'accounting-journal',id:data.id,status:'posted'},refreshPolicy:['accounting.journals','accounting.ledger']};await q('INSERT INTO business_commands(id,actor_id,entity_type,entity_id,command,request_hash,result,correlation_id,created_at) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)',[data.id,context!.actorId,'accountingJournal',data.id,'post',hash,JSON.stringify(receipt),context!.correlationId,new Date().toISOString()]);return receipt;});return respond(result,context,result.replayed?200:201);}catch(error){return failure(error,context);}}
