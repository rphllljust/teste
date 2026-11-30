import {z} from 'zod';
import {databasePool} from '../../../../db/raw';
import {ApiError,failure,requestContext,respond,type RequestContext} from '../../../../lib/api/http';
import type {PoolClient} from 'pg';

export const dynamic='force-dynamic';
const params=z.object({
 q:z.string().trim().max(120).default(''),
 state:z.enum(['all','draft','authorized','executing','completed','cancelled']).default('all'),
 exception:z.enum(['all','execution','billing','receivable','bank','accounting']).default('all'),
 page:z.coerce.number().int().min(1).max(10000).default(1),
 pageSize:z.coerce.number().int().refine(n=>[10,25,50].includes(n)).default(25),
}).strict();

const activeMatch="(SELECT COUNT(*) FROM bank_reconciliation_events b "+
 "JOIN bank_statement_lines line ON line.id=b.line_id "+
 "JOIN bank_statements st ON st.id=line.statement_id AND st.actor_id=s.actor_id "+
 "WHERE b.receipt_id=s.id AND b.actor_id=s.actor_id AND b.kind='match' "+
 "AND line.amount=s.amount AND NOT EXISTS(SELECT 1 FROM bank_reconciliation_events unmatch WHERE unmatch.reverses_id=b.id))<>1";

const exceptionSql:Record<string,string>={
 all:'TRUE',
 execution:"o.status='completed' AND (NOT EXISTS(SELECT 1 FROM measurements m WHERE m.order_id=o.id) "+
  "OR EXISTS(SELECT 1 FROM measurements m WHERE m.order_id=o.id AND m.status='draft'))",
 billing:"EXISTS(SELECT 1 FROM measurements m WHERE m.order_id=o.id AND m.status='approved' "+
  "AND NOT EXISTS(SELECT 1 FROM invoices i WHERE i.measurement_id=m.id AND i.order_id=o.id))",
 // A matching row does not prove a one-to-one invoice/receivable link.
 receivable:"EXISTS(SELECT 1 FROM invoices i WHERE i.order_id=o.id AND "+
  "((SELECT COUNT(*) FROM receivables r WHERE r.invoice_id=i.id)<>1 OR "+
  "EXISTS(SELECT 1 FROM receivables r WHERE r.invoice_id=i.id AND r.amount<>i.amount)))",
 bank:"EXISTS(SELECT 1 FROM invoices i JOIN receivables r ON r.invoice_id=i.id "+
  "JOIN receivable_settlements s ON s.receivable_id=r.id WHERE i.order_id=o.id AND s.actor_id=o.owner_id "+
  "AND s.kind='receipt' AND NOT EXISTS(SELECT 1 FROM receivable_settlements undo WHERE undo.reverses_id=s.id) "+
  "AND "+activeMatch+")",
 // The filter and row classifier must agree on posted, balanced, unreversed
 // journals, amount and owner. Merely having an accounting link is not proof.
 accounting:"EXISTS(SELECT 1 FROM invoices i WHERE i.order_id=o.id AND ("+
  "(SELECT COUNT(*) FROM accounting_invoice_links l WHERE l.invoice_id=i.id)<>1 OR "+
  "NOT EXISTS(SELECT 1 FROM accounting_invoice_links l "+
  "JOIN journal_entries j ON j.id=l.journal_id AND j.actor_id=o.owner_id "+
  "WHERE l.invoice_id=i.id AND l.actor_id=o.owner_id AND l.amount=i.amount "+
  "AND j.status='posted' AND j.reversal_of IS NULL "+
  "AND NOT EXISTS(SELECT 1 FROM journal_entries rev WHERE rev.reversal_of=j.id) "+
  "AND (SELECT COALESCE(SUM(debit),0) FROM journal_lines WHERE entry_id=j.id)=i.amount "+
  "AND (SELECT COALESCE(SUM(credit),0) FROM journal_lines WHERE entry_id=j.id)=i.amount)))",
};
const scope=" FROM service_orders o WHERE o.owner_id=$1 "+
 "AND ($2='' OR o.title ILIKE ('%'||$2||'%') OR o.client ILIKE ('%'||$2||'%')) "+
 "AND ($3='all' OR o.status=$3) AND ";
