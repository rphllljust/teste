import {databasePool} from '../../../../../db/raw';
import {requestContext,respond,failure,type RequestContext} from '../../../../../lib/api/http';
export const dynamic='force-dynamic';

/** Company/actor-scoped operational counters, exclusively from committed events.
 * No user, email, document, credential or CRM contact data is ever returned.
 */
export async function GET(request:Request){
 let ctx:RequestContext|undefined;
 try{
  ctx=requestContext(request);
  const r=await databasePool().query(`
    WITH latest AS(
      SELECT DISTINCT ON (o.erp_client_id)
        o.erp_client_id,o.status,o.processed_at
      FROM nextcrm_erp_sync_outbox o
      JOIN clients c ON c.id=o.erp_client_id AND c.owner_id=o.erp_owner_id
      WHERE o.erp_owner_id=$1
      ORDER BY o.erp_client_id,o.occurred_at DESC,o.id DESC
    )
    SELECT count(*)::int AS total,
       count(*) FILTER (WHERE status='pending')::int AS pending,
       count(*) FILTER (WHERE status='processing')::int AS processing,
       count(*) FILTER (WHERE status='completed')::int AS completed,
       count(*) FILTER (WHERE status='blocked')::int AS blocked,
       count(*) FILTER (WHERE status='dead')::int AS dead,
       max(processed_at) AS "lastProcessedAt"
    FROM latest`,[ctx.actorId]);
  const c=r.rows[0];
  return respond({scope:'authorized-erp-actor',
   counts:{total:c.total,pending:c.pending,processing:c.processing,
    completed:c.completed,blocked:c.blocked,dead:c.dead},
   lastProcessedAt:c.lastProcessedAt},ctx);
 }catch(e){return failure(e,ctx);}
}
