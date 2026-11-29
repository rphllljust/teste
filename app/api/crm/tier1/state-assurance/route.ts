import {z} from 'zod';
import {database} from '../../../../../db/raw';
import {ApiError,failure,fingerprint,jsonBody,requestContext,respond,type RequestContext} from '../../../../../lib/api/http';

export const dynamic='force-dynamic';
const uuid=z.string().uuid();
const reconcile=z.object({
 action:z.literal('reconcileStage'),key:uuid,opportunityId:uuid,expectedVersion:z.number().int().positive(),
 reason:z.string().trim().min(12).max(1000),
}).strict();
type SqlRow=Record<string,unknown>;
const detailSql=String.raw`SELECT o.id,o.title,o.stage,o.row_version AS "rowVersion",
  crm_verified_document_stage(o.owner_id,o.id) AS "verifiedStage",
  cp.proposal_id AS "proposalId",p.status AS "proposalStatus",
  (SELECT count(*)::int FROM purchase_orders po WHERE po.owner_id=o.owner_id AND po.proposal_id=cp.proposal_id AND po.status='registered') AS "activePos",
  (SELECT count(*)::int FROM contracts c WHERE c.owner_id=o.owner_id AND c.proposal_id=cp.proposal_id AND c.status IN ('active','closed')) AS "liveContracts",
  (SELECT count(*)::int FROM service_orders so JOIN contracts c ON c.id=so.contract_id AND c.owner_id=so.owner_id WHERE c.owner_id=o.owner_id AND c.proposal_id=cp.proposal_id AND so.status IN ('authorized','executing','completed')) AS "workingOrders",
  (SELECT count(*)::int FROM invoices i JOIN service_orders so ON so.id=i.order_id JOIN contracts c ON c.id=so.contract_id AND c.owner_id=so.owner_id WHERE c.owner_id=o.owner_id AND c.proposal_id=cp.proposal_id) AS "invoiceCount",
  (SELECT coalesce(sum(i.amount),0)::text FROM invoices i JOIN service_orders so ON so.id=i.order_id JOIN contracts c ON c.id=so.contract_id AND c.owner_id=so.owner_id WHERE c.owner_id=o.owner_id AND c.proposal_id=cp.proposal_id) AS "invoicedScaled",
  (SELECT coalesce(sum(CASE WHEN s.kind='receipt' THEN s.amount ELSE -s.amount END),0)::text
   FROM receivable_settlements s JOIN receivables r ON r.id=s.receivable_id JOIN invoices i ON i.id=r.invoice_id JOIN service_orders so ON so.id=i.order_id JOIN contracts c ON c.id=so.contract_id AND c.owner_id=so.owner_id
   WHERE c.owner_id=o.owner_id AND c.proposal_id=cp.proposal_id) AS "receiptsScaled",
  (SELECT count(*)::int FROM accounting_invoice_links al JOIN journal_entries j ON j.id=al.journal_id AND j.actor_id=al.actor_id AND j.status='posted' AND j.reversal_of IS NULL JOIN invoices i ON i.id=al.invoice_id JOIN service_orders so ON so.id=i.order_id JOIN contracts c ON c.id=so.contract_id AND c.owner_id=so.owner_id WHERE al.actor_id=o.owner_id AND c.owner_id=o.owner_id AND c.proposal_id=cp.proposal_id AND NOT EXISTS(SELECT 1 FROM journal_entries rev WHERE rev.reversal_of=j.id)) AS "accountingLinkedInvoices",
  (SELECT count(*)::int FROM accounting_settlement_links sl JOIN journal_entries j ON j.id=sl.journal_id AND j.actor_id=sl.actor_id AND j.status='posted' AND j.reversal_of IS NULL JOIN receivable_settlements s ON s.id=sl.settlement_id JOIN receivables r ON r.id=s.receivable_id JOIN invoices i ON i.id=r.invoice_id JOIN service_orders so ON so.id=i.order_id JOIN contracts c ON c.id=so.contract_id AND c.owner_id=so.owner_id WHERE sl.actor_id=o.owner_id AND c.owner_id=o.owner_id AND c.proposal_id=cp.proposal_id AND NOT EXISTS(SELECT 1 FROM journal_entries rev WHERE rev.reversal_of=j.id)) AS "cashJournalLinks",
  (SELECT count(*)::int FROM bank_reconciliation_events be JOIN receivable_settlements s ON s.id=be.receipt_id
   JOIN receivables r ON r.id=s.receivable_id JOIN invoices i ON i.id=r.invoice_id JOIN service_orders so ON so.id=i.order_id JOIN contracts c ON c.id=so.contract_id AND c.owner_id=so.owner_id
   WHERE c.owner_id=o.owner_id AND c.proposal_id=cp.proposal_id AND be.kind='match' AND NOT EXISTS(SELECT 1 FROM bank_reconciliation_events undo WHERE undo.reverses_id=be.id AND undo.kind='unmatch')) AS "activeBankMatches"
 FROM crm_opportunities o
 LEFT JOIN crm_opportunity_proposals cp ON cp.owner_id=o.owner_id AND cp.opportunity_id=o.id
 LEFT JOIN proposals p ON p.id=cp.proposal_id AND p.owner_id=cp.owner_id
 WHERE o.owner_id=? ORDER BY o.created_at DESC,o.id DESC LIMIT 100`;