const basePage=(filter:string)=>[
 'SELECT o.id,o.title,o.client,o.status,o.created_at AS "createdAt",o.due_date AS "dueDate",',
 'o.contract_id AS "contractId",c.status AS "contractStatus",',
 'COALESCE(m.cnt,0)::int AS "measurementCount",COALESCE(m.draft,0)::int AS "draftMeasurements",',
 'COALESCE(m.approved,0)::int AS "approvedMeasurements",COALESCE(m.amount,0)::text AS "measurementScaled",',
 'COALESCE(i.cnt,0)::int AS "invoiceCount",COALESCE(i.billed,0)::text AS "billedScaled",',
 'COALESCE(i.missing_ar,0)::int AS "invoicesWithoutReceivable",',
 'COALESCE(i.mismatched_ar,0)::int AS "invoicesWithAmountMismatch",',
 'COALESCE(i.unposted,0)::int AS "invoicesWithoutVerifiedJournal",',
 'COALESCE(r.open_amount,0)::text AS "openReceivableScaled",',
 'COALESCE(r.received,0)::text AS "receivedScaled",',
 'COALESCE(r.receivables,0)::int AS "receivableCount",',
 'COALESCE(r.active_receipts,0)::int AS "activeReceiptCount",',
 'COALESCE(r.unmatched,0)::int AS "unmatchedReceipts",',
 'COALESCE(r.unposted_cash,0)::int AS "receiptsWithoutVerifiedJournal"',
 'FROM (SELECT o.id,o.title,o.client,o.status,o.created_at,o.due_date,o.contract_id,o.owner_id ',
 scope+filter+' ORDER BY o.created_at DESC,o.id DESC LIMIT $4 OFFSET $5) o',
 'LEFT JOIN contracts c ON c.id=o.contract_id AND c.owner_id=o.owner_id',
 'LEFT JOIN LATERAL (SELECT count(*)::int cnt,',
 "count(*) FILTER(WHERE status='draft')::int draft,",
 "count(*) FILTER(WHERE status IN ('approved','billed'))::int approved,",
 'coalesce(sum(amount),0)::bigint amount FROM measurements WHERE order_id=o.id) m ON TRUE',
 'LEFT JOIN LATERAL (SELECT count(*)::int cnt,coalesce(sum(i.amount),0)::bigint billed,',
 'count(*) FILTER (WHERE NOT EXISTS(SELECT 1 FROM receivables r WHERE r.invoice_id=i.id))::int missing_ar,',
 'count(*) FILTER (WHERE (SELECT COUNT(*) FROM receivables r WHERE r.invoice_id=i.id)>1 OR EXISTS(SELECT 1 FROM receivables r WHERE r.invoice_id=i.id AND r.amount<>i.amount))::int mismatched_ar,',
 'count(*) FILTER (WHERE (SELECT COUNT(*) FROM accounting_invoice_links l WHERE l.invoice_id=i.id)<>1 OR NOT EXISTS(',
 'SELECT 1 FROM accounting_invoice_links l JOIN journal_entries j ON j.id=l.journal_id',
 "WHERE l.invoice_id=i.id AND l.actor_id=o.owner_id AND l.amount=i.amount AND j.actor_id=o.owner_id",
 "AND j.status='posted' AND j.reversal_of IS NULL",
 'AND NOT EXISTS(SELECT 1 FROM journal_entries undo WHERE undo.reversal_of=j.id)',
 'AND (SELECT COALESCE(sum(debit),0) FROM journal_lines WHERE entry_id=j.id)=i.amount',
 'AND (SELECT COALESCE(sum(credit),0) FROM journal_lines WHERE entry_id=j.id)=i.amount))::int unposted',
 'FROM invoices i WHERE i.order_id=o.id) i ON TRUE',
 'LEFT JOIN LATERAL (SELECT',
 'count(*)::int AS receivables,',
 'COALESCE(sum(r.amount - COALESCE((SELECT sum(CASE WHEN s.kind=\'receipt\' THEN s.amount ELSE -s.amount END)',
 'FROM receivable_settlements s WHERE s.receivable_id=r.id AND s.actor_id=o.owner_id),0)),0)::bigint open_amount,',
 'COALESCE(sum(COALESCE((SELECT sum(s.amount) FROM receivable_settlements s',
 "WHERE s.receivable_id=r.id AND s.kind='receipt' AND s.actor_id=o.owner_id",
 'AND NOT EXISTS(SELECT 1 FROM receivable_settlements rev WHERE rev.reverses_id=s.id)),0)),0)::bigint received,',
 'COALESCE(sum((SELECT count(*) FROM receivable_settlements s',
 "WHERE s.receivable_id=r.id AND s.actor_id=o.owner_id AND s.kind='receipt'",
 'AND NOT EXISTS(SELECT 1 FROM receivable_settlements rev WHERE rev.reverses_id=s.id))),0)::int active_receipts,',
 'COALESCE(sum((SELECT count(*) FROM receivable_settlements s',
 "WHERE s.receivable_id=r.id AND s.actor_id=o.owner_id AND s.kind='receipt'",
 'AND NOT EXISTS(SELECT 1 FROM receivable_settlements rev WHERE rev.reverses_id=s.id)',
 'AND '+activeMatch+')),0)::int unmatched,',
 'COALESCE(sum((SELECT count(*) FROM receivable_settlements s',
 "WHERE s.receivable_id=r.id AND s.actor_id=o.owner_id AND s.kind='receipt'",
 'AND NOT EXISTS(SELECT 1 FROM receivable_settlements rev WHERE rev.reverses_id=s.id)',
 'AND ((SELECT COUNT(*) FROM accounting_settlement_links link WHERE link.settlement_id=s.id)<>1 OR NOT EXISTS(SELECT 1 FROM accounting_settlement_links link JOIN journal_entries j',
 "ON j.id=link.journal_id WHERE link.settlement_id=s.id AND link.actor_id=o.owner_id",
 "AND link.amount=s.amount AND link.kind=s.kind AND link.effective_date=s.effective_date",
 "AND j.actor_id=o.owner_id AND j.status='posted' AND j.effective_date=s.effective_date AND j.reversal_of IS NULL",
 'AND (SELECT COALESCE(sum(debit),0) FROM journal_lines WHERE entry_id=j.id)=s.amount',
 'AND (SELECT COALESCE(sum(credit),0) FROM journal_lines WHERE entry_id=j.id)=s.amount',
 'AND NOT EXISTS(SELECT 1 FROM journal_entries undo WHERE undo.reversal_of=j.id))))),0)::int unposted_cash',
 'FROM receivables r JOIN invoices i ON i.id=r.invoice_id WHERE i.order_id=o.id) r ON TRUE',
 'ORDER BY o.created_at DESC,o.id DESC',
].join(' ');

