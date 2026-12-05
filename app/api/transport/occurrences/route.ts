import {z} from 'zod';
import {database} from '../../../../db/raw';
import {ApiError,failure,fingerprint,jsonBody,requestContext,respond,type RequestContext} from '../../../../lib/api/http';
export const dynamic='force-dynamic';
const uuid=z.string().uuid();
const input=z.object({key:uuid,transportId:uuid,expectedVersion:z.number().int().positive(),
 kind:z.enum(['delay','breakdown','safety','route_change','other']),
 severity:z.enum(['low','medium','high','critical']),description:z.string().trim().min(10).max(2000),
 estimatedCostScaled:z.number().int().nonnegative().max(2147483647).default(0)}).strict();
export async function GET(request:Request){
 let ctx:RequestContext|undefined;
 try{
  ctx=requestContext(request);
  const qs=new URL(request.url).searchParams,page=Number(qs.get('page')??'1'),sourceId=qs.get('transportId');
  if(!Number.isSafeInteger(page)||page<1||page>10000||(sourceId!==null&&!uuid.safeParse(sourceId).success)||[...qs.keys()].some(k=>!['page','transportId'].includes(k)))
   throw new ApiError(400,'VALIDATION_FAILED','Página inválida.');
  const result=await database().transaction(async q=>{
   await q('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');
   const bind=sourceId?[ctx!.actorId,sourceId]:[ctx!.actorId];
   const where=sourceId?' AND transport_id=$2':'';
   const n=await q('SELECT COUNT(*)::int n FROM transport_occurrences WHERE owner_id=$1'+where,bind);
   const rows=await q(`SELECT x.id,x.transport_id AS "transportId",t.order_id AS "orderId",
    x.kind,x.severity,x.description,x.estimated_cost_scaled::text AS "estimatedCostScaled",
    x.job_version AS "jobVersion",x.created_at AS "createdAt"
    FROM transport_occurrences x JOIN transport_jobs t ON t.id=x.transport_id AND t.owner_id=x.owner_id
    WHERE x.owner_id=$1${where} ORDER BY x.created_at DESC,x.id DESC LIMIT 25 OFFSET $${bind.length+1}`,[...bind,(page-1)*25]);
   return {items:rows.rows,total:Number(n.rows[0]?.n??0)};
  });
  return respond({...result,pageInfo:{page,pageSize:25,total:result.total,hasMore:page*25<result.total},
   financialEffect:'Estimativa de ocorrência não é custo contabilizado nem lançamento automático.'},ctx);
 }catch(e){return failure(e,ctx);}
}
export async function POST(request:Request){
 let ctx:RequestContext|undefined;
 try{
  ctx=requestContext(request,true);
  const parsed=input.safeParse(await jsonBody(request));
  if(!parsed.success)throw new ApiError(400,'VALIDATION_FAILED','Ocorrência logística inválida.');
  const p=parsed.data,hash=await fingerprint({actor:ctx.actorId,scope:'transport.occurrence',command:p});
  const result=await database().transaction(async q=>{
   await q('SELECT pg_advisory_xact_lock(hashtext($1))',[p.key]);
   const prior=await q('SELECT owner_id,request_hash,result FROM transport_occurrences WHERE id=$1',[p.key]);
   if(prior.rowCount){
    const r=prior.rows[0];if(r.owner_id!==ctx!.actorId||r.request_hash!==hash)
     throw new ApiError(409,'IDEMPOTENCY_CONFLICT','Chave de ocorrência reutilizada.');
    return {...(typeof r.result==='string'?JSON.parse(r.result):r.result),replayed:true};
   }
   const job=await q('SELECT status,row_version FROM transport_jobs WHERE id=$1 AND owner_id=$2 FOR UPDATE',
      [p.transportId,ctx!.actorId]);
   if(!job.rowCount)throw new ApiError(404,'NOT_FOUND','Transporte indisponível.');
   if(Number(job.rows[0].row_version)!==p.expectedVersion)
    throw new ApiError(409,'VERSION_CONFLICT','Transporte alterado.');
   if(!['scheduled','in_transit','completed'].includes(String(job.rows[0].status)))
    throw new ApiError(409,'INVALID_STATE','Não é possível registrar ocorrência em transporte cancelado.');
   const receipt={ok:true,resource:{type:'transportOccurrence',id:p.key,transportId:p.transportId,
    kind:p.kind,severity:p.severity}};
   await q(`INSERT INTO transport_occurrences(id,owner_id,transport_id,kind,severity,description,
     estimated_cost_scaled,job_version,actor_id,request_hash,result,correlation_id,created_at)
     VALUES($1,$2,$3,$4,$5,$6,$7,$8,$2,$9,$10,$11,now())`,
     [p.key,ctx!.actorId,p.transportId,p.kind,p.severity,p.description,p.estimatedCostScaled,
      p.expectedVersion,hash,JSON.stringify(receipt),ctx!.correlationId]);
   return receipt;
  });
  return respond(result,ctx,result.replayed?200:201);
 }catch(e){return failure(e,ctx);}
}
