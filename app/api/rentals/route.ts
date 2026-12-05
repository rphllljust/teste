import {z} from 'zod';
import {database} from '../../../db/raw';
import {ApiError,failure,fingerprint,jsonBody,requestContext,respond,type RequestContext} from '../../../lib/api/http';

export const dynamic='force-dynamic';
const uuid=z.string().uuid(),v=z.number().int().positive(),meter=z.number().int().nonnegative().max(1_000_000_000_000);
const input=z.discriminatedUnion('action',[
 z.object({action:z.literal('reserve'),key:uuid,id:uuid,allocationId:uuid,contractId:uuid,orderId:uuid,assetId:uuid,
  startsAt:z.string().datetime({offset:true}),endsAt:z.string().datetime({offset:true}),
  hourlyRateScaled:z.number().int().positive().max(1_000_000_000)}).strict(),
 z.object({action:z.literal('deliver'),key:uuid,id:uuid,expectedVersion:v,meterMilli:meter}).strict(),
 z.object({action:z.literal('return'),key:uuid,id:uuid,expectedVersion:v,meterMilli:meter}).strict(),
 z.object({action:z.literal('cancel'),key:uuid,id:uuid,expectedVersion:v}).strict(),
]);
const stored=(v:unknown)=>typeof v==='string'?JSON.parse(v):v;

