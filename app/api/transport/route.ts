import {z} from 'zod';
import {database} from '../../../db/raw';
import {ApiError,failure,fingerprint,jsonBody,requestContext,respond,type RequestContext} from '../../../lib/api/http';
export const dynamic='force-dynamic';
const uuid=z.string().uuid(),version=z.number().int().positive(),odometer=z.number().int().nonnegative().max(1_000_000_000_000);
const command=z.discriminatedUnion('action',[
 z.object({action:z.literal('schedule'),key:uuid,id:uuid,orderId:uuid,vehicleId:uuid,driverId:uuid,
  vehicleAllocationId:uuid,driverAllocationId:uuid,origin:z.string().trim().min(3).max(200),
  destination:z.string().trim().min(3).max(200),plannedStartAt:z.string().datetime({offset:true}),
  plannedEndAt:z.string().datetime({offset:true}),costPerKmScaled:z.number().int().nonnegative().max(1_000_000_000)}).strict(),
 z.object({action:z.literal('depart'),key:uuid,id:uuid,expectedVersion:version,odometerMilli:odometer}).strict(),
 z.object({action:z.literal('arrive'),key:uuid,id:uuid,expectedVersion:version,odometerMilli:odometer}).strict(),
 z.object({action:z.literal('cancel'),key:uuid,id:uuid,expectedVersion:version}).strict(),
]);
const decoded=(v:unknown)=>typeof v==='string'?JSON.parse(v):v;
export async function GET(request:Request){
 let ctx:RequestContext|undefined;
 try{
  ctx=requestContext(request);const qs=new URL(request.url).searchParams,p=qs.get('page')??'1';
  if(qs.size>1||(qs.size===1&&!qs.has('page'))||!/^[1-9][0-9]{0,3}$/.test(p))
   throw new ApiError(400,'VALIDATION_FAILED','Página inválida.');
  const page=Number(p);
  const result=await database().transaction(async q=>{
   await q('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');
   const total=await q('SELECT COUNT(*)::int n FROM transport_jobs WHERE owner_id=$1',[ctx!.actorId]);
   const rows=await q(`SELECT t.id,t.order_id AS "orderId",t.vehicle_id AS "vehicleId",t.driver_id AS "driverId",
    t.vehicle_allocation_id AS "vehicleAllocationId",t.driver_allocation_id AS "driverAllocationId",
    t.origin,t.destination,t.cost_per_km_scaled AS "costPerKmScaled",
    t.planned_start_at AS "plannedStartAt",t.planned_end_at AS "plannedEndAt",t.status,
    t.row_version AS "rowVersion",t.departure_at AS "departureAt",t.arrival_at AS "arrivalAt",
    t.odometer_start_milli::text AS "odometerStartMilli",t.odometer_end_milli::text AS "odometerEndMilli",
    t.execution_entry_id AS "executionEntryId",
    CASE WHEN t.status='completed' THEN ((t.odometer_end_milli-t.odometer_start_milli)*
      t.cost_per_km_scaled / 1000)::text ELSE NULL END AS "operationalCostScaled"
    FROM transport_jobs t WHERE t.owner_id=$1 ORDER BY t.created_at DESC,t.id DESC
    LIMIT 25 OFFSET $2`,[ctx!.actorId,(page-1)*25]);
   return {items:rows.rows,total:Number(total.rows[0]?.n??0)};
  });
  return respond({...result,pageInfo:{page,pageSize:25,total:result.total,hasMore:page*25<result.total},
   accounting:'Custo operacional estimado, sem lançamento fiscal ou receita automática. Medição exige aceite posterior.'},ctx);
 }catch(e){return failure(e,ctx);}
}
export async function POST(request:Request){
 let ctx:RequestContext|undefined;
 try{
  ctx=requestContext(request,true);
  const parsed=command.safeParse(await jsonBody(request));
  if(!parsed.success)throw new ApiError(400,'VALIDATION_FAILED','Comando de transporte inválido.');
  const p=parsed.data,hash=await fingerprint({owner:ctx.actorId,scope:'transport.dispatch',command:p});
  const result=await database().transaction(async q=>{
   await q('SELECT pg_advisory_xact_lock(hashtext($1))',[p.key]);
   const existing=await q('SELECT actor_id,request_hash,result FROM transport_job_events WHERE id=$1',[p.key]);
   if(existing.rowCount){
    const row=existing.rows[0];
    if(row.actor_id!==ctx!.actorId||row.request_hash!==hash)
     throw new ApiError(409,'IDEMPOTENCY_CONFLICT','Chave de transporte utilizada em outra operação.');
    return {...decoded(row.result),replayed:true};
   }
   const now=new Date().toISOString();
   let orderId:string,vehicleId:string,driverId:string,vehicleAllocationId:string,driverAllocationId:string;
   let receipt:Record<string,unknown>;
   if(p.action==='schedule'){
    if(new Date(p.plannedEndAt)<=new Date(p.plannedStartAt)||p.vehicleAllocationId===p.driverAllocationId)
     throw new ApiError(400,'VALIDATION_FAILED','Janela ou identificadores de reserva inválidos.');
    const o=await q('SELECT id,status,contract_id FROM service_orders WHERE id=$1 AND owner_id=$2 FOR UPDATE',[p.orderId,ctx!.actorId]);
    if(!o.rowCount)throw new ApiError(404,'NOT_FOUND','OS não encontrada.');
    if(!['authorized','executing'].includes(String(o.rows[0].status)))
     throw new ApiError(409,'INVALID_STATE','OS não aceita despacho.');
    const kind=await q('SELECT category FROM service_orders WHERE id=$1',[p.orderId]);
    if(kind.rows[0]?.category!=='Transporte')
     throw new ApiError(409,'INVALID_SOURCE','A OS deve ser de transporte.');
    if(o.rows[0].contract_id){
     const contract=await q("SELECT id FROM contracts WHERE id=$1 AND owner_id=$2 AND status='active' FOR SHARE",[o.rows[0].contract_id,ctx!.actorId]);
     if(!contract.rowCount)throw new ApiError(409,'INVALID_SOURCE','Contrato da OS está inativo.');
    }
    const vehicle=await q("SELECT code FROM assets WHERE id=$1 AND owner_id=$2 AND kind='vehicle' AND status='active' FOR UPDATE",
      [p.vehicleId,ctx!.actorId]);
    const driver=await q("SELECT id FROM professionals WHERE id=$1 AND owner_id=$2 AND status='active' FOR UPDATE",
      [p.driverId,ctx!.actorId]);
    if(!vehicle.rowCount||!driver.rowCount)
     throw new ApiError(409,'RESOURCE_UNAVAILABLE','Veículo ou motorista indisponível.');
    if((await q('SELECT id FROM transport_jobs WHERE id=$1',[p.id])).rowCount)
     throw new ApiError(409,'IDEMPOTENCY_CONFLICT','Identificador de transporte reutilizado.');
    const allocationIds=[p.vehicleAllocationId,p.driverAllocationId];
    const existingAllocations=await q(
      'SELECT id FROM resource_allocations WHERE id=ANY($1::text[])',
      [allocationIds]);
    if(existingAllocations.rowCount)
     throw new ApiError(409,'IDEMPOTENCY_CONFLICT','Identificador de reserva de recurso já utilizado.');
    for(const r of [{kind:'asset',id:p.vehicleId},{kind:'professional',id:p.driverId}]){
     const clash=await q(`SELECT id FROM resource_allocations WHERE owner_id=$1 AND resource_type=$2 AND resource_id=$3
      AND status='active' AND starts_at<$5::timestamptz AND ends_at>$4::timestamptz LIMIT 1 FOR UPDATE`,
      [ctx!.actorId,r.kind,r.id,p.plannedStartAt,p.plannedEndAt]);
     if(clash.rowCount)throw new ApiError(409,'SCHEDULE_CONFLICT','Veículo ou motorista já reservado.');
    }
    for(const r of [{id:p.vehicleAllocationId,kind:'asset',resource:p.vehicleId},
      {id:p.driverAllocationId,kind:'professional',resource:p.driverId}]){
     const allocationHash=await fingerprint({owner:ctx!.actorId,transport:p.id,allocation:r.id});
     await q(`INSERT INTO resource_allocations(id,owner_id,order_id,resource_type,resource_id,starts_at,ends_at,
      actor_id,request_hash,correlation_id,created_at)
      VALUES($1,$2,$3,$4,$5,$6,$7,$2,$8,$9,$10)`,[r.id,ctx!.actorId,p.orderId,r.kind,r.resource,
      p.plannedStartAt,p.plannedEndAt,allocationHash,ctx!.correlationId,now]);
     await q(`INSERT INTO resource_allocation_events(id,allocation_id,owner_id,command,version,actor_id,request_hash,result,correlation_id,created_at)
       VALUES($1,$1,$2,'allocate',1,$2,$3,$4,$5,$6)`,[r.id,ctx!.actorId,allocationHash,
        JSON.stringify({source:'transportJob',id:p.id}),ctx!.correlationId,now]);
    }
    await q(`INSERT INTO transport_jobs(id,owner_id,order_id,vehicle_id,driver_id,vehicle_allocation_id,
      driver_allocation_id,origin,destination,planned_start_at,planned_end_at,cost_per_km_scaled,created_at,updated_at)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$13)`,
      [p.id,ctx!.actorId,p.orderId,p.vehicleId,p.driverId,p.vehicleAllocationId,p.driverAllocationId,
       p.origin,p.destination,p.plannedStartAt,p.plannedEndAt,p.costPerKmScaled,now]);
    orderId=p.orderId;vehicleId=p.vehicleId;driverId=p.driverId;
    vehicleAllocationId=p.vehicleAllocationId;driverAllocationId=p.driverAllocationId;
    receipt={ok:true,resource:{type:'transportJob',id:p.id,rowVersion:1,status:'scheduled'}};
   }else{
    const locked=await q('SELECT * FROM transport_jobs WHERE id=$1 AND owner_id=$2 FOR UPDATE',[p.id,ctx!.actorId]);
    if(!locked.rowCount)throw new ApiError(404,'NOT_FOUND','Transporte não encontrado.');
    const row=locked.rows[0],previous=Number(row.row_version);
    if(previous!==p.expectedVersion)throw new ApiError(409,'VERSION_CONFLICT','Despacho alterado por outro usuário.');
    const o=await q('SELECT status,version FROM service_orders WHERE id=$1 AND owner_id=$2 FOR UPDATE',
      [row.order_id,ctx!.actorId]);
    if(!o.rowCount)throw new ApiError(409,'INVALID_SOURCE','OS indisponível.');
    const vehicle=await q('SELECT code FROM assets WHERE id=$1 AND owner_id=$2 FOR UPDATE',[row.vehicle_id,ctx!.actorId]);
    if(!vehicle.rowCount)throw new ApiError(409,'RESOURCE_UNAVAILABLE','Veículo não autorizado.');
    const bookings=await q(`SELECT id,row_version,status FROM resource_allocations
     WHERE owner_id=$1 AND id=ANY($2::text[]) ORDER BY id FOR UPDATE`,
     [ctx!.actorId,[row.vehicle_allocation_id,row.driver_allocation_id]]);
    if(bookings.rowCount!==2||bookings.rows.some(r=>r.status!=='active'))
     throw new ApiError(409,'ALLOCATION_RELEASED','Reservas já liberadas.');
    orderId=String(row.order_id);vehicleId=String(row.vehicle_id);driverId=String(row.driver_id);
    vehicleAllocationId=String(row.vehicle_allocation_id);driverAllocationId=String(row.driver_allocation_id);
    if(p.action==='depart'){
     if(row.status!=='scheduled'||o.rows[0].status!=='executing')
      throw new ApiError(409,'INVALID_STATE','Partida exige OS em execução.');
     await q(`UPDATE transport_jobs SET status='in_transit',departure_at=$3,odometer_start_milli=$4,
      row_version=row_version+1,updated_at=$3 WHERE id=$1 AND owner_id=$2`,
      [p.id,ctx!.actorId,now,p.odometerMilli]);
     receipt={ok:true,resource:{type:'transportJob',id:p.id,status:'in_transit',rowVersion:previous+1}};
    }else{
     if(p.action==='arrive'){
      if(row.status!=='in_transit'||o.rows[0].status!=='executing'||
         BigInt(p.odometerMilli)<=BigInt(String(row.odometer_start_milli)))
       throw new ApiError(409,'INVALID_STATE','Chegada exige viagem iniciada, OS em execução e quilometragem positiva.');
      const distance=BigInt(p.odometerMilli)-BigInt(String(row.odometer_start_milli));
      const qty=distance*1000n;
      // execution_entries.quantity is PostgreSQL INT4, not JavaScript's safe integer.
      if(qty>2147483647n)throw new ApiError(400,'VALIDATION_FAILED','Quilometragem excede a capacidade do apontamento.');
      const executionId=crypto.randomUUID();
      await q(`INSERT INTO order_events(id,order_id,command,version,created_at,actor_id,request_hash,target_id,correlation_id)
       VALUES($1,$2,'report',$3,$4,$5,$6,$1,$7)`,[executionId,orderId,o.rows[0].version,now,ctx!.actorId,hash,ctx!.correlationId]);
      await q(`INSERT INTO execution_entries(id,order_id,kind,resource_kind,description,quantity,unit,resource_reference,
       effective_date,reference,actor_id,created_at)
       VALUES($1,$2,'report','vehicle',$3,$4,'km',$5,$6,$7,$8,$9)`,
       [executionId,orderId,'Transporte: '+String(row.origin)+' → '+String(row.destination),
        Number(qty),String(vehicle.rows[0].code),now.slice(0,10),'TRANS-'+p.id,ctx!.actorId,now]);
      await q(`UPDATE transport_jobs SET status='completed',arrival_at=$3,odometer_end_milli=$4,
       execution_entry_id=$5,row_version=row_version+1,updated_at=$3 WHERE id=$1 AND owner_id=$2`,
       [p.id,ctx!.actorId,now,p.odometerMilli,executionId]);
      receipt={ok:true,resource:{type:'transportJob',id:p.id,status:'completed',rowVersion:previous+1},
       executionEntryId:executionId,quantityScaled:String(qty),measurement:'Requires separate approved measurement'};
     }else{
      if(row.status!=='scheduled')throw new ApiError(409,'INVALID_STATE','Transporte iniciado não pode ser cancelado; conclua o percurso.');
      await q(`UPDATE transport_jobs SET status='cancelled',row_version=row_version+1,updated_at=$3
       WHERE id=$1 AND owner_id=$2`,[p.id,ctx!.actorId,now]);
      receipt={ok:true,resource:{type:'transportJob',id:p.id,status:'cancelled',rowVersion:previous+1}};
     }
     for(const b of bookings.rows){
      const releaseKey=crypto.randomUUID(),next=Number(b.row_version)+1;
      await q("UPDATE resource_allocations SET status='released',row_version=$3 WHERE id=$1 AND owner_id=$2 AND status='active'",
       [b.id,ctx!.actorId,next]);
      await q(`INSERT INTO resource_allocation_events(id,allocation_id,owner_id,command,version,actor_id,request_hash,result,correlation_id,created_at)
        VALUES($1,$2,$3,'release',$4,$3,$5,$6,$7,$8)`,
       [releaseKey,b.id,ctx!.actorId,next,hash,JSON.stringify({source:'transportJob',id:p.id}),ctx!.correlationId,now]);
     }
    }
   }
   await q(`INSERT INTO transport_job_events(id,job_id,owner_id,actor_id,action,version,request_hash,result,correlation_id,created_at)
    VALUES($1,$2,$3,$3,$4,$5,$6,$7,$8,$9)`,[p.key,p.id,ctx!.actorId,p.action,
     Number((receipt.resource as {rowVersion:number}).rowVersion),hash,JSON.stringify(receipt),ctx!.correlationId,now]);
   return receipt;
  });
  return respond(result,ctx,p.action==='schedule'?201:200);
 }catch(e){const err=e as {code?:string};return failure(err?.code==='23P01'?
 new ApiError(409,'SCHEDULE_CONFLICT','Recurso ocupado por programação concorrente.'):e,ctx);}
}
