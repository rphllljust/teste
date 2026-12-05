import {z} from 'zod';
import {database} from '../../../../db/raw';
import {ApiError,failure,fingerprint,jsonBody,requestContext,respond,type RequestContext} from '../../../../lib/api/http';
export const dynamic='force-dynamic';
const uuid=z.string().uuid();
const input=z.object({key:uuid,requisitionId:uuid,expectedVersion:z.number().int().positive(),
 decision:z.enum(['approve','reject']),reason:z.string().trim().min(10).max(1200)}).strict();
export async function GET(request:Request){
 let ctx:RequestContext|undefined;
 try{
  ctx=requestContext(request);
  const qs=new URL(request.url).searchParams,page=Number(qs.get('page')??'1');
  if(!Number.isSafeInteger(page)||page<1||page>10000||[...qs.keys()].some(k=>k!=='page'))
   throw new ApiError(400,'VALIDATION_FAILED','Página de decisões inválida.');
  const result=await database().transaction(async q=>{
   await q('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');
   const n=await q('SELECT COUNT(*)::int n FROM purchase_requisition_decisions WHERE owner_id=$1',[ctx!.actorId]);
   const rows=await q(`SELECT d.id,d.requisition_id AS "requisitionId",r.service_order_id AS "orderId",
     d.decision,d.reason,d.row_version AS "rowVersion",d.actor_id AS "decidedBy",
     d.created_at AS "decidedAt",r.purchase_order_id AS "purchaseOrderId",r.status
     FROM purchase_requisition_decisions d JOIN purchase_requisitions r
      ON r.id=d.requisition_id AND r.owner_id=d.owner_id
     WHERE d.owner_id=$1 ORDER BY d.created_at DESC,d.id DESC LIMIT 25 OFFSET $2`,
     [ctx!.actorId,(page-1)*25]);
   return {items:rows.rows,total:Number(n.rows[0]?.n??0)};
  });
  return respond({...result,pageInfo:{page,pageSize:25,total:result.total,hasMore:page*25<result.total}},ctx);
 }catch(e){return failure(e,ctx);}
}
export async function POST(request:Request){
 let ctx:RequestContext|undefined;
 try{
  ctx=requestContext(request,true);
  const parsed=input.safeParse(await jsonBody(request));
  if(!parsed.success)throw new ApiError(400,'VALIDATION_FAILED','Decisão de compra inválida.');
  const p=parsed.data,hash=await fingerprint({actor:ctx.actorId,scope:'procurement.decision',payload:p});
  const result=await database().transaction(async q=>{
   await q('SELECT pg_advisory_xact_lock(hashtext($1))',[p.key]);
   const prior=await q('SELECT actor_id,request_hash,result FROM purchase_requisition_decisions WHERE id=$1',[p.key]);
   if(prior.rowCount){
    const r=prior.rows[0];if(r.actor_id!==ctx!.actorId||r.request_hash!==hash)
     throw new ApiError(409,'IDEMPOTENCY_CONFLICT','Decisão reutilizada com dados diferentes.');
    return {...(typeof r.result==='string'?JSON.parse(r.result):r.result),replayed:true};
   }
   const locked=await q('SELECT status,row_version,service_order_id FROM purchase_requisitions WHERE id=$1 AND owner_id=$2 FOR UPDATE',
    [p.requisitionId,ctx!.actorId]);
   if(!locked.rowCount)throw new ApiError(404,'NOT_FOUND','Requisição indisponível.');
   const row=locked.rows[0];
   if(Number(row.row_version)!==p.expectedVersion)throw new ApiError(409,'VERSION_CONFLICT','Requisição alterada.');
   if(row.status!=='draft')throw new ApiError(409,'INVALID_STATE','Decisão exige requisição em rascunho.');
   if(p.decision==='approve'){
    const lines=await q('SELECT COUNT(*)::int n FROM purchase_requisition_lines WHERE requisition_id=$1 AND owner_id=$2',
      [p.requisitionId,ctx!.actorId]);
    if(Number(lines.rows[0]?.n??0)<1)
     throw new ApiError(409,'REQUISITION_EMPTY','A aprovação exige pelo menos um item de compra persistido.');
   }
   if(p.decision==='approve'&&row.service_order_id){
    const os=await q('SELECT status FROM service_orders WHERE id=$1 AND owner_id=$2 FOR SHARE',
      [row.service_order_id,ctx!.actorId]);
    if(!os.rowCount||['completed','cancelled'].includes(String(os.rows[0].status)))
     throw new ApiError(409,'SERVICE_ORDER_CLOSED','A OS não admite aprovação de compra.');
   }
   const state=p.decision==='approve'?'approved':'cancelled';
   const next=p.expectedVersion+1;
   await q(`UPDATE purchase_requisitions SET status=$3,approved_by=CASE WHEN $3='approved' THEN $2 ELSE approved_by END,
    row_version=$4,updated_at=now() WHERE id=$1 AND owner_id=$2`,[p.requisitionId,ctx!.actorId,state,next]);
   const receipt={ok:true,resource:{type:'purchaseRequisition',id:p.requisitionId,status:state,rowVersion:next,
    decision:p.decision}};
   await q(`INSERT INTO purchase_requisition_events(id,requisition_id,owner_id,actor_id,action,row_version,
    request_hash,result,correlation_id,created_at)
    VALUES($1,$2,$3,$3,$4,$5,$6,$7,$8,now())`,[p.key,p.requisitionId,ctx!.actorId,
     p.decision==='approve'?'approve':'cancel',next,hash,JSON.stringify(receipt),ctx!.correlationId]);
   await q(`INSERT INTO purchase_requisition_decisions(id,owner_id,requisition_id,actor_id,decision,reason,
    row_version,request_hash,result,correlation_id,created_at)
    VALUES($1,$2,$3,$2,$4,$5,$6,$7,$8,$9,now())`,[p.key,ctx!.actorId,p.requisitionId,p.decision,
     p.reason,next,hash,JSON.stringify(receipt),ctx!.correlationId]);
   return receipt;
  });
  return respond(result,ctx,result.replayed?200:201);
 }catch(e){return failure(e,ctx);}
}
