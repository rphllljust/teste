import {z} from 'zod';
import {database} from '../../../../db/raw';
import {ApiError,failure,requestContext,respond,type RequestContext} from '../../../../lib/api/http';
export const dynamic='force-dynamic';
// Operational evidence is read from its native authoritative rows; no synthetic
// invoices, GL postings, or statuses are inferred by this cross-domain projection.
export async function GET(request:Request){
 let ctx:RequestContext|undefined;
 try{
  ctx=requestContext(request);
  const qs=new URL(request.url).searchParams;
  const page=Number(qs.get('page')??'1'),orderId=qs.get('orderId');
  if(!Number.isSafeInteger(page)||page<1||page>10000||
   (orderId!==null&&!z.string().uuid().safeParse(orderId).success)||
   [...qs.keys()].some(k=>!['page','orderId'].includes(k)))
   throw new ApiError(400,'VALIDATION_FAILED','Filtros transacionais inválidos.');
  const result=await database().transaction(async q=>{
   await q('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');
   const filter=orderId?' AND o.id=$2':'',params=orderId?[ctx!.actorId,orderId]:[ctx!.actorId];
   const count=await q('SELECT COUNT(*)::int n FROM service_orders o WHERE o.owner_id=$1'+filter,params);
   const rows=await q(`SELECT o.id,o.title,o.status,o.contract_id AS "contractId",
     g.state AS "planningGate",
     (SELECT COUNT(*)::int FROM enterprise_os_work_packages w WHERE w.owner_id=o.owner_id AND w.order_id=o.id) AS "workPackages",
     (SELECT COUNT(*)::int FROM execution_entries e WHERE e.order_id=o.id AND e.kind='report'
       AND NOT EXISTS (SELECT 1 FROM execution_entries rev WHERE rev.reverses_id=e.id)) AS "executionEntries",
     (SELECT COUNT(*)::int FROM rental_jobs r WHERE r.owner_id=o.owner_id AND r.order_id=o.id) AS "rentals",
     (SELECT COUNT(*)::int FROM rental_inspections x JOIN rental_jobs r ON r.id=x.rental_id
       WHERE r.owner_id=o.owner_id AND r.order_id=o.id) AS "rentalInspections",
     (SELECT COUNT(*)::int FROM transport_jobs t WHERE t.owner_id=o.owner_id AND t.order_id=o.id) AS "transports",
     (SELECT COUNT(*)::int FROM transport_occurrences x JOIN transport_jobs t ON t.id=x.transport_id
       WHERE t.owner_id=o.owner_id AND t.order_id=o.id) AS "transportOccurrences",
     (SELECT COUNT(*)::int FROM purchase_requisitions p WHERE p.owner_id=o.owner_id
       AND p.service_order_id=o.id) AS "requisitions",
     (SELECT COUNT(*)::int FROM measurements m WHERE m.order_id=o.id AND m.status<>'cancelled') AS "measurements",
     (SELECT COUNT(*)::int FROM invoices i WHERE i.order_id=o.id) AS "invoices",
     (SELECT COALESCE(SUM(CASE WHEN c.kind='allocate' THEN c.amount_scaled ELSE -c.amount_scaled END),0)::text
       FROM accounting_operational_costs c WHERE c.owner_id=o.owner_id AND c.order_id=o.id) AS "allocatedOperationalCostScaled"
     FROM service_orders o LEFT JOIN enterprise_os_execution_gates g
      ON g.order_id=o.id AND g.owner_id=o.owner_id
     WHERE o.owner_id=$1`+filter+` ORDER BY o.created_at DESC,o.id DESC LIMIT 25 OFFSET $${params.length+1}`,
     [...params,(page-1)*25]);
   return {items:rows.rows,total:Number(count.rows[0]?.n??0)};
  });
  return respond({...result,pageInfo:{page,pageSize:25,total:result.total,hasMore:page*25<result.total},
   scope:'Actual persisted OS, execution, assets, procurement, billing and cost provenance'},ctx);
 }catch(e){return failure(e,ctx);}
}
