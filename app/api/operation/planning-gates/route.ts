import {z} from 'zod';
import {database} from '../../../../db/raw';
import {ApiError,failure,fingerprint,jsonBody,requestContext,respond,type RequestContext} from '../../../../lib/api/http';
export const dynamic='force-dynamic';
const uuid=z.string().uuid();
const command=z.discriminatedUnion('action',[
 z.object({action:z.literal('prepare'),key:uuid,orderId:uuid,note:z.string().trim().min(8).max(1200)}).strict(),
 z.object({action:z.literal('release'),key:uuid,orderId:uuid,expectedVersion:z.number().int().positive(),note:z.string().trim().min(8).max(1200)}).strict(),
 z.object({action:z.literal('replan'),key:uuid,orderId:uuid,expectedVersion:z.number().int().positive(),note:z.string().trim().min(8).max(1200)}).strict()
]);
export async function GET(request:Request){
 let ctx:RequestContext|undefined;
 try{
  ctx=requestContext(request);
  const qs=new URL(request.url).searchParams,page=Number(qs.get('page')??'1'),orderId=qs.get('orderId');
  if(!Number.isSafeInteger(page)||page<1||page>10000||(orderId!==null&&!uuid.safeParse(orderId).success)||[...qs.keys()].some(k=>!['page','orderId'].includes(k)))
   throw new ApiError(400,'VALIDATION_FAILED','Página inválida.');
  const result=await database().transaction(async q=>{
   await q('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');
   const bind=orderId?[ctx!.actorId,orderId]:[ctx!.actorId];
   const where=orderId?' AND g.order_id=$2':'';
   const n=await q('SELECT COUNT(*)::int n FROM enterprise_os_execution_gates g WHERE g.owner_id=$1'+where,bind);
   const rows=await q(`SELECT g.order_id AS "orderId",o.title,o.status AS "orderStatus",g.state,g.row_version AS "rowVersion",
    g.note,g.updated_at AS "updatedAt",COUNT(p.id)::int AS "packageCount",
    COUNT(p.id) FILTER(WHERE p.state='draft')::int AS "draftPackages",
    COUNT(p.id) FILTER(WHERE p.state='in_progress')::int AS "runningPackages"
    FROM enterprise_os_execution_gates g JOIN service_orders o ON o.id=g.order_id AND o.owner_id=g.owner_id
    LEFT JOIN enterprise_os_work_packages p ON p.order_id=g.order_id AND p.owner_id=g.owner_id
    WHERE g.owner_id=$1${where} GROUP BY g.order_id,o.title,o.status,g.state,g.row_version,g.note,g.updated_at
    ORDER BY g.updated_at DESC,g.order_id LIMIT 25 OFFSET $${bind.length+1}`,[...bind,(page-1)*25]);
   return {items:rows.rows,total:Number(n.rows[0]?.n??0)};
  });
  return respond({...result,pageInfo:{page,pageSize:25,total:result.total,hasMore:page*25<result.total}},ctx);
 }catch(e){return failure(e,ctx);}
}
export async function POST(request:Request){
 let ctx:RequestContext|undefined;
 try{
  ctx=requestContext(request,true);
  const parsed=command.safeParse(await jsonBody(request));
  if(!parsed.success)throw new ApiError(400,'VALIDATION_FAILED','Comando de liberação operacional inválido.');
  const p=parsed.data,hash=await fingerprint({actor:ctx.actorId,scope:'os.execution.gate',payload:p});
  const result=await database().transaction(async q=>{
   await q('SELECT pg_advisory_xact_lock(hashtext($1))',[p.key]);
   const prior=await q('SELECT actor_id,request_hash,result FROM enterprise_os_execution_gate_events WHERE id=$1',[p.key]);
   if(prior.rowCount){
    const r=prior.rows[0];if(r.actor_id!==ctx!.actorId||r.request_hash!==hash)
     throw new ApiError(409,'IDEMPOTENCY_CONFLICT','Chave de planejamento reutilizada.');
    return {...(typeof r.result==='string'?JSON.parse(r.result):r.result),replayed:true};
   }
   const os=await q('SELECT status FROM service_orders WHERE id=$1 AND owner_id=$2 FOR UPDATE',[p.orderId,ctx!.actorId]);
   if(!os.rowCount)throw new ApiError(404,'NOT_FOUND','OS não encontrada.');
   if(!['authorized','planned'].includes(String(os.rows[0].status)))
    throw new ApiError(409,'INVALID_STATE','A OS não admite liberação ou replanejamento.');
   const work=await q(`SELECT id,state,depends_on_id FROM enterprise_os_work_packages
    WHERE order_id=$1 AND owner_id=$2 ORDER BY id FOR SHARE`,[p.orderId,ctx!.actorId]);
   if(!work.rowCount)throw new ApiError(409,'PLAN_REQUIRED','Liberação exige etapas de trabalho persistidas.');
   const current=await q('SELECT state,row_version FROM enterprise_os_execution_gates WHERE order_id=$1 AND owner_id=$2 FOR UPDATE',
     [p.orderId,ctx!.actorId]);
   let state:string,version:number;
   if(p.action==='prepare'){
    if(current.rowCount)throw new ApiError(409,'ALREADY_EXISTS','Planejamento já preparado.');
    state='draft';version=1;
    await q(`INSERT INTO enterprise_os_execution_gates(order_id,owner_id,state,row_version,note,updated_at)
     VALUES($1,$2,$3,$4,$5,now())`,[p.orderId,ctx!.actorId,state,version,p.note]);
   }else{
    if(!current.rowCount)throw new ApiError(409,'PLAN_REQUIRED','Prepare o planejamento antes da decisão.');
    if(Number(current.rows[0].row_version)!==p.expectedVersion)
     throw new ApiError(409,'VERSION_CONFLICT','Planejamento foi alterado.');
    if(p.action==='release'){
     if(current.rows[0].state!=='draft')throw new ApiError(409,'INVALID_STATE','Planejamento já liberado.');
     if(work.rows.some(w=>!['ready','done','cancelled'].includes(String(w.state)))||
        !work.rows.some(w=>w.state!=='cancelled'))
       throw new ApiError(409,'PLAN_INCOMPLETE','Todas as etapas ativas devem estar prontas ou concluídas.');
     const states=new Map(work.rows.map(w=>[String(w.id),String(w.state)]));
     if(work.rows.some(w=>w.depends_on_id&& !['ready','done'].includes(states.get(String(w.depends_on_id))??'')))
       throw new ApiError(409,'PLAN_DEPENDENCY','Dependências da OS estão incompatíveis.');
     state='released';
    }else{
     if(current.rows[0].state!=='released')throw new ApiError(409,'INVALID_STATE','Somente planos liberados admitem replanejamento.');
     state='draft';
    }
    version=p.expectedVersion+1;
    await q('UPDATE enterprise_os_execution_gates SET state=$3,row_version=$4,note=$5,updated_at=now() WHERE order_id=$1 AND owner_id=$2',
      [p.orderId,ctx!.actorId,state,version,p.note]);
   }
   const receipt={ok:true,resource:{type:'osExecutionGate',id:p.orderId,state,rowVersion:version}};
   await q(`INSERT INTO enterprise_os_execution_gate_events(id,order_id,owner_id,actor_id,action,row_version,
    note,request_hash,result,correlation_id,created_at)
    VALUES($1,$2,$3,$3,$4,$5,$6,$7,$8,$9,now())`,[p.key,p.orderId,ctx!.actorId,p.action,version,p.note,hash,JSON.stringify(receipt),ctx!.correlationId]);
   return receipt;
  });
  return respond(result,ctx);
 }catch(e){return failure(e,ctx);}
}
