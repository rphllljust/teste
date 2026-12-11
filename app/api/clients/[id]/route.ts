import {z} from 'zod';
import {database} from '../../../../db/raw';
import {projectClient,type ClientRow} from '../../../../lib/domain/clients';
import {ApiError,failure,requestContext,respond,type RequestContext} from '../../../../lib/api/http';

export const dynamic='force-dynamic';
type RouteContext={params:Promise<{id:string}>};
export async function GET(request:Request,{params}:RouteContext){
  let context:RequestContext|undefined;
  try{
    context=requestContext(request);
    const {id}=await params;
    if(!z.string().uuid().safeParse(id).success)
      throw new ApiError(400,'VALIDATION_FAILED','Identificador de cliente inválido.');
    // Preserve the production owner-scoped policy. In the isolated S28 HML,
    // two separately verified, active co-owners of the SAME active tenant
    // may read a client's projection. This never authorizes mutations and
    // never authorizes a member of a different tenant.
    let row=await database().prepare('SELECT * FROM clients WHERE id=? AND owner_id=?')
      .bind(id,context.actorId).first<ClientRow>();
    const coownerReadAllowed=process.env.RAILWAY_ENVIRONMENT_NAME==='homologation'&&
      process.env.CISNE_HML_RELEASE_CHANNEL==='superlote28';
    if(!row&&coownerReadAllowed){
      row=await database().prepare(`
        SELECT c.* FROM clients c WHERE c.id=?
          AND EXISTS(
            SELECT 1 FROM enterprise_tenant_memberships viewer
            JOIN enterprise_tenant_memberships owner_member
              ON owner_member.tenant_id=viewer.tenant_id
              AND owner_member.actor_id=c.owner_id
              AND owner_member.role='owner' AND owner_member.status='active'
            JOIN enterprise_tenants t
              ON t.id=viewer.tenant_id AND t.status='active'
            JOIN cisne_erp_owner_declarations viewer_decl
              ON viewer_decl.identity_actor_id=viewer.actor_id
              AND viewer_decl.identity_state='verified'
            JOIN cisne_erp_owner_declarations owner_decl
              ON owner_decl.identity_actor_id=owner_member.actor_id
              AND owner_decl.identity_state='verified'
            WHERE viewer.actor_id=?
              AND viewer.role='owner' AND viewer.status='active'
          )`).bind(id,context.actorId).first<ClientRow>();
    }
    if(!row)throw new ApiError(404,'NOT_FOUND','Cliente não encontrado.');
    const [relations,history]=await Promise.all([
      database().prepare('SELECT count(*)::int AS total FROM service_orders WHERE client_id=? AND owner_id=?')
        .bind(id,row.owner_id).first<{total:number}>(),
      database().prepare(`SELECT command,created_at AS "createdAt" FROM business_commands
        WHERE entity_type='client' AND entity_id=? AND actor_id=?
        ORDER BY created_at DESC LIMIT 20`)
        .bind(id,context.actorId).all<{command:string;createdAt:string}>(),
    ]);
    return respond({projection:{...projectClient(row),
      related:{orders:{total:relations?.total??0}},
      history:history.results,warnings:[],
    }},context);
  }catch(err){return failure(err,context);}
}
