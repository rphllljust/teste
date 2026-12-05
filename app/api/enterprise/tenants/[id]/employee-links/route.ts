import {z} from 'zod';
import {database} from '../../../../../../db/raw';
import {ApiError,failure,jsonBody,requestContext,respond,type RequestContext} from '../../../../../../lib/api/http';
import {isVerifiedOwner,linkEmployee,linkEmployeeProfessional,memberRole} from '../../../../../../lib/application/service-needs';

export const dynamic='force-dynamic';
type Route={params:Promise<{id:string}>};
async function tenantId(route:Route){
 const id=(await route.params).id;
 if(!z.string().uuid().safeParse(id).success)throw new ApiError(400,'VALIDATION_FAILED','Empresa inválida.');
 return id;
}

/** Read-only, owner-scoped candidates; never exposes password hashes or unrelated tenants. */
export async function GET(request:Request,route:Route){
 let ctx:RequestContext|undefined;
 try{
  ctx=requestContext(request);
  const id=await tenantId(route);
  const candidates=await database().transaction(async q=>{
   await memberRole(q,id,ctx!.actorId);
   if(!await isVerifiedOwner(q,id,ctx!.actorId))
    throw new ApiError(403,'FORBIDDEN','Somente controladores verificados administram vínculos.');
   const [employees,professionals]=await Promise.all([
    q(`SELECT m.actor_id AS "actorId",a.login_handle AS "loginHandle",
     l.professional_id AS "professionalId"
     FROM enterprise_tenant_memberships m
     JOIN cisne_login_accounts a ON a.actor_id=m.actor_id AND a.enabled=true
     LEFT JOIN svc_employee_links l ON l.tenant_id=m.tenant_id AND l.employee_actor_id=m.actor_id
     WHERE m.tenant_id=$1 AND m.role='operator' AND m.status='active'
     ORDER BY a.login_handle,m.actor_id LIMIT 101`,[id]),
    q(`SELECT p.id,p.name,p.registration,d.owner_key AS "ownerKey"
     FROM professionals p
     JOIN cisne_erp_owner_declarations d ON d.identity_actor_id=p.owner_id AND d.identity_state='verified'
     JOIN enterprise_tenant_memberships m ON m.actor_id=p.owner_id AND m.tenant_id=$1
       AND m.role='owner' AND m.status='active'
     WHERE p.status='active' ORDER BY p.name,p.id LIMIT 101`,[id]),
   ]);
   return {employees:employees.rows.slice(0,100),professionals:professionals.rows.slice(0,100),
    truncated:employees.rows.length>100||professionals.rows.length>100};
  });
  return respond(candidates,ctx);
 }catch(e){return failure(e,ctx);}
}

export async function POST(request:Request,route:Route){
 let ctx:RequestContext|undefined;
 try{
  ctx=requestContext(request,true);
  const id=await tenantId(route);
  const p=linkEmployee.safeParse(await jsonBody(request));
  if(!p.success)throw new ApiError(400,'VALIDATION_FAILED','Dados do vínculo inválidos.');
  const result=await database().transaction(q=>linkEmployeeProfessional(q,{tenantId:id,actorId:ctx!.actorId,correlationId:ctx!.correlationId},p.data));
  return respond(result,ctx,result.replayed?200:201);
 }catch(e){return failure(e,ctx);}
}
