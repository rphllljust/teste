import {z} from 'zod';
import {database} from '../../../../../db/raw';
import {outstandingExpression} from '../../../../../lib/projections/operation';
import {lockFinancePeriodScope} from '../../../../../lib/application/finance';
import {ApiError,failure,fingerprint,jsonBody,requestContext,respond,validDate,type RequestContext} from '../../../../../lib/api/http';
export const dynamic='force-dynamic';
const uuid=z.string().uuid(),positive=z.number().int().positive();
const money=z.string().regex(/^[1-9][0-9]{0,9}$/).refine(v=>BigInt(v)<=2147483647n);
const create=z.object({action:z.literal('create'),id:uuid,key:uuid,receivableId:uuid,
 collectionCaseId:uuid.nullable().default(null),reference:z.string().trim().min(3).max(160),
 lines:z.array(z.object({id:uuid,dueOn:z.string().refine(validDate),amountScaled:money}).strict()).min(1).max(24)}).strict();
const cancel=z.object({action:z.literal('cancel'),id:uuid,key:uuid,expectedVersion:positive}).strict();
const schema=z.discriminatedUnion('action',[create,cancel]);
const unpack=(value:unknown)=>typeof value==='string'?JSON.parse(value):value;
export async function GET(request:Request){
 let ctx:RequestContext|undefined;
 try{
  ctx=requestContext(request);
  const query=new URL(request.url).searchParams;
  const f=z.object({page:z.coerce.number().int().min(1).max(10000).default(1),
   status:z.enum(['active','cancelled','all']).default('all'),receivableId:uuid.optional()}).strict().safeParse(Object.fromEntries(query));
  if(!f.success||Array.from(query.keys()).length!==new Set(query.keys()).size)
   throw new ApiError(400,'VALIDATION_FAILED','Filtro de planejamento inválido.');
  const page=f.data.page,status=f.data.status,receivableId=f.data.receivableId;
  const result=await database().transaction(async q=>{
   await q('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');
   let predicate='p.actor_id=$1';const params:unknown[]=[ctx!.actorId];
   if(status!=='all'){params.push(status);predicate+=' AND p.status=$'+params.length;}
   if(receivableId){params.push(receivableId);predicate+=' AND p.receivable_id=$'+params.length;}
   const total=await q('SELECT COUNT(*)::int AS n FROM finance_receivable_plans p WHERE '+predicate,params);
   const rows=await q(`SELECT p.id,p.receivable_id AS "receivableId",p.collection_case_id AS "collectionCaseId",
    p.reference,p.status,p.row_version AS "rowVersion",p.total_scaled::text AS "totalPlannedScaled",
    p.created_at AS "createdAt",r.due_date AS "receivableDueOn",r.amount::text AS "principalScaled",
    (${outstandingExpression})::text AS "outstandingScaled",
    CASE WHEN p.total_scaled>(${outstandingExpression}) THEN TRUE ELSE FALSE END AS "planExceedsCurrentOutstanding",
    (SELECT COALESCE(json_agg(json_build_object('id',l.id,'dueOn',l.due_on,'amountScaled',l.amount_scaled::text,
     'position',l.position) ORDER BY l.position),'[]'::json) FROM finance_receivable_plan_lines l
     WHERE l.plan_id=p.id AND l.actor_id=p.actor_id) AS lines
    FROM finance_receivable_plans p JOIN receivables r ON r.id=p.receivable_id
    JOIN invoices i ON i.id=r.invoice_id JOIN service_orders o ON o.id=i.order_id
    WHERE ${predicate} AND o.owner_id=p.actor_id
    ORDER BY p.created_at DESC,p.id DESC LIMIT 25 OFFSET $${params.length+1}`,[...params,(page-1)*25]);
   return {total:Number(total.rows[0]?.n??0),items:rows.rows};
  });
  return respond({...result,pageInfo:{page,pageSize:25,total:result.total,hasMore:page*25<result.total},
   disclaimer:'Parcelas são compromissos planejados, não comprovam cobrança, recebimento, conciliação ou lançamento contábil. O saldo é calculado do livro financeiro real.'},ctx);
 }catch(e){return failure(e,ctx);}
}
export async function POST(request:Request){
 let ctx:RequestContext|undefined;
 try{
  ctx=requestContext(request,true);
  const parsed=schema.safeParse(await jsonBody(request));
  if(!parsed.success)throw new ApiError(400,'VALIDATION_FAILED','Comando de parcelas inválido.');
  const p=parsed.data;
  const hash=await fingerprint({actor:ctx.actorId,scope:'finance.receivable.plan',payload:p});
  const result=await database().transaction(async q=>{
   await lockFinancePeriodScope(q,ctx!.actorId);
   await q('SELECT pg_advisory_xact_lock(hashtext($1))',[p.key]);
   const old=await q('SELECT actor_id,request_hash,result FROM finance_receivable_plan_events WHERE id=$1',[p.key]);
   if(old.rowCount){
    const event=old.rows[0];
    if(event.actor_id!==ctx!.actorId||event.request_hash!==hash)
     throw new ApiError(409,'IDEMPOTENCY_CONFLICT','Chave de planejamento já utilizada.');
    return {...unpack(event.result),replayed:true};
   }
   const now=new Date().toISOString();
   let receipt:Record<string,unknown>;
   if(p.action==='create'){
    if(new Set(p.lines.map(x=>x.id)).size!==p.lines.length||
       new Set(p.lines.map(x=>x.dueOn)).size!==p.lines.length||
       p.lines.some((x,i)=>i>0&&x.dueOn<=p.lines[i-1].dueOn))
     throw new ApiError(400,'VALIDATION_FAILED','Parcelas devem ter identificadores e vencimentos únicos e crescentes.');
    const total=p.lines.reduce((a,l)=>a+BigInt(l.amountScaled),0n);
    if(total>2147483647n)throw new ApiError(400,'VALIDATION_FAILED','Soma de parcelas excede capacidade monetária.');
    const receivable=await q('SELECT r.id,('+outstandingExpression+')::bigint AS outstanding FROM receivables r '+
      'JOIN invoices i ON i.id=r.invoice_id JOIN service_orders o ON o.id=i.order_id '+
      'WHERE r.id=$1 AND o.owner_id=$2 FOR UPDATE OF r',[p.receivableId,ctx!.actorId]);
    if(!receivable.rowCount)throw new ApiError(404,'NOT_FOUND','Recebível não pertence ao usuário.');
    if(total>BigInt(String(receivable.rows[0].outstanding)))
     throw new ApiError(409,'INSTALLMENTS_EXCEED_OUTSTANDING','Parcelas superam o saldo financeiro efetivo.');
    if(p.collectionCaseId){
     const linked=await q(`SELECT id FROM finance_collection_cases
       WHERE id=$1 AND actor_id=$2 AND receivable_id=$3 AND status IN ('open','promised') FOR SHARE`,
       [p.collectionCaseId,ctx!.actorId,p.receivableId]);
     if(!linked.rowCount)throw new ApiError(409,'COLLECTION_CASE_INACTIVE','Acompanhamento não permite planejamento de parcelas.');
    }
    const active=await q("SELECT id FROM finance_receivable_plans WHERE receivable_id=$1 AND actor_id=$2 AND status='active' FOR UPDATE",
     [p.receivableId,ctx!.actorId]);
    if(active.rowCount)throw new ApiError(409,'INSTALLMENT_PLAN_EXISTS','Cancele o plano ativo antes de substituí-lo.');
    await q(`INSERT INTO finance_receivable_plans(id,actor_id,receivable_id,collection_case_id,reference,total_scaled,
     created_at,updated_at) VALUES($1,$2,$3,$4,$5,$6,$7,$7)`,[p.id,ctx!.actorId,p.receivableId,p.collectionCaseId,p.reference,total.toString(),now]);
    for(let i=0;i<p.lines.length;i++){
     const line=p.lines[i];
     await q(`INSERT INTO finance_receivable_plan_lines(id,plan_id,actor_id,position,due_on,amount_scaled)
      VALUES($1,$2,$3,$4,$5,$6)`,[line.id,p.id,ctx!.actorId,i+1,line.dueOn,line.amountScaled]);
    }
    receipt={ok:true,resource:{type:'receivableInstallmentPlan',id:p.id,status:'active',rowVersion:1},
     receivableId:p.receivableId,totalPlannedScaled:total.toString(),installments:p.lines.length};
   }else{
    const current=await q('SELECT id,status,row_version FROM finance_receivable_plans WHERE id=$1 AND actor_id=$2 FOR UPDATE',
     [p.id,ctx!.actorId]);
    if(!current.rowCount)throw new ApiError(404,'NOT_FOUND','Plano indisponível.');
    if(current.rows[0].status!=='active'||Number(current.rows[0].row_version)!==p.expectedVersion)
     throw new ApiError(409,'VERSION_CONFLICT','Plano encerrado ou versão desatualizada.');
    const update=await q(`UPDATE finance_receivable_plans SET status='cancelled',row_version=row_version+1,updated_at=$3
      WHERE id=$1 AND actor_id=$2 AND row_version=$4 AND status='active' RETURNING row_version`,
      [p.id,ctx!.actorId,now,p.expectedVersion]);
    if(!update.rowCount)throw new ApiError(409,'VERSION_CONFLICT','Plano alterado.');
    receipt={ok:true,resource:{type:'receivableInstallmentPlan',id:p.id,status:'cancelled',
     rowVersion:Number(update.rows[0].row_version)}};
   }
   await q(`INSERT INTO finance_receivable_plan_events(id,plan_id,actor_id,action,request_hash,result,correlation_id,created_at)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8)`,[p.key,p.id,ctx!.actorId,p.action,hash,JSON.stringify(receipt),ctx!.correlationId,now]);
   return receipt;
  });
  return respond(result,ctx,p.action==='create'?201:200);
 }catch(e){return failure(e,ctx);}
}
