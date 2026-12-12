import {ApiError} from '../api/http';
import {memberRole,type Query} from './service-needs';

type Context={tenantId:string;actorId:string};
type Options={page:number;pageSize:number};

/**
 * Read-only controller view. It deliberately does not grant access to the
 * employee's personal inbox or allow anyone to acknowledge work on their behalf.
 * Every relation is scoped by tenant_id; no prices, contracts or accounting
 * data leave this endpoint.
 */
export async function getServiceAssignmentMonitor(q:Query,c:Context,options:Options){
 const role=await memberRole(q,c.tenantId,c.actorId,false);
 if(!['owner','admin'].includes(role))
  throw new ApiError(403,'FORBIDDEN','Somente a gestão empresarial acompanha atribuições.');
 const overview=await q(`SELECT
  count(*)::int AS total,
  count(*) FILTER (WHERE a.id IS NULL)::int AS "unassigned",
  count(*) FILTER (WHERE a.id IS NOT NULL AND NOT EXISTS (
   SELECT 1 FROM svc_inbox_events e
   WHERE e.tenant_id=n.tenant_id AND e.assignment_id=a.id AND e.event='received'
  ))::int AS "awaitingReceipt"
  FROM svc_needs n
  LEFT JOIN svc_assignments a ON a.tenant_id=n.tenant_id AND a.need_id=n.id
  WHERE n.tenant_id=$1 AND (a.id IS NOT NULL OR n.status='released')`,[c.tenantId]);
 const total=Number(overview.rows[0]?.total??0);
 const rows=await q(`SELECT
  n.id AS "needId",n.order_id AS "orderId",n.client_name AS "clientName",
  n.service_description AS "serviceDescription",n.status,n.priority,
  n.requested_date AS "requestedDate",
  a.id AS "assignmentId",a.created_at AS "assignedAt",
  acc.login_handle AS "operatorLogin",
  (m.actor_id IS NOT NULL AND acc.actor_id IS NOT NULL AND acc.enabled=true
   AND l.employee_actor_id IS NOT NULL AND p.id IS NOT NULL) AS "operatorEligible",
  EXISTS(SELECT 1 FROM svc_inbox_events ev WHERE ev.tenant_id=n.tenant_id
    AND ev.assignment_id=a.id AND ev.event='viewed') AS viewed,
  EXISTS(SELECT 1 FROM svc_inbox_events ev WHERE ev.tenant_id=n.tenant_id
    AND ev.assignment_id=a.id AND ev.event='received') AS received
  FROM svc_needs n
  LEFT JOIN svc_assignments a ON a.tenant_id=n.tenant_id AND a.need_id=n.id
  LEFT JOIN enterprise_tenant_memberships m ON m.tenant_id=n.tenant_id
    AND m.actor_id=a.employee_actor_id AND m.role='operator' AND m.status='active'
  LEFT JOIN cisne_login_accounts acc ON acc.actor_id=a.employee_actor_id
  LEFT JOIN svc_employee_links l ON l.tenant_id=n.tenant_id
    AND l.employee_actor_id=a.employee_actor_id
  LEFT JOIN professionals p ON p.id=l.professional_id AND p.status='active'
  WHERE n.tenant_id=$1 AND (a.id IS NOT NULL OR n.status='released')
  ORDER BY CASE WHEN a.id IS NULL THEN 0 ELSE 1 END,n.requested_date,n.id,a.id
  LIMIT $2 OFFSET $3`,[c.tenantId,options.pageSize,(options.page-1)*options.pageSize]);
 return {items:rows.rows,summary:{
  total,unassigned:Number(overview.rows[0]?.unassigned??0),
  awaitingReceipt:Number(overview.rows[0]?.awaitingReceipt??0)},
  pageInfo:{page:options.page,pageSize:options.pageSize,total,
   hasMore:options.page*options.pageSize<total}};
}
