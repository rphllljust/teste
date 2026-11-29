import {requireIndividualStagingAction} from '../../../../../../lib/api/individual-stage-guard';
import { z } from 'zod';
import { ApiError, failure, fingerprint, jsonBody, requestContext, respond, type RequestContext } from '../../../../../../lib/api/http';
import { assertFinancePeriodOpen } from  '../../../../../../lib/application/finance';
import { database } from '../../../../../../db/raw';

const command=z.object({commandKey:z.string().uuid(),effectiveDate:z.string().regex(/^\d{4}-\d{2}-\d{2}$/),sourceReference:z.string().trim().min(1).max(160),description:z.string().trim().min(1).max(500)}).strict();
export async function POST(request:Request,{params}:{params:Promise<{id:string}>}){let context:RequestContext|undefined;try{context=requestContext(request,true);
 requireIndividualStagingAction('estorno contábil');const journalId=(await params).id;if(!z.string().uuid().safeParse(journalId).success)throw new ApiError(400,'VALIDATION_FAILED','Lançamento contábil inválido.');const parsed=command.safeParse(await jsonBody(request));if(!parsed.success)throw new ApiError(400,'VALIDATION_FAILED','Dados de estorno inválidos.');const data=parsed.data,hash=await fingerprint({actor:context.actorId,scope:'accounting.journal.reverse',journalId,data});const result=await database().transaction(async q=>{const prior=await q('SELECT actor_id,entity_type,entity_id,request_hash,result FROM business_commands WHERE id=$1 FOR UPDATE',[data.commandKey]);if(prior.rows.length){const row=prior.rows[0] as {actor_id:string;entity_type:string;entity_id:string;request_hash:string;result:string};if(row.actor_id!==context!.actorId||row.entity_type!=='accountingJournalReverse'||row.entity_id!==journalId||row.request_hash!==hash)throw new ApiError(409,'IDEMPOTENCY_CONFLICT','Chave de comando já utilizada.');return {...JSON.parse(row.result),replayed:true};}await assertFinancePeriodOpen(q,context!.actorId,data.effectiveDate);const original=await q('SELECT id,status,actor_id FROM journal_entries WHERE id=$1 AND actor_id=$2 FOR UPDATE',[journalId,context!.actorId]);if(!original.rows.length)throw new ApiError(404,'NOT_FOUND','Lançamento contábil não encontrado.');if((original.rows[0] as {status:string}).status!=='posted')throw new ApiError(409,'INVALID_STATE','Somente lançamentos publicados podem ser estornados.');const closedOrigin=await q(
  'SELECT p.id FROM accounting_invoice_links l '+
  'JOIN invoices i ON i.id=l.invoice_id '+
  'JOIN service_orders o ON o.id=i.order_id '+
  'JOIN finance_period_closes p ON p.actor_id=o.owner_id '+
  "WHERE l.journal_id=$1 AND o.owner_id=$2 AND p.status='closed' "+
  'AND LEFT(i.created_at,10)>=p.period_start AND LEFT(i.created_at,10)<=p.period_end LIMIT 1',
  [journalId,context!.actorId],
);
if(closedOrigin.rows.length)throw new ApiError(409,'ACCOUNTING_CLOSED_ORIGIN',
  'Um lançamento vinculado a fatura de período fechado exige correção contábil autorizada; estorno direto bloqueado.');
const settlementLinked=await q(
  'SELECT 1 FROM accounting_settlement_links WHERE journal_id=$1 LIMIT 1',[journalId],
);
if(settlementLinked.rows.length)throw new ApiError(409,'ACCOUNTING_SOURCE_REVERSAL_REQUIRED',
  'Estornos de diário de recebimento devem ser executados pela baixa de origem.');
const payableLinked=await q('SELECT 1 FROM accounting_payable_links WHERE journal_id=$1 UNION ALL SELECT 1 FROM accounting_payable_payment_links WHERE journal_id=$1 LIMIT 1',[journalId]);
if(payableLinked.rows.length)throw new ApiError(409,'ACCOUNTING_SOURCE_REVERSAL_REQUIRED',
  'Diários de obrigação e pagamento exigem estorno pela origem financeira; reconhecimento do passivo não admite estorno direto.');
const cashDependencies=await q(
  'SELECT 1 FROM accounting_invoice_links l '+
  'JOIN receivables r ON r.invoice_id=l.invoice_id '+
  "JOIN receivable_settlements s ON s.receivable_id=r.id AND s.kind='receipt' "+
  'LEFT JOIN receivable_settlements reversed ON reversed.reverses_id=s.id '+
  'WHERE l.journal_id=$1 AND reversed.id IS NULL LIMIT 1',
  [journalId],
);
if(cashDependencies.rows.length)throw new ApiError(409,'ACCOUNTING_SETTLEMENT_DEPENDENCY',
  'Estorne primeiro os recebimentos vinculados antes de estornar o reconhecimento da fatura.');
const existing=await q('SELECT id FROM journal_entries WHERE reversal_of=$1',[journalId]);if(existing.rows.length)throw new ApiError(409,'ALREADY_REVERSED','O lançamento já possui estorno.');const lines=await q('SELECT id,account_id,debit,credit FROM journal_lines WHERE entry_id=$1 ORDER BY id',[journalId]);const reversalId=crypto.randomUUID();await q('INSERT INTO journal_entries(id,effective_date,source_reference,description,status,expected_count,created_at,actor_id,request_hash,correlation_id,reversal_of) VALUES($1,$2,$3,$4,\'posted\',$5,$6,$7,$8,$9,$10)',[reversalId,data.effectiveDate,data.sourceReference,data.description,lines.rowCount,new Date().toISOString(),context!.actorId,hash,context!.correlationId,journalId]);for(const line of lines.rows as Array<{id:string;account_id:string;debit:string;credit:string}>)await q('INSERT INTO journal_lines(id,entry_id,account_id,debit,credit) VALUES($1,$2,$3,$4,$5)',[crypto.randomUUID(),reversalId,line.account_id,line.credit,line.debit]);const receipt={ok:true,resource:{type:'accounting-journal-reversal',id:reversalId,reversalOf:journalId,status:'posted'},refreshPolicy:['accounting.journals','accounting.ledger']};await q('INSERT INTO business_commands(id,actor_id,entity_type,entity_id,command,request_hash,result,correlation_id,created_at) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)',[data.commandKey,context!.actorId,'accountingJournalReverse',journalId,'reverse',hash,JSON.stringify(receipt),context!.correlationId,new Date().toISOString()]);return receipt;});return respond(result,context,result.replayed?200:201);}catch(error){return failure(error,context);}}