function project(row:SqlRow){
 const stage=String(row.stage),verified=row.verifiedStage?String(row.verifiedStage):null;
 const drift=verified==='won'&&stage!=='won'||verified==='negotiation'&&['discovery','proposal','lost'].includes(stage);
 const billed=BigInt(String(row.invoicedScaled??0)),received=BigInt(String(row.receiptsScaled??0));
 const accounting=Number(row.accountingLinkedInvoices??0),invoices=Number(row.invoiceCount??0),cash=Number(row.cashJournalLinks??0);
 const bank=Number(row.activeBankMatches??0);
 const blockers:string[]=[];
 if(drift)blockers.push('commercial_stage_conflict');
 if(invoices>accounting)blockers.push('invoice_without_accounting_link');
 if(received<billed)blockers.push('open_receivable');
 if(received>0n&&cash===0)blockers.push('cash_without_accounting_link');
 if(received>0n&&bank===0)blockers.push('bank_reconciliation_unverified');
 return {...row,drift,verifiedStage:verified,openReceivableScaled:(billed-received).toString(),
   blockers,cashAndAccountingLinksVerified:invoices>0&&received>=billed&&invoices===accounting&&cash>0&&bank>0,
   periodCloseVerified:false};
}
export async function GET(request:Request){
 let ctx:RequestContext|undefined;
 try{
  ctx=requestContext(request);
  const rows=(await database().prepare(detailSql).bind(ctx.actorId).all<SqlRow>()).results.map(project);
  const events=(await database().prepare('SELECT id,opportunity_id AS "opportunityId",prior_stage AS "priorStage",next_stage AS "nextStage",origin_table AS "originTable",recorded_at AS "recordedAt" FROM crm_stage_events WHERE owner_id=? ORDER BY recorded_at DESC LIMIT 100').bind(ctx.actorId).all()).results;
  return respond({opportunities:rows,events,driftCount:rows.filter(x=>x.drift).length,
   financeState:'verified_links_only_no_automatic_cash_or_close',individualSessionRequiredForRepair:process.env.RAILWAY_ENVIRONMENT_NAME==='staging'&&process.env.CISNE_STAGING_AUTH_MODE!=='individual'},ctx);
 }catch(error){return failure(error,ctx);}
}
export async function POST(request:Request){
 let ctx:RequestContext|undefined;
 try{
  ctx=requestContext(request,true);
  if(process.env.RAILWAY_ENVIRONMENT_NAME==='staging'&&process.env.CISNE_STAGING_AUTH_MODE!=='individual')
   throw new ApiError(409,'INDIVIDUAL_AUTH_REQUIRED','A correção histórica exige sessão individual auditável.');
  const parsed=reconcile.safeParse(await jsonBody(request));
  if(!parsed.success)throw new ApiError(400,'VALIDATION_FAILED','Comando de reconciliação inválido.');
  const c=parsed.data,hash=await fingerprint({actorId:ctx.actorId,command:c});
  const result=await database().transaction(async q=>{
   const saved=await q('INSERT INTO crm_tier1_command_receipts(id,owner_id,request_hash,action) VALUES($1,$2,$3,$4) ON CONFLICT(id) DO NOTHING RETURNING id',[c.key,ctx!.actorId,hash,c.action]);
   if(!saved.rowCount){
    const old=await q('SELECT owner_id,request_hash,result FROM crm_tier1_command_receipts WHERE id=$1',[c.key]);
    if(!old.rowCount||old.rows[0].owner_id!==ctx!.actorId||old.rows[0].request_hash!==hash||!old.rows[0].result)throw new ApiError(409,'IDEMPOTENCY_CONFLICT','Comando com chave diferente.');
    return old.rows[0].result;
   }
   const current=await q('SELECT stage,row_version FROM crm_opportunities WHERE owner_id=$1 AND id=$2 FOR UPDATE',[ctx!.actorId,c.opportunityId]);
   if(!current.rowCount)throw new ApiError(404,'NOT_FOUND','Oportunidade não autorizada.');
   const {stage,row_version}=current.rows[0];
   if(Number(row_version)!==c.expectedVersion)throw new ApiError(409,'VERSION_CONFLICT','Atualize a oportunidade antes de corrigir.');
   const evidence=await q('SELECT crm_verified_document_stage($1,$2) AS stage',[ctx!.actorId,c.opportunityId]);
   const target=evidence.rows[0]?.stage as string|null;
   if(!target)throw new ApiError(409,'EVIDENCE_REQUIRED','Não há documento confirmado para definir o estágio automaticamente.');
   if(stage==='won'&&target==='negotiation')throw new ApiError(409,'NO_DOWNGRADE','A reconciliação não rebaixa uma venda já ganha.');
   if(stage!==target){
    await q('UPDATE crm_opportunities SET stage=$1,row_version=row_version+1,updated_at=now()::text WHERE owner_id=$2 AND id=$3',[target,ctx!.actorId,c.opportunityId]);
    await q('INSERT INTO crm_stage_events(id,owner_id,opportunity_id,prior_stage,next_stage,origin_table,origin_id,actor_id) VALUES($1,$2,$3,$4,$5,$6,$7,$8)',
      [crypto.randomUUID(),ctx!.actorId,c.opportunityId,stage,target,'manual_reconciliation',c.key,ctx!.actorId]);
   }
   const receipt={opportunityId:c.opportunityId,from:stage,to:target,changed:stage!==target,reason:c.reason};
   await q('UPDATE crm_tier1_command_receipts SET result=$1 WHERE id=$2 AND owner_id=$3',[JSON.stringify(receipt),c.key,ctx!.actorId]);
   return receipt;
  });
  return respond({result},ctx,200);
 }catch(error){return failure(error,ctx);}
}