type Row={id:string;title:string;client:string;status:string;createdAt:string;dueDate:string|null;
 contractId:string|null;contractStatus:string|null;measurementCount:number;draftMeasurements:number;
 approvedMeasurements:number;measurementScaled:string;invoiceCount:number;billedScaled:string;
 invoicesWithoutReceivable:number;invoicesWithAmountMismatch:number;invoicesWithoutVerifiedJournal:number;
 openReceivableScaled:string;receivedScaled:string;receivableCount:number;activeReceiptCount:number;
 unmatchedReceipts:number;receiptsWithoutVerifiedJournal:number};

export function classifyOrderToCashCase(r:Row){
 const reasons:string[]=[];
 const outstanding=BigInt(r.openReceivableScaled),billed=BigInt(r.billedScaled);
 const received=BigInt(r.receivedScaled);
 if(r.contractStatus==='cancelled'&&r.status!=='cancelled')reasons.push('cancelled_contract_active_os');
 if(r.status==='completed'&&r.measurementCount===0)reasons.push('completed_without_measurement');
 if(r.draftMeasurements>0)reasons.push('measurement_pending_approval');
 if(r.approvedMeasurements>0&&r.invoiceCount===0)reasons.push('approved_not_billed');
 if(r.invoiceCount>0&&r.receivableCount<r.invoiceCount)reasons.push('invoice_without_receivable');
 if(r.invoicesWithoutReceivable>0&&!reasons.includes('invoice_without_receivable'))reasons.push('invoice_without_receivable');
 if(r.invoicesWithAmountMismatch>0)reasons.push('invoice_receivable_amount_mismatch');
 if(r.invoicesWithoutVerifiedJournal>0)reasons.push('invoice_without_posted_journal');
 if(r.unmatchedReceipts>0)reasons.push('cash_without_bank_reconciliation');
 if(r.receiptsWithoutVerifiedJournal>0)reasons.push('cash_without_posted_journal');
 if(outstanding>0n&&r.invoiceCount>0)reasons.push('open_receivable_balance');
 if(outstanding<0n)reasons.push('receivable_oversettled');
 if(received>billed&&r.invoiceCount>0)reasons.push('cash_exceeds_invoiced_amount');
 if(r.invoiceCount>0&&r.status!=='completed')reasons.push('invoice_before_operational_acceptance');
 if(r.invoiceCount>0&&r.approvedMeasurements===0)reasons.push('invoice_without_approved_measurement');
 if(r.invoiceCount>0&&r.activeReceiptCount===0)reasons.push('invoice_without_active_receipt');
 // Every link must exist: zero balance from a missing receivable is not
 // proof of payment; a matched bank import is not external bank attestation.
 const fullyEvidenced=r.status==='completed'&&r.measurementCount>0&&r.approvedMeasurements>0&&
  r.invoiceCount>0&&r.receivableCount===r.invoiceCount&&r.activeReceiptCount>0&&
  billed>0n&&received===billed&&outstanding===0n&&reasons.length===0;
 const stage=r.invoiceCount===0?(r.status==='completed'?'awaiting_billing':'operational'):
  fullyEvidenced?'internally_settled':
  r.invoicesWithoutReceivable>0||r.receivableCount<r.invoiceCount?'awaiting_receivable':
  r.invoicesWithoutVerifiedJournal>0||r.receiptsWithoutVerifiedJournal>0?'awaiting_gl':
  r.unmatchedReceipts>0?'awaiting_reconciliation':
  outstanding>0n?'collection':'financial_exception';
 return {stage,reasons,requiresAction:reasons.length>0||!fullyEvidenced,
  internalSettlementEvidenced:fullyEvidenced,
  externalBankCertified:false,financialCloseCertified:false};
}

