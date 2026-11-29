import {database} from '../../../../../db/raw';
import {failure,requestContext,respond,type RequestContext} from '../../../../../lib/api/http';

export const dynamic='force-dynamic';
export async function GET(request:Request){
 let ctx:RequestContext|undefined;
 try{
  ctx=requestContext(request);
  const db=database();
  const [funnel,source,loss,risk,activity,targets,mapping]=await Promise.all([
   db.prepare("SELECT stage,count(*)::int AS count,coalesce(sum(amount_cents),0)::text AS \"valueCents\",coalesce(sum((amount_cents::numeric*CASE WHEN stage='won' THEN 10000 WHEN stage='lost' THEN 0 ELSE coalesce(probability_bp,CASE stage WHEN 'discovery' THEN 1000 WHEN 'proposal' THEN 3000 ELSE 5000 END) END)/10000),0)::bigint::text AS \"weightedCents\" FROM crm_opportunities WHERE owner_id=? GROUP BY stage ORDER BY stage").bind(ctx.actorId).all(),
   db.prepare("SELECT l.source,count(*)::int AS opportunities,count(*) FILTER(WHERE o.stage='won')::int AS won,count(*) FILTER(WHERE o.stage='lost')::int AS lost FROM crm_opportunities o JOIN crm_leads l ON l.id=o.lead_id AND l.owner_id=o.owner_id WHERE o.owner_id=? GROUP BY l.source ORDER BY opportunities DESC,l.source").bind(ctx.actorId).all(),
   db.prepare("SELECT l.reason_code AS \"reasonCode\",r.label,count(*)::int AS count,coalesce(sum(o.amount_cents),0)::text AS \"lostCents\" FROM crm_opportunity_losses l JOIN crm_opportunities o ON o.id=l.opportunity_id AND o.owner_id=l.owner_id JOIN crm_lost_reason_codes r ON r.code=l.reason_code WHERE l.owner_id=? AND o.stage='lost' GROUP BY l.reason_code,r.label ORDER BY count DESC").bind(ctx.actorId).all(),
   db.prepare("SELECT o.id,o.title,o.stage,o.amount_cents::text AS \"amountCents\",o.updated_at AS \"lastStageAt\",(now()::date-left(o.updated_at,10)::date)::int AS \"daysSinceStageUpdate\", NOT EXISTS(SELECT 1 FROM crm_sales_activities a WHERE a.owner_id=o.owner_id AND a.opportunity_id=o.id) AS \"withoutActivity\", EXISTS(SELECT 1 FROM crm_followup_queue f JOIN crm_sales_activities a ON a.id=f.activity_id AND a.owner_id=f.owner_id WHERE f.owner_id=o.owner_id AND a.opportunity_id=o.id AND f.state='scheduled' AND f.due_at<now()) AS \"overdueFollowup\" FROM crm_opportunities o WHERE o.owner_id=? AND o.stage NOT IN ('won','lost') ORDER BY o.updated_at ASC LIMIT 100").bind(ctx.actorId).all(),
   db.prepare("SELECT count(*)::int AS total,count(*) FILTER(WHERE state='scheduled' AND due_at<now())::int AS overdue FROM crm_followup_queue WHERE owner_id=?").bind(ctx.actorId).first(),
   db.prepare("SELECT t.id,t.scope,t.period_start AS \"periodStart\",t.target_cents::text AS \"targetCents\",t.seller_actor_id AS \"sellerActorId\",d.label AS \"dimensionLabel\" FROM crm_sales_targets t LEFT JOIN crm_sales_dimensions d ON d.id=t.dimension_id AND d.owner_id=t.owner_id WHERE t.owner_id=? ORDER BY t.period_start DESC LIMIT 100").bind(ctx.actorId).all(),
   db.prepare("SELECT count(*)::int AS mapped,count(*) FILTER(WHERE active=true AND verified_at IS NOT NULL)::int AS verified,count(*) FILTER(WHERE active=false OR verified_at IS NULL)::int AS pending FROM nextcrm_erp_client_account_mappings WHERE erp_owner_id=?").bind(ctx.actorId).first(),
  ]);
  const stages=funnel.results as Array<{stage:string;count:number}>;
  const won=stages.find(x=>x.stage==='won')?.count??0,lost=stages.find(x=>x.stage==='lost')?.count??0;
  const riskRows=risk.results.map((x)=>({...x,riskSignals:[
   ...(Number(x.daysSinceStageUpdate)>=14?['aging_14_days']:[]),
   ...(x.withoutActivity?['no_activity']:[]),
   ...(x.overdueFollowup?['overdue_followup']:[]),
  ]}));
  return respond({funnel:funnel.results,wonRateClosedPercent:won+lost>0?Math.round(10000*won/(won+lost))/100:null,
   winRateDenominator:'closed_won_or_lost_only',byLeadSource:source.results,lostReasons:loss.results,
   risks:riskRows,activity:activity??{total:0,overdue:0},targets:targets.results,
   nextcrmMapping:mapping??{mapped:0,verified:0,pending:0},
   dataLimit:{opportunities:100},projectionsOnly:true},ctx);
 }catch(e){return failure(e,ctx);}
}
