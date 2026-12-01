import { database } from '../../../../db/raw';
import { ApiError, failure, requestContext, respond, type RequestContext } from '../../../../lib/api/http';

export const dynamic='force-dynamic';

// Verified means *a currently posted and unreversed* journal is linked by the
// append-only invoice link. Free-text source_reference never certifies posting.
const verified="l.id IS NOT NULL AND l.amount=i.amount AND j.status='posted' AND j.reversal_of IS NULL AND rev.id IS NULL";
const sources=
 'FROM invoices i JOIN service_orders o ON o.id=i.order_id '+
 'LEFT JOIN receivables r ON r.invoice_id=i.id '+
 'LEFT JOIN accounting_invoice_links l ON l.invoice_id=i.id AND l.actor_id=o.owner_id '+
 'LEFT JOIN journal_entries j ON j.id=l.journal_id AND j.actor_id=o.owner_id '+
 'LEFT JOIN journal_entries rev ON rev.reversal_of=j.id '+
 'WHERE o.owner_id=?';

export async function GET(request:Request){
 let ctx:RequestContext|undefined;
 try{
  ctx=requestContext(request);
  const params=new URL(request.url).searchParams;
  const status=params.get('status')??'all', rawPage=params.get('page')??'1',rawSize=params.get('pageSize')??'20';
  if(!['all','verified','unverified','reversed'].includes(status) ||
     !/^[1-9][0-9]*$/.test(rawPage)||!/^[1-9][0-9]*$/.test(rawSize))
   throw new ApiError(400,'VALIDATION_FAILED','Filtros de reconciliação inválidos.');
  const page=Number(rawPage),pageSize=Number(rawSize);
  if(!Number.isSafeInteger(page)||page>10000||!Number.isSafeInteger(pageSize)||pageSize>100)
   throw new ApiError(400,'VALIDATION_FAILED','Paginação de reconciliação inválida.');
  const subset=status==='verified'?' AND ('+verified+')':
   status==='unverified'?' AND NOT ('+verified+')':
   status==='reversed'?' AND rev.id IS NOT NULL':'';
  // Strictly allowlisted SQL fragments; no user-controlled text enters SQL.
  const filteredSources=sources+subset;
  const [summary,entries,items,count]=await Promise.all([
   database().prepare(
    'SELECT COUNT(*)::int AS "invoiceCount", '+
    'COALESCE(SUM(i.amount),0)::text AS "invoiceAmountScaled", '+
    'COUNT(*) FILTER (WHERE NOT ('+verified+'))::int AS "withoutVerifiedPostingCount", '+
    'COALESCE(SUM(i.amount) FILTER (WHERE NOT ('+verified+')),0)::text AS "withoutVerifiedPostingAmountScaled", '+
    'COUNT(*) FILTER (WHERE '+verified+')::int AS "verifiedPostingCount", '+
    "COUNT(*) FILTER (WHERE "+verified+" AND l.posting_mode='automatic_invoice')::int AS \"automaticPostingCount\", "+
    "COUNT(*) FILTER (WHERE "+verified+" AND l.posting_mode='manual_verified')::int AS \"manualVerifiedCount\", "+
    'COUNT(*) FILTER (WHERE r.id IS NULL)::int AS "missingReceivableCount" '+
    sources,
   ).bind(ctx.actorId).first<{
    invoiceCount:number;invoiceAmountScaled:string;verifiedPostingCount:number;automaticPostingCount:number;manualVerifiedCount:number;
    withoutVerifiedPostingCount:number;withoutVerifiedPostingAmountScaled:string;missingReceivableCount:number;
   }>(),
   database().prepare(
    "SELECT COUNT(*)::int AS \"journalCount\" FROM journal_entries WHERE actor_id=? AND status='posted'",
   ).bind(ctx.actorId).first<{journalCount:number}>(),
   database().prepare(
    'SELECT i.id AS "invoiceId",i.order_id AS "orderId",i.measurement_id AS "measurementId",'+
    'i.amount::text AS "amountScaled",i.due_date AS "dueDate",r.id AS "receivableId", '+
    'l.id AS "linkId",j.id AS "journalId",l.posting_mode AS "postingMode",('+verified+') AS "verifiedPosting", '+
    '(rev.id IS NOT NULL) AS "journalReversed" '+
    filteredSources+' ORDER BY i.created_at DESC,i.id DESC LIMIT ? OFFSET ?',
   ).bind(ctx.actorId,pageSize,(page-1)*pageSize).all(),
   database().prepare('SELECT COUNT(*)::int AS total '+filteredSources)
    .bind(ctx.actorId).first<{total:number}>(),
  ]);
  return respond({
   generatedAt:new Date().toISOString(),
   accountingLinkage:{
    status:'CONFIGURABLE_AUTO_POSTING',
    reason:'Contabilização automática somente para novas faturas com regra explícita ativa; vínculos manuais preservados. Publicação e estornos são verificados.',
   },
   summary:{
    invoiceCount:summary?.invoiceCount??0,
    invoiceAmountScaled:summary?.invoiceAmountScaled??'0',
    verifiedPostingCount:summary?.verifiedPostingCount??0,
    automaticPostingCount:summary?.automaticPostingCount??0,
    manualVerifiedCount:summary?.manualVerifiedCount??0,
    withoutVerifiedPostingCount:summary?.withoutVerifiedPostingCount??0,
    withoutVerifiedPostingAmountScaled:summary?.withoutVerifiedPostingAmountScaled??'0',
    missingReceivableCount:summary?.missingReceivableCount??0,
    standaloneJournalCount:entries?.journalCount??0,
   },
   items:items.results,
   pageInfo:{page,pageSize,total:count?.total??0,hasMore:page*pageSize<(count?.total??0)},
   filters:{status},
   caution:'A consulta é documental: pendências contábeis não são corrigidas nem reconhecidas automaticamente.',
  },ctx);
 }catch(error){return failure(error,ctx);}
}
