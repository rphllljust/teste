import {z} from 'zod';
import {database} from '../../../../db/raw';
import {ApiError,failure,requestContext,respond,validDate,type RequestContext} from '../../../../lib/api/http';
import {outstandingExpression} from '../../../../lib/projections/operation';
import {payableBalance} from '../../../../lib/projections/payables';

export const dynamic='force-dynamic';
type Aggregate={n:number;amount:string};
type Query=(sql:string,values?:unknown[])=>Promise<{rows:Array<Record<string,unknown>>}>;
/**
 * Strictly documentary close/readiness evidence. Each metric is evaluated on
 * the same repeatable-read PostgreSQL snapshot and the authenticated owner.
 * No journal, settlement, bank match or fiscal proof is manufactured here.
 */
export async function financeEvidence(q:Query,ownerId:string,asOf:string){
 const measures=[
  {code:'INVOICE_GL_UNVERIFIED',domain:'accounting',blocking:true,
   sql:"SELECT count(*)::int n,COALESCE(sum(i.amount),0)::text amount "+
    "FROM invoices i JOIN service_orders o ON o.id=i.order_id "+
    "LEFT JOIN accounting_invoice_links l ON l.invoice_id=i.id AND l.actor_id=o.owner_id "+
    "LEFT JOIN journal_entries j ON j.id=l.journal_id AND j.actor_id=o.owner_id "+
    "WHERE o.owner_id=$1 AND NOT COALESCE((l.id IS NOT NULL AND l.amount=i.amount "+
    "AND j.status='posted' AND j.reversal_of IS NULL "+
    "AND NOT EXISTS(SELECT 1 FROM journal_entries rev WHERE rev.reversal_of=j.id)),FALSE)"},
  {code:'PAYABLE_GL_UNVERIFIED',domain:'accounting',blocking:true,
   sql:"SELECT count(*)::int n,COALESCE(sum(p.amount),0)::text amount "+
    "FROM payables p LEFT JOIN accounting_payable_links l ON l.payable_id=p.id AND l.actor_id=p.actor_id "+
    "LEFT JOIN journal_entries j ON j.id=l.journal_id AND j.actor_id=p.actor_id "+
    "WHERE p.actor_id=$1 AND NOT COALESCE((l.id IS NOT NULL AND l.amount=p.amount "+
    "AND j.status='posted' AND j.reversal_of IS NULL "+
    "AND NOT EXISTS(SELECT 1 FROM journal_entries rev WHERE rev.reversal_of=j.id)),FALSE)"},
  {code:'RECEIPT_GL_UNVERIFIED',domain:'accounting',blocking:true,
   sql:"SELECT count(*)::int n,COALESCE(sum(s.amount),0)::text amount "+
    "FROM receivable_settlements s JOIN receivables r ON r.id=s.receivable_id "+
    "JOIN invoices i ON i.id=r.invoice_id JOIN service_orders o ON o.id=i.order_id "+
    "LEFT JOIN accounting_settlement_links l ON l.settlement_id=s.id AND l.actor_id=o.owner_id "+
    "LEFT JOIN journal_entries j ON j.id=l.journal_id AND j.actor_id=o.owner_id "+
    "WHERE o.owner_id=$1 AND NOT COALESCE((l.id IS NOT NULL AND l.amount=s.amount AND l.kind=s.kind "+
    "AND l.effective_date=s.effective_date AND j.effective_date=s.effective_date "+
    "AND j.status='posted' AND j.reversal_of IS NULL "+
    "AND NOT EXISTS(SELECT 1 FROM journal_entries rev WHERE rev.reversal_of=j.id)),FALSE)"},
  {code:'PAYMENT_GL_UNVERIFIED',domain:'accounting',blocking:true,
   sql:"SELECT count(*)::int n,COALESCE(sum(pay.amount),0)::text amount "+
    "FROM payable_payments pay JOIN payables p ON p.id=pay.payable_id "+
    "LEFT JOIN accounting_payable_payment_links l ON l.payment_id=pay.id AND l.actor_id=p.actor_id "+
    "LEFT JOIN journal_entries j ON j.id=l.journal_id AND j.actor_id=p.actor_id "+
    "WHERE p.actor_id=$1 AND NOT COALESCE((l.id IS NOT NULL AND l.amount=pay.amount AND l.kind=pay.kind "+
    "AND l.effective_date=pay.effective_date AND j.effective_date=pay.effective_date "+
    "AND j.status='posted' AND j.reversal_of IS NULL "+
    "AND NOT EXISTS(SELECT 1 FROM journal_entries rev WHERE rev.reversal_of=j.id)),FALSE)"},
  {code:'BANK_LINE_UNMATCHED',domain:'treasury',blocking:false,
   sql:"SELECT count(*)::int n,COALESCE(sum(abs(l.amount)),0)::text amount "+
    "FROM bank_statement_lines l JOIN bank_statements s ON s.id=l.statement_id "+
    "WHERE s.actor_id=$1 AND NOT EXISTS(SELECT 1 FROM bank_reconciliation_events m "+
    "WHERE m.line_id=l.id AND m.actor_id=$1 AND m.kind='match' "+
    "AND NOT EXISTS(SELECT 1 FROM bank_reconciliation_events u WHERE u.reverses_id=m.id))"},
  {code:'RECEIVABLE_OVERDUE',domain:'finance',blocking:false,
   sql:"SELECT count(*)::int n,COALESCE(sum("+outstandingExpression+"),0)::text amount "+
    "FROM receivables r JOIN invoices i ON i.id=r.invoice_id "+
    "JOIN service_orders o ON o.id=i.order_id "+
    "WHERE o.owner_id=$1 AND r.due_date<$2 AND ("+outstandingExpression+")>0"},
  {code:'PAYABLE_OVERDUE',domain:'finance',blocking:false,
   sql:"SELECT count(*)::int n,COALESCE(sum("+payableBalance+"),0)::text amount "+
    "FROM payables p WHERE p.actor_id=$1 AND p.due_date<$2 AND ("+payableBalance+")>0"},
 ];
 const documents=await q("SELECT "+
  "(SELECT count(*)::int FROM invoices i JOIN service_orders o ON o.id=i.order_id WHERE o.owner_id=$1) AS invoices,"+
  "(SELECT count(*)::int FROM payables WHERE actor_id=$1) AS payables,"+
  "(SELECT count(*)::int FROM receivable_settlements s JOIN receivables r ON r.id=s.receivable_id "+
  "JOIN invoices i ON i.id=r.invoice_id JOIN service_orders o ON o.id=i.order_id WHERE o.owner_id=$1) AS receipts,"+
  "(SELECT count(*)::int FROM payable_payments pay JOIN payables p ON p.id=pay.payable_id WHERE p.actor_id=$1) AS payments,"+
  "(SELECT count(*)::int FROM bank_statements WHERE actor_id=$1) AS statements",
  [ownerId]);
 const findings=[];
 for(const measure of measures){
  const r=await q(measure.sql,measure.code.endsWith('OVERDUE')?[ownerId,asOf]:[ownerId]);
  const total=r.rows[0] as Aggregate|undefined;
  findings.push({code:measure.code,domain:measure.domain,blocking:measure.blocking,
    count:Number(total?.n??0),amountScaled:String(total?.amount??'0')});
 }
 const source=documents.rows[0] as {invoices:number;payables:number;receipts:number;payments:number;statements:number};
 const hasData=Object.values(source||{}).some(n=>Number(n)>0);
 const blockers=findings.filter(f=>f.blocking&&f.count>0);
 const unresolvedBank=findings.some(f=>f.code==='BANK_LINE_UNMATCHED'&&f.count>0);
 return {asOf,documents:source,findings,
  readiness:{status:!hasData?'unproven':blockers.length||unresolvedBank?'blocked':'ready',
   canCertify:hasData&&blockers.length===0&&!unresolvedBank,
   accountingBlockers:blockers.length,bankEvidenceUnresolved:unresolvedBank,
   policy:'Documento e lançamento válidos são evidências distintas. Zero registros não é homologação.'},
  readOnly:true,source:'repeatable_read_owner_scoped_postgresql'};
}
export async function GET(request:Request){
 let ctx:RequestContext|undefined;
 try{
  ctx=requestContext(request);
  const p=new URL(request.url).searchParams;
  const asOf=p.get('asOf')??new Date().toISOString().slice(0,10);
  if(p.size>1||(p.size===1&&!p.has('asOf'))||!validDate(asOf))
   throw new ApiError(400,'VALIDATION_FAILED','Data de referência inválida.');
  const result=await database().transaction(async q=>{
   await q('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');
   return financeEvidence(q,ctx!.actorId,asOf);
  });
  return respond(result,ctx);
 }catch(error){return failure(error,ctx);}
}
