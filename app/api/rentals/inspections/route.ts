import {z} from 'zod';
import {database} from '../../../../db/raw';
import {ApiError,failure,fingerprint,jsonBody,requestContext,respond,type RequestContext} from '../../../../lib/api/http';
export const dynamic='force-dynamic';
const uuid=z.string().uuid();
const input=z.object({key:uuid,rentalId:uuid,expectedRentalVersion:z.number().int().positive(),
 stage:z.enum(['delivery','return']),condition:z.enum(['good','worn','damaged']),
 notes:z.string().trim().min(8).max(2000),damageEstimateScaled:z.number().int().nonnegative().max(2147483647).default(0)}).strict();
export async function GET(request:Request){
 let ctx:RequestContext|undefined;
 try{
  ctx=requestContext(request);
  const qs=new URL(request.url).searchParams,page=Number(qs.get('page')??'1'),sourceId=qs.get('rentalId');
  if(!Number.isSafeInteger(page)||page<1||page>10000||(sourceId!==null&&!uuid.safeParse(sourceId).success)||[...qs.keys()].some(k=>!['page','rentalId'].includes(k)))
   throw new ApiError(400,'VALIDATION_FAILED','Página inválida.');
  const results=await database().transaction(async q=>{
   await q('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');
   const bind=sourceId?[ctx!.actorId,sourceId]:[ctx!.actorId];
   const where=sourceId?' AND rental_id=$2':'';
   const total=await q('SELECT COUNT(*)::int n FROM rental_inspections WHERE owner_id=$1'+where,bind);
   const rows=await q(`SELECT i.id,i.rental_id AS "rentalId",r.order_id AS "orderId",
     r.contract_id AS "contractId",i.stage,i.condition,i.notes,
     i.damage_estimate_scaled::text AS "damageEstimateScaled",
     i.meter_milli::text AS "meterMilli",i.created_at AS "createdAt"
     FROM rental_inspections i JOIN rental_jobs r ON r.id=i.rental_id AND r.owner_id=i.owner_id
     WHERE i.owner_id=$1${where} ORDER BY i.created_at DESC,i.id DESC LIMIT 25 OFFSET $${bind.length+1}`,[...bind,(page-1)*25]);
   return {items:rows.rows,total:Number(total.rows[0]?.n??0)};
  });
  return respond({...results,pageInfo:{page,pageSize:25,total:results.total,hasMore:page*25<results.total},
   financialEffect:'Avarias registram evidência e estimativa; nenhuma fatura ou débito é criado automaticamente.'},ctx);
 }catch(e){return failure(e,ctx);}
}
export async function POST(request:Request){
 let ctx:RequestContext|undefined;
 try{
  ctx=requestContext(request,true);
  const parsed=input.safeParse(await jsonBody(request));
  if(!parsed.success)throw new ApiError(400,'VALIDATION_FAILED','Vistoria de equipamento inválida.');
  const p=parsed.data,hash=await fingerprint({actor:ctx.actorId,scope:'rental.inspection',command:p});
  const result=await database().transaction(async q=>{
   await q('SELECT pg_advisory_xact_lock(hashtext($1))',[p.key]);
   const prior=await q('SELECT owner_id,request_hash,result FROM rental_inspections WHERE id=$1',[p.key]);
   if(prior.rowCount){
    const r=prior.rows[0];if(r.owner_id!==ctx!.actorId||r.request_hash!==hash)
     throw new ApiError(409,'IDEMPOTENCY_CONFLICT','Identificador de vistoria reutilizado.');
    return {...(typeof r.result==='string'?JSON.parse(r.result):r.result),replayed:true};
   }
   const rental=await q('SELECT * FROM rental_jobs WHERE id=$1 AND owner_id=$2 FOR UPDATE',[p.rentalId,ctx!.actorId]);
   if(!rental.rowCount)throw new ApiError(404,'NOT_FOUND','Locação não encontrada.');
   const r=rental.rows[0];
   if(Number(r.row_version)!==p.expectedRentalVersion)throw new ApiError(409,'VERSION_CONFLICT','Locação alterada.');
   if((p.stage==='delivery'&&!['delivered','returned'].includes(String(r.status)))||(p.stage==='return'&&r.status!=='returned'))
    throw new ApiError(409,'INVALID_STATE','Vistoria exige a transição física correspondente.');
   if(p.condition!=='damaged'&&p.damageEstimateScaled!==0)
    throw new ApiError(400,'VALIDATION_FAILED','Valor de avaria exige condição danificada.');
   if(p.stage==='return'){
    const delivered=await q("SELECT id FROM rental_inspections WHERE rental_id=$1 AND owner_id=$2 AND stage='delivery'",
      [p.rentalId,ctx!.actorId]);
    if(!delivered.rowCount)throw new ApiError(409,'DELIVERY_EVIDENCE_REQUIRED','Vistoria de devolução exige evidência de entrega.');
   }
   const duplicate=await q('SELECT id FROM rental_inspections WHERE rental_id=$1 AND stage=$2',[p.rentalId,p.stage]);
   if(duplicate.rowCount)throw new ApiError(409,'INSPECTION_EXISTS','Essa etapa já possui vistoria definitiva.');
   const meter=p.stage==='delivery'?r.delivery_meter_milli:r.return_meter_milli;
   const receipt={ok:true,resource:{type:'rentalInspection',id:p.key,rentalId:p.rentalId,stage:p.stage,
    retrospective:p.stage==='delivery'&&r.status==='returned',
    condition:p.condition,damageEstimateScaled:p.damageEstimateScaled}};
   await q(`INSERT INTO rental_inspections(id,owner_id,rental_id,stage,condition,notes,damage_estimate_scaled,
     meter_milli,actor_id,request_hash,result,correlation_id,created_at)
     VALUES($1,$2,$3,$4,$5,$6,$7,$8,$2,$9,$10,$11,now())`,
     [p.key,ctx!.actorId,p.rentalId,p.stage,p.condition,p.notes,p.damageEstimateScaled,meter,hash,
      JSON.stringify(receipt),ctx!.correlationId]);
   return receipt;
  });
  return respond(result,ctx,result.replayed?200:201);
 }catch(e){return failure(e,ctx);}
}
