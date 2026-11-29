import {z} from 'zod';
import {database} from '../../../../../../../../db/raw';
import {ApiError,failure,requestContext,respond,type RequestContext} from '../../../../../../../../lib/api/http';
import {memberRole,type Query} from '../../../../../../../../lib/application/service-needs';

export const dynamic='force-dynamic';
const uuid=z.string().uuid();
const input=z.object({page:z.coerce.number().int().min(1).max(10000).default(1),
 pageSize:z.coerce.number().int().refine(n=>[10,25,50].includes(n)).default(25),
 state:z.enum(['all','unviewed','unreceived','executing','review_pending']).default('all'),
}).strict();
async function roster(q:Query,tenant:string,actor:string,request:Request){
 const role=await memberRole(q,tenant,actor);
 if(!['owner','admin','auditor'].includes(role))
  throw new ApiError(403,'FORBIDDEN','Distribuição de trabalho restrita aos controladores.');
 const parsed=input.safeParse(Object.fromEntries(new URL(request.url).searchParams));
 if(!parsed.success)throw new ApiError(400,'VALIDATION_FAILED','Filtro de atribuições inválido.');
 const p=parsed.data;
 const conditions=["a.tenant_id=$1"];
 if(p.state==='unviewed')conditions.push("NOT EXISTS(SELECT 1 FROM svc_inbox_events e WHERE e.assignment_id=a.id AND e.event='viewed')");
 if(p.state==='unreceived')conditions.push("NOT EXISTS(SELECT 1 FROM svc_inbox_events e WHERE e.assignment_id=a.id AND e.event='received')");
 if(p.state==='executing')conditions.push("n.status='executing'");
 if(p.state==='review_pending')conditions.push("n.status='review_pending'");
 const from=" FROM svc_assignments a JOIN svc_needs n ON n.id=a.need_id AND n.tenant_id=a.tenant_id"+
   " JOIN svc_employee_links el ON el.employee_actor_id=a.employee_actor_id AND el.tenant_id=a.tenant_id"+
   " LEFT JOIN enterprise_tenant_memberships member ON member.tenant_id=a.tenant_id AND member.actor_id=a.employee_actor_id"+
   " LEFT JOIN cisne_login_accounts account ON account.actor_id=a.employee_actor_id"+
   " WHERE "+conditions.join(' AND ');
 const count=await q('SELECT count(*)::int AS n'+from,[tenant]);
 const offset=(p.page-1)*p.pageSize;
 const rows=await q(
  'SELECT a.id AS "assignmentId",a.need_id AS "needId",a.employee_actor_id AS "employeeActorId",'+
  'el.professional_id AS "professionalId",n.order_id AS "orderId",n.client_name AS "clientName",'+
  'n.status,n.priority,n.requested_date AS "requestedDate",a.created_at AS "assignedAt",'+
  'member.role AS "tenantRole",member.status AS "membershipStatus",'+
  'COALESCE(account.enabled,false) AS "personalAccountEnabled",'+
  "(SELECT max(e.created_at) FROM svc_inbox_events e WHERE e.assignment_id=a.id AND e.event='viewed') AS \"viewedAt\","+
  "(SELECT max(e.created_at) FROM svc_inbox_events e WHERE e.assignment_id=a.id AND e.event='received') AS \"receivedAt\","+
  "(SELECT max(e.occurred_at) FROM svc_field_time_events e WHERE e.assignment_id=a.id AND e.kind='start') AS \"fieldStartedAt\","+
  "(SELECT count(*)::int FROM svc_work_reports r WHERE r.assignment_id=a.id) AS \"reportsSubmitted\""+
  from+' ORDER BY a.created_at DESC,a.id DESC LIMIT $2 OFFSET $3',
  [tenant,p.pageSize,offset],
 );
 const personalMode=process.env.RAILWAY_ENVIRONMENT_NAME==='staging'&&process.env.CISNE_STAGING_AUTH_MODE==='individual';
 const items=rows.rows.map(row=>({
  ...row,
  // A database login record alone does not prove a session was issued.
  individualIdentityProvisioned:row.personalAccountEnabled===true&&row.membershipStatus==='active',
  stagingPersonalModeEnabled:personalMode,
  workStatus:row.membershipStatus!=='active'?'membership_inactive':
    !row.viewedAt?'awaiting_view':!row.receivedAt?'awaiting_receipt':
    row.status==='review_pending'?'awaiting_supervisor':row.status==='executing'?'in_execution':
    row.status==='completed'?'completed':'ready_for_work',
 }));
 return {items,pageInfo:{page:p.page,pageSize:p.pageSize,total:Number(count.rows[0]?.n??0),
   hasMore:offset+items.length<Number(count.rows[0]?.n??0)},
  mode:process.env.RAILWAY_ENVIRONMENT_NAME==='staging'?(personalMode?'individual':'shared'):'production_or_test',
  segregationVerified:false,
  note:'Identidades, confirmação e execução são etapas distintas. O gestor não pode simular o recebimento do empregado.'};
}
export async function GET(request:Request,route:{params:Promise<{id:string}>}){
 let ctx:RequestContext|undefined;
 try{
  ctx=requestContext(request);
  const tenant=(await route.params).id;
  if(!uuid.safeParse(tenant).success)throw new ApiError(400,'VALIDATION_FAILED','Empresa inválida.');
  const result=await database().transaction(q=>roster(q,tenant,ctx!.actorId,request));
  return respond(result,ctx);
 }catch(e){return failure(e,ctx);}
}
