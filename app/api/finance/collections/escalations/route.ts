import {z} from 'zod';
import {database} from '../../../../../db/raw';
import {ApiError,failure,fingerprint,jsonBody,requestContext,respond,validDate,type RequestContext} from '../../../../../lib/api/http';
export const dynamic='force-dynamic';
const uuid=z.string().uuid(),note=z.string().trim().min(8).max(1200);
const command=z.discriminatedUnion('action',[
 z.object({action:z.literal('open'),key:uuid,id:uuid,caseId:uuid,severity:z.enum(['normal','high','critical']),
  dueOn:z.string().refine(validDate),reason:note}).strict(),
 z.object({action:z.literal('resolve'),key:uuid,id:uuid,expectedVersion:z.number().int().positive(),
  resolution:note}).strict()
]);
export async function GET(request:Request){
 let ctx:RequestContext|undefined;
 try{
  ctx=requestContext(request);const qs=new URL(request.url).searchParams,page=Number(qs.get('page')??'1'),caseId=qs.get('caseId');
  if(!Number.isSafeInteger(page)||page<1||page>10000||(caseId!==null&&!uuid.safeParse(caseId).success)||[...qs.keys()].some(k=>!['page','caseId'].includes(k)))
   throw new ApiError(400,'VALIDATION_FAILED','Página de escalonamento inválida.');
  const result=await database().transaction(async q=>{
   await q('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');
   const bind=caseId?[ctx!.actorId,caseId]:[ctx!.actorId];
   const where=caseId?' AND e.case_id=$2':'';
   const n=await q('SELECT COUNT(*)::int n FROM finance_collection_escalations e WHERE e.owner_id=$1'+where,bind);
   const rows=await q(`SELECT e.id,e.case_id AS "caseId",c.receivable_id AS "receivableId",
    e.status,e.severity,e.due_on AS "dueOn",e.reason,e.resolution,
    e.row_version AS "rowVersion",e.created_at AS "createdAt"
    FROM finance_collection_escalations e JOIN finance_collection_cases c
     ON c.id=e.case_id AND c.actor_id=e.owner_id
    WHERE e.owner_id=$1${where} ORDER BY e.created_at DESC,e.id DESC LIMIT 25 OFFSET $${bind.length+1}`,
    [...bind,(page-1)*25]);
   return {items:rows.rows,total:Number(n.rows[0]?.n??0)};
  });
  return respond({...result,pageInfo:{page,pageSize:25,total:result.total,hasMore:page*25<result.total},
   financialEffect:'Escalonamentos não alteram saldo de títulos e não substituem baixa financeira.'},ctx);
 }catch(e){return failure(e,ctx);}
}
export async function POST(request:Request){
 let ctx:RequestContext|undefined;
 try{
  ctx=requestContext(request,true);
  const parsed=command.safeParse(await jsonBody(request));
  if(!parsed.success)throw new ApiError(400,'VALIDATION_FAILED','Comando de cobrança inválido.');
  const p=parsed.data,hash=await fingerprint({actor:ctx.actorId,scope:'collection.escalation',payload:p});
  const result=await database().transaction(async q=>{
   await q('SELECT pg_advisory_xact_lock(hashtext($1))',[p.key]);
   const prior=await q('SELECT actor_id,request_hash,result FROM finance_collection_escalation_events WHERE id=$1',[p.key]);
   if(prior.rowCount){
    const r=prior.rows[0];if(r.actor_id!==ctx!.actorId||r.request_hash!==hash)
     throw new ApiError(409,'IDEMPOTENCY_CONFLICT','Comando de cobrança reutilizado.');
    return {...(typeof r.result==='string'?JSON.parse(r.result):r.result),replayed:true};
   }
   let caseId:string,state:string,version:number;
   if(p.action==='open'){
    const found=await q(`SELECT c.status,r.amount::bigint-COALESCE((
      SELECT SUM(CASE WHEN s.kind='receipt' THEN s.amount ELSE -s.amount END)::bigint
      FROM receivable_settlements s WHERE s.receivable_id=c.receivable_id),0)::bigint AS outstanding
      FROM finance_collection_cases c JOIN receivables r ON r.id=c.receivable_id
      JOIN invoices i ON i.id=r.invoice_id JOIN service_orders o ON o.id=i.order_id
      WHERE c.id=$1 AND c.actor_id=$2 AND o.owner_id=$2 FOR UPDATE OF c,r`,[p.caseId,ctx!.actorId]);
    if(!found.rowCount)throw new ApiError(404,'NOT_FOUND','Caso de cobrança indisponível.');
    if(!['open','promised'].includes(String(found.rows[0].status))||
       BigInt(String(found.rows[0].outstanding))<=0n)
     throw new ApiError(409,'COLLECTION_SETTLED','Escalonamento exige cobrança aberta e saldo positivo.');
    if((await q("SELECT id FROM finance_collection_escalations WHERE case_id=$1 AND status='open'",[p.caseId])).rowCount)
     throw new ApiError(409,'ESCALATION_EXISTS','Já existe escalonamento aberto.');
    await q(`INSERT INTO finance_collection_escalations(id,owner_id,case_id,status,severity,due_on,reason,
      resolution,row_version,updated_at) VALUES($1,$2,$3,'open',$4,$5,$6,NULL,1,now())`,
      [p.id,ctx!.actorId,p.caseId,p.severity,p.dueOn,p.reason]);
    caseId=p.caseId;state='open';version=1;
   }else{
    const found=await q('SELECT case_id,status,row_version FROM finance_collection_escalations WHERE id=$1 AND owner_id=$2 FOR UPDATE',
      [p.id,ctx!.actorId]);
    if(!found.rowCount)throw new ApiError(404,'NOT_FOUND','Escalonamento indisponível.');
    if(found.rows[0].status!=='open')throw new ApiError(409,'INVALID_STATE','Escalonamento já encerrado.');
    if(Number(found.rows[0].row_version)!==p.expectedVersion)
     throw new ApiError(409,'VERSION_CONFLICT','Escalonamento alterado.');
    await q(`UPDATE finance_collection_escalations SET status='resolved',resolution=$3,
     row_version=row_version+1,updated_at=now() WHERE id=$1 AND owner_id=$2`,
     [p.id,ctx!.actorId,p.resolution]);
    caseId=String(found.rows[0].case_id);state='resolved';version=p.expectedVersion+1;
   }
   const receipt={ok:true,resource:{type:'collectionEscalation',id:p.id,caseId,status:state,rowVersion:version}};
   await q(`INSERT INTO finance_collection_escalation_events(id,escalation_id,owner_id,actor_id,action,
     row_version,request_hash,result,correlation_id,created_at)
     VALUES($1,$2,$3,$3,$4,$5,$6,$7,$8,now())`,
     [p.key,p.id,ctx!.actorId,p.action,version,hash,JSON.stringify(receipt),ctx!.correlationId]);
   return receipt;
  });
  return respond(result,ctx,p.action==='open'&&!result.replayed?201:200);
 }catch(e){return failure(e,ctx);}
}