export async function GET(request:Request){
 let ctx:RequestContext|undefined,connection:PoolClient|undefined;
 try{
  ctx=requestContext(request);
  const p=params.safeParse(Object.fromEntries(new URL(request.url).searchParams));
  if(!p.success)throw new ApiError(400,'VALIDATION_FAILED','Filtros de jornada inválidos.');
  const {q,state,exception,page,pageSize}=p.data;
  connection=await databasePool().connect();
  await connection.query('BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');
  const where=scope+exceptionSql[exception];
  const binds=[ctx.actorId,q,state];
  const count=await connection.query('SELECT count(*)::int AS count'+where,binds);
  const records=await connection.query(basePage(exceptionSql[exception]),[...binds,pageSize,(page-1)*pageSize]);
  await connection.query('COMMIT');
  const items=(records.rows as Row[]).map(r=>({...r,...classifyOrderToCashCase(r)}));
  const total=Number(count.rows[0]?.count??0);
  return respond({
   items,pageInfo:{page,pageSize,total,hasMore:page*pageSize<total},
   pageSummary:{orders:items.length,actionRequired:items.filter(x=>x.requiresAction).length,
    internallySettled:items.filter(x=>x.stage==='internally_settled').length},
   scope:'current_authenticated_owner',snapshot:'repeatable_read_read_only',
   warnings:['Somatórios monetários em unidades de 1/10.000 BRL; nenhum valor é arredondado.',
    'A classificação aponta evidência e exceções, não altera contratos, faturas nem recebimentos.',
    'Conciliação interna não comprova conectividade bancária, autorização fiscal ou fechamento contábil externo.'],
   checkedAt:new Date().toISOString(),
  },ctx);
 }catch(e){if(connection)await connection.query('ROLLBACK').catch(()=>{});return failure(e,ctx);}
 finally{connection?.release();}
}
