import {z} from 'zod';
import {database} from '../../../../../../../db/raw';
import {outstandingExpression} from '../../../../../../../lib/projections/operation';
import {ApiError,failure,fingerprint,jsonBody,requestContext,respond,validDate,type RequestContext} from '../../../../../../../lib/api/http';
export const dynamic='force-dynamic';
const uuid=z.string().uuid(),version=z.number().int().positive();
const action=z.discriminatedUnion('action',[
 z.object({action:z.literal('create'),key:uuid,id:uuid,kind:z.enum(['call','email','meeting','review']),
  subject:z.string().trim().min(5).max(200),dueOn:z.string().refine(validDate)}).strict(),
 z.object({action:z.literal('complete'),key:uuid,id:uuid,expectedVersion:version,
  note:z.string().trim().min(5).max(1000)}).strict(),
 z.object({action:z.literal('cancel'),key:uuid,id:uuid,expectedVersion:version,
  note:z.string().trim().min(5).max(1000)}).strict(),
]);
const json=(v:unknown)=>typeof v==='string'?JSON.parse(v):v;
type Route={params:Promise<{id:string}>};
export async function GET(request:Request,route:Route){
 let ctx:RequestContext|undefined;
 try{
  ctx=requestContext(request);
  const id=(await route.params).id;
  if(!uuid.safeParse(id).success)throw new ApiError(400,'VALIDATION_FAILED','Caso de cobrança inválido.');
  const q=new URL(request.url).searchParams,raw=q.get('page')??'1';
  if(q.size>1||(q.size===1&&!q.has('page'))||!/^[1-9][0-9]{0,3}$/.test(raw))
   throw new ApiError(400,'VALIDATION_FAILED','Página inválida.');
  const page=Number(raw);
  const result=await database().transaction(async sql=>{
   await sql('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');
   const exist=await sql('SELECT id FROM finance_collection_cases WHERE id=$1 AND actor_id=$2',[id,ctx!.actorId]);
   if(!exist.rowCount)throw new ApiError(404,'NOT_FOUND','Acompanhamento indisponível.');
   const count=await sql('SELECT COUNT(*)::int AS n FROM finance_collection_followups WHERE owner_id=$1 AND case_id=$2',
    [ctx!.actorId,id]);
   const rows=await sql(`SELECT id,kind,subject,due_on AS "dueOn",status,completed_note AS "completedNote",
    row_version AS "rowVersion",created_at AS "createdAt",updated_at AS "updatedAt"
    FROM finance_collection_followups WHERE owner_id=$1 AND case_id=$2
    ORDER BY due_on,id LIMIT 25 OFFSET $3`,[ctx!.actorId,id,(page-1)*25]);
   return {items:rows.rows,total:Number(count.rows[0]?.n??0)};
  });
  return respond({...result,caseId:id,pageInfo:{page,pageSize:25,total:result.total,hasMore:page*25<result.total},
   caution:'Atividades internas documentam execução humana, não enviam cobrança nem geram recebimentos.'},ctx);
 }catch(e){return failure(e,ctx);}
}
export async function POST(request:Request,route:Route){
 let ctx:RequestContext|undefined;
 try{
  ctx=requestContext(request,true);
  const caseId=(await route.params).id;
  if(!uuid.safeParse(caseId).success)throw new ApiError(400,'VALIDATION_FAILED','Acompanhamento inválido.');
  const parsed=action.safeParse(await jsonBody(request));
  if(!parsed.success)throw new ApiError(400,'VALIDATION_FAILED','Comando de cobrança inválido.');
  const p=parsed.data,hash=await fingerprint({actor:ctx.actorId,caseId,command:p});
  const receipt=await database().transaction(async q=>{
   await q('SELECT pg_advisory_xact_lock(hashtext($1))',[p.key]);
   const replay=await q('SELECT actor_id,case_id,request_hash,result FROM finance_collection_followup_events WHERE id=$1',[p.key]);
   if(replay.rowCount){
    const r=replay.rows[0];
    if(r.actor_id!==ctx!.actorId||r.case_id!==caseId||r.request_hash!==hash)
     throw new ApiError(409,'IDEMPOTENCY_CONFLICT','Chave de cobrança utilizada em outro comando.');
    return {...json(r.result),replayed:true};
   }
   const cs=await q(`SELECT c.id,c.status,(${outstandingExpression})::bigint AS outstanding
    FROM finance_collection_cases c JOIN receivables r ON r.id=c.receivable_id
    JOIN invoices i ON i.id=r.invoice_id JOIN service_orders o ON o.id=i.order_id
    WHERE c.id=$1 AND c.actor_id=$2 AND o.owner_id=c.actor_id FOR UPDATE OF c`,
    [caseId,ctx!.actorId]);
   if(!cs.rowCount)throw new ApiError(404,'NOT_FOUND','Caso de cobrança indisponível.');
   const current=cs.rows[0],now=new Date().toISOString();
   let outcome:Record<string,unknown>;
   if(p.action==='create'){
    if(!['open','promised'].includes(String(current.status))||BigInt(String(current.outstanding))<=0n)
     throw new ApiError(409,'COLLECTION_CLOSED','Título não admite novo acompanhamento.');
    if((await q('SELECT 1 FROM finance_collection_followups WHERE id=$1',[p.id])).rowCount)
     throw new ApiError(409,'ALREADY_EXISTS','Atividade já existente.');
    await q(`INSERT INTO finance_collection_followups(id,owner_id,case_id,kind,subject,due_on,created_at,updated_at)
     VALUES($1,$2,$3,$4,$5,$6,$7,$7)`,[p.id,ctx!.actorId,caseId,p.kind,p.subject,p.dueOn,now]);
    outcome={ok:true,resource:{type:'financeCollectionFollowup',id:p.id,caseId,status:'open',rowVersion:1}};
   }else{
    const task=await q(`SELECT status,row_version FROM finance_collection_followups
     WHERE id=$1 AND owner_id=$2 AND case_id=$3 FOR UPDATE`,[p.id,ctx!.actorId,caseId]);
    if(!task.rowCount)throw new ApiError(404,'NOT_FOUND','Atividade indisponível.');
    if(task.rows[0].status!=='open')throw new ApiError(409,'INVALID_STATE','Atividade já encerrada.');
    const old=Number(task.rows[0].row_version);
    if(old!==p.expectedVersion)throw new ApiError(409,'VERSION_CONFLICT','Atividade foi alterada.');
    const state=p.action==='complete'?'done':'cancelled';
    await q(`UPDATE finance_collection_followups SET status=$3,completed_note=$4,
      row_version=row_version+1,updated_at=$5 WHERE id=$1 AND owner_id=$2`,
     [p.id,ctx!.actorId,state,p.note,now]);
    outcome={ok:true,resource:{type:'financeCollectionFollowup',id:p.id,caseId,status:state,rowVersion:old+1}};
   }
   await q(`INSERT INTO finance_collection_followup_events(id,owner_id,case_id,followup_id,actor_id,action,row_version,
     request_hash,result,correlation_id,created_at)
    VALUES($1,$2,$3,$4,$2,$5,$6,$7,$8,$9,$10)`,
    [p.key,ctx!.actorId,caseId,p.id,p.action,Number((outcome.resource as {rowVersion:number}).rowVersion),
     hash,JSON.stringify(outcome),ctx!.correlationId,now]);
   return outcome;
  });
  return respond(receipt,ctx,p.action==='create'?201:200);
 }catch(e){return failure(e,ctx);}
}
