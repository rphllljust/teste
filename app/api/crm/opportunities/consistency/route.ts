import {z} from 'zod';
import {database} from '../../../../../db/raw';
import {ApiError,failure,requestContext,respond,type RequestContext} from '../../../../../lib/api/http';

export const dynamic='force-dynamic';
const filter=z.object({page:z.coerce.number().int().min(1).max(10000).default(1)}).strict();
/** Non-mutating, tenant-scoped CRM commercial-consistency worklist.
 * The report does not retroactively rewrite historical opportunities.
 */
export async function GET(request:Request){
 let ctx:RequestContext|undefined;
 try{
  ctx=requestContext(request);
  const parsed=filter.safeParse(Object.fromEntries(new URL(request.url).searchParams));
  if(!parsed.success)throw new ApiError(400,'VALIDATION_FAILED','Página comercial inválida.');
  const page=parsed.data.page;
  const sql=`SELECT o.id,o.title,o.stage,o.row_version AS "rowVersion",
    p.id AS "proposalId",p.status AS "proposalStatus",
    EXISTS(SELECT 1 FROM contracts c WHERE c.owner_id=o.owner_id
      AND c.proposal_id=p.id AND c.status IN ('active','closed')) AS "committedContract"
    FROM crm_opportunities o
    LEFT JOIN crm_opportunity_proposals link
      ON link.owner_id=o.owner_id AND link.opportunity_id=o.id
    LEFT JOIN proposals p ON p.owner_id=link.owner_id AND p.id=link.proposal_id
    WHERE o.owner_id=?
    ORDER BY o.updated_at DESC,o.id DESC LIMIT 51 OFFSET ?`;
  const result=await database().prepare(sql).bind(ctx.actorId,(page-1)*50)
    .all<{id:string;title:string;stage:string;rowVersion:number;proposalId:string|null;proposalStatus:string|null;committedContract:boolean}>();
  const rows=result.results.slice(0,50).map(row=>{
   const accepted=row.proposalStatus==='accepted',commitment=accepted||row.committedContract;
   const findings:string[]=[];
   if(row.stage==='lost'&&commitment)findings.push('CRM_LOST_WITH_COMMITMENT');
   if(row.committedContract&&row.stage!=='won')findings.push('CRM_DOCUMENT_STAGE_DIVERGENCE');
   if(row.stage==='won'&&!commitment)findings.push('CRM_WON_WITHOUT_COMMITMENT');
   return {...row,findings,needsReview:findings.length>0};
  });
  return respond({items:rows,pageInfo:{page,pageSize:50,hasMore:result.results.length>50},
   scope:'authenticated_owner',readOnly:true,
   warning:'Divergências exigem correção por comandos comerciais autorizados; nenhum estágio é alterado por esta consulta.',
   generatedAt:new Date().toISOString()},ctx);
 }catch(e){return failure(e,ctx);}
}