export async function GET(request:Request){
 let ctx:RequestContext|undefined;
 try{
  ctx=requestContext(request);
  const qs=new URL(request.url).searchParams;
  const pageRaw=qs.get('page')??'1';
  if(qs.size>1||(qs.size===1&&!qs.has('page'))||!/^[1-9][0-9]{0,3}$/.test(pageRaw))
   throw new ApiError(400,'VALIDATION_FAILED','Página inválida.');
  const page=Number(pageRaw);
  const results=await database().transaction(async q=>{
   await q('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');
   const count=await q('SELECT COUNT(*)::int AS n FROM rental_jobs WHERE owner_id=$1',[ctx!.actorId]);
   const rows=await q(`SELECT r.id,r.contract_id AS "contractId",r.order_id AS "orderId",
    r.asset_id AS "assetId",r.allocation_id AS "allocationId",r.starts_at AS "startsAt",
    r.ends_at AS "endsAt",r.status,r.row_version AS "rowVersion",
    r.hourly_rate_scaled AS "hourlyRateScaled",r.delivery_meter_milli::text AS "deliveryMeterMilli",
    r.return_meter_milli::text AS "returnMeterMilli",r.delivery_at AS "deliveryAt",
    r.return_at AS "returnAt",r.execution_entry_id AS "executionEntryId",r.created_at AS "createdAt"
    FROM rental_jobs r WHERE r.owner_id=$1 ORDER BY r.created_at DESC,r.id DESC LIMIT 25 OFFSET $2`,
    [ctx!.actorId,(page-1)*25]);
   return {items:rows.rows,total:Number(count.rows[0]?.n??0)};
  });
  return respond({...results,pageInfo:{page,pageSize:25,total:results.total,hasMore:page*25<results.total},
   billing:'A devolução cria apontamento real da OS; medição, aceite e faturamento permanecem comandos próprios.'},ctx);
 }catch(e){return failure(e,ctx);}
}
export async function POST(request:Request){
 let ctx:RequestContext|undefined;
 try{
  ctx=requestContext(request,true);
  const parsed=input.safeParse(await jsonBody(request));
  if(!parsed.success)throw new ApiError(400,'VALIDATION_FAILED','Comando de locação inválido.');
  const p=parsed.data;
  const hash=await fingerprint({actor:ctx.actorId,scope:'rental.lifecycle',payload:p});
  const result=await database().transaction(async q=>{
   await q('SELECT pg_advisory_xact_lock(hashtext($1))',[p.key]);
   const prior=await q('SELECT actor_id,request_hash,result FROM rental_job_events WHERE id=$1',[p.key]);
   if(prior.rowCount){
    const v=prior.rows[0];
    if(v.actor_id!==ctx!.actorId||v.request_hash!==hash)throw new ApiError(409,'IDEMPOTENCY_CONFLICT','Comando já utilizado.');
    return {...stored(v.result),replayed:true};
   }
   const now=new Date().toISOString();
   let allocationId:string,orderId:string,receipt:Record<string,unknown>;
   if(p.action==='reserve'){
    if(new Date(p.endsAt)<=new Date(p.startsAt))
     throw new ApiError(400,'VALIDATION_FAILED','Período de locação inválido.');
    const o=await q('SELECT id,status,contract_id FROM service_orders WHERE id=$1 AND owner_id=$2 FOR UPDATE',[p.orderId,ctx!.actorId]);
    if(!o.rowCount)throw new ApiError(404,'NOT_FOUND','OS inexistente.');
    if(!['authorized','executing'].includes(String(o.rows[0].status))||o.rows[0].contract_id!==p.contractId)
     throw new ApiError(409,'INVALID_SOURCE','OS não está liberada ou vinculada ao contrato informado.');
    const contract=await q("SELECT id FROM contracts WHERE id=$1 AND owner_id=$2 AND status='active' AND signed_reference IS NOT NULL FOR SHARE",[p.contractId,ctx!.actorId]);
    if(!contract.rowCount)throw new ApiError(409,'INVALID_SOURCE','Contrato sem assinatura ativa.');
    const asset=await q("SELECT id FROM assets WHERE id=$1 AND owner_id=$2 AND status='active' AND kind IN ('vehicle','equipment') FOR UPDATE",[p.assetId,ctx!.actorId]);
    if(!asset.rowCount)throw new ApiError(409,'RESOURCE_UNAVAILABLE','Equipamento não disponível.');
    const existing=await q('SELECT id FROM rental_jobs WHERE id=$1',[p.id]);
    if(existing.rowCount)throw new ApiError(409,'IDEMPOTENCY_CONFLICT','Identificador de locação reutilizado.');
    const overlap=await q(`SELECT id FROM resource_allocations WHERE owner_id=$1 AND resource_type='asset' AND resource_id=$2
      AND status='active' AND starts_at<$4::timestamptz AND ends_at>$3::timestamptz LIMIT 1 FOR UPDATE`,
      [ctx!.actorId,p.assetId,p.startsAt,p.endsAt]);
    if(overlap.rowCount)throw new ApiError(409,'SCHEDULE_CONFLICT','Ativo reservado no período.');
    const allocationHash=await fingerprint({owner:ctx!.actorId,rental:p.id,allocation:p.allocationId});
    const initial={ok:true,resource:{type:'resourceAllocation',id:p.allocationId,rowVersion:1}};
    await q(`INSERT INTO resource_allocations(id,owner_id,order_id,resource_type,resource_id,starts_at,ends_at,
      actor_id,request_hash,correlation_id,created_at)
      VALUES($1,$2,$3,'asset',$4,$5,$6,$2,$7,$8,$9)`,
      [p.allocationId,ctx!.actorId,p.orderId,p.assetId,p.startsAt,p.endsAt,allocationHash,ctx!.correlationId,now]);
    await q(`INSERT INTO resource_allocation_events(id,allocation_id,owner_id,command,version,actor_id,request_hash,result,correlation_id,created_at)
      VALUES($1,$1,$2,'allocate',1,$2,$3,$4,$5,$6)`,
      [p.allocationId,ctx!.actorId,allocationHash,JSON.stringify(initial),ctx!.correlationId,now]);
    await q(`INSERT INTO rental_jobs(id,owner_id,contract_id,order_id,asset_id,allocation_id,starts_at,ends_at,hourly_rate_scaled,created_at,updated_at)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$10)`,
      [p.id,ctx!.actorId,p.contractId,p.orderId,p.assetId,p.allocationId,p.startsAt,p.endsAt,p.hourlyRateScaled,now]);
    orderId=p.orderId;allocationId=p.allocationId;
    receipt={ok:true,resource:{type:'rentalJob',id:p.id,rowVersion:1,status:'reserved'},allocationId};
   }else{
    const rented=await q('SELECT * FROM rental_jobs WHERE id=$1 AND owner_id=$2 FOR UPDATE',[p.id,ctx!.actorId]);
    if(!rented.rowCount)throw new ApiError(404,'NOT_FOUND','Locação não encontrada.');
    const job=rented.rows[0],version=Number(job.row_version);
    if(version!==p.expectedVersion)throw new ApiError(409,'VERSION_CONFLICT','Locação alterada.');
    const o=await q('SELECT id,status FROM service_orders WHERE id=$1 AND owner_id=$2 FOR UPDATE',[job.order_id,ctx!.actorId]);
    if(!o.rowCount)throw new ApiError(409,'INVALID_SOURCE','OS indisponível.');
    const asset=await q('SELECT code,name,kind FROM assets WHERE id=$1 AND owner_id=$2 FOR UPDATE',[job.asset_id,ctx!.actorId]);
    if(!asset.rowCount)throw new ApiError(409,'RESOURCE_UNAVAILABLE','Ativo indisponível.');
    const allocation=await q('SELECT status,row_version FROM resource_allocations WHERE id=$1 AND owner_id=$2 FOR UPDATE',[job.allocation_id,ctx!.actorId]);
    if(!allocation.rowCount||allocation.rows[0].status!=='active')
     throw new ApiError(409,'ALLOCATION_RELEASED','Reserva já liberada.');
    orderId=String(job.order_id);allocationId=String(job.allocation_id);
    if(p.action==='deliver'){
     if(job.status!=='reserved'||o.rows[0].status!=='executing')throw new ApiError(409,'INVALID_STATE','Entrega exige OS em execução e reserva ativa.');
     await q("UPDATE rental_jobs SET status='delivered',delivery_meter_milli=$3,delivery_at=$4,row_version=row_version+1,updated_at=$4 WHERE id=$1 AND owner_id=$2",
      [p.id,ctx!.actorId,p.meterMilli,now]);
     receipt={ok:true,resource:{type:'rentalJob',id:p.id,rowVersion:version+1,status:'delivered'}};
    }else{
     if(p.action==='return'){
      if(job.status!=='delivered'||o.rows[0].status!=='executing'||BigInt(p.meterMilli)<=BigInt(String(job.delivery_meter_milli)))
       throw new ApiError(409,'INVALID_STATE','Devolução exige equipamento entregue, OS em execução e uso positivo.');
      const difference=BigInt(p.meterMilli)-BigInt(String(job.delivery_meter_milli));
      const scaled=difference*1000n;
      // execution_entries.quantity is PostgreSQL INT4, not JavaScript's safe integer.
      if(scaled>2147483647n)throw new ApiError(400,'VALIDATION_FAILED','Horas registradas excedem a capacidade do apontamento.');
      const entryId=crypto.randomUUID(),resourceKind=asset.rows[0].kind==='vehicle'?'vehicle':'equipment';
      await q(`INSERT INTO order_events(id,order_id,command,version,created_at,actor_id,request_hash,target_id,correlation_id)
       SELECT $1,$2,'report',version,$3,$4,$5,$1,$6 FROM service_orders WHERE id=$2 AND owner_id=$4`,
       [entryId,orderId,now,ctx!.actorId,hash,ctx!.correlationId]);
      await q(`INSERT INTO execution_entries(id,order_id,kind,resource_kind,description,quantity,unit,
         resource_reference,effective_date,reference,actor_id,created_at)
        VALUES($1,$2,'report',$3,$4,$5,'hora',$6,$7,$8,$9,$10)`,
       [entryId,orderId,resourceKind,'Locação: '+String(asset.rows[0].name),Number(scaled),
        String(asset.rows[0].code),now.slice(0,10),'LOC-'+p.id,ctx!.actorId,now]);
      await q(`UPDATE rental_jobs SET status='returned',return_meter_milli=$3,return_at=$4,
        execution_entry_id=$5,row_version=row_version+1,updated_at=$4 WHERE id=$1 AND owner_id=$2`,
       [p.id,ctx!.actorId,p.meterMilli,now,entryId]);
      receipt={ok:true,resource:{type:'rentalJob',id:p.id,rowVersion:version+1,status:'returned'},
       executionEntryId:entryId,usageQuantityScaled:String(scaled),measurement:'Requires approved OS measurement; no invoice posted'};
     }else{
      if(job.status!=='reserved')throw new ApiError(409,'INVALID_STATE','Entrega realizada não pode ser cancelada sem devolução.');
      await q("UPDATE rental_jobs SET status='cancelled',row_version=row_version+1,updated_at=$3 WHERE id=$1 AND owner_id=$2",[p.id,ctx!.actorId,now]);
      receipt={ok:true,resource:{type:'rentalJob',id:p.id,rowVersion:version+1,status:'cancelled'}};
     }
     const newVersion=Number(allocation.rows[0].row_version)+1,releaseKey=crypto.randomUUID();
     await q("UPDATE resource_allocations SET status='released',row_version=$3 WHERE id=$1 AND owner_id=$2 AND status='active'",
       [allocationId,ctx!.actorId,newVersion]);
     await q(`INSERT INTO resource_allocation_events(id,allocation_id,owner_id,command,version,actor_id,request_hash,result,correlation_id,created_at)
       VALUES($1,$2,$3,'release',$4,$3,$5,$6,$7,$8)`,
       [releaseKey,allocationId,ctx!.actorId,newVersion,hash,JSON.stringify({source:'rentalJob',rentalId:p.id}),ctx!.correlationId,now]);
    }
   }
   await q(`INSERT INTO rental_job_events(id,rental_id,owner_id,actor_id,action,row_version,request_hash,result,correlation_id,created_at)
      VALUES($1,$2,$3,$3,$4,$5,$6,$7,$8,$9)`,
    [p.key,p.id,ctx!.actorId,p.action,Number((receipt.resource as {rowVersion:number}).rowVersion),
     hash,JSON.stringify(receipt),ctx!.correlationId,now]);
   return receipt;
  });
  return respond(result,ctx,p.action==='reserve'?201:200);
 }catch(e){const err=e as {code?:string};return failure(err?.code==='23P01'?
   new ApiError(409,'SCHEDULE_CONFLICT','Ativo ocupado em reserva concorrente.'):e,ctx);}
}
