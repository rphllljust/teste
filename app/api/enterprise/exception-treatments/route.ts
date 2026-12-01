import {z} from 'zod';
import {database} from '../../../../db/raw';
import {isPersistedExceptionOpen} from '../exceptions/route';
import {ApiError,failure,fingerprint,jsonBody,requestContext,respond,validDate,type RequestContext} from '../../../../lib/api/http';

export const dynamic='force-dynamic';
const uuid=z.string().uuid();
const who=z.string().trim().min(8).max(200).regex(/^[a-zA-Z0-9_.:@-]+$/);
const base={key:uuid,tenantId:uuid};
const command=z.discriminatedUnion('action',[
 z.object({...base,action:z.literal('assign'),id:uuid,category:z.string().trim().min(2).max(60),
  ruleCode:z.string().trim().min(3).max(100),entityId:z.string().trim().min(1).max(200),
  assigneeActorId:who,dueOn:z.string().refine(validDate)}).strict(),
 z.object({...base,action:z.literal('start'),id:uuid,expectedVersion:z.number().int().positive()}).strict(),
 z.object({...base,action:z.literal('submit'),id:uuid,expectedVersion:z.number().int().positive(),
  evidenceReference:z.string().trim().min(4).max(160)}).strict(),
 z.object({...base,action:z.literal('verify'),id:uuid,expectedVersion:z.number().int().positive()}).strict(),
 z.object({...base,action:z.literal('close'),id:uuid,expectedVersion:z.number().int().positive()}).strict(),
 z.object({...base,action:z.literal('reopen'),id:uuid,expectedVersion:z.number().int().positive()}).strict(),
]);
type Query=(sql:string,params?:unknown[])=>Promise<{rows:Array<Record<string,unknown>>;rowCount?:number|null}>;
type Treatment={id:string;tenant_id:string;owner_id:string;category:string;rule_code:string;entity_id:string;
 status:'assigned'|'in_progress'|'submitted'|'verified'|'closed';
 assignee_actor_id:string;assigned_by_actor_id:string;submitted_by_actor_id:string|null;verified_by_actor_id:string|null;
 row_version:number};
async function member(q:Query,tenantId:string,actorId:string){
 const a=await q("SELECT m.role FROM enterprise_tenant_memberships m "+
 "JOIN enterprise_tenants t ON t.id=m.tenant_id AND t.status='active' "+
 "WHERE m.tenant_id=$1 AND m.actor_id=$2 AND m.status='active' FOR SHARE OF m,t",
 [tenantId,actorId]);
 if(!a.rows.length)throw new ApiError(404,'NOT_FOUND','Empresa não autorizada.');
 return String(a.rows[0].role);
}
async function memberTarget(q:Query,tenantId:string,actorId:string){
 const a=await q("SELECT 1 FROM enterprise_tenant_memberships "+
 "WHERE tenant_id=$1 AND actor_id=$2 AND status='active' FOR SHARE",[tenantId,actorId]);
 if(!a.rows.length)throw new ApiError(409,'INVALID_ASSIGNEE','Responsável não pertence à empresa.');
}

export async function GET(request:Request){
 let ctx:RequestContext|undefined;
 try{
  ctx=requestContext(request);
  const p=new URL(request.url).searchParams;
  const q=z.object({tenantId:uuid,page:z.coerce.number().int().min(1).max(10000).default(1),
    status:z.enum(['all','assigned','in_progress','submitted','verified','closed']).default('all')}).strict()
    .safeParse(Object.fromEntries(p));
  if(!q.success)throw new ApiError(400,'VALIDATION_FAILED','Consulta de tratamentos inválida.');
  const {tenantId,page,status}=q.data;
  const results=await database().transaction(async query=>{
   await query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');
   const role=await member(query,tenantId,ctx!.actorId);
   const owner=role==='owner'||role==='admin';
   const where=" WHERE t.tenant_id=$1 AND ($2='all' OR t.status=$2) "+
      (owner?'':"AND t.assignee_actor_id=$4 ");
   const values:unknown[]=[tenantId,status];
   const params=owner?[...values,26,(page-1)*25]:[...values,26,ctx!.actorId,(page-1)*25];
   const records=await query("SELECT t.id,t.owner_id AS \"ownerId\",t.category,t.rule_code AS \"ruleCode\","+
     "t.entity_id AS \"entityId\",t.status,t.assignee_actor_id AS \"assigneeActorId\","+
     "t.evidence_reference AS \"evidenceReference\",t.due_on::text AS \"dueOn\","+
     "t.row_version AS \"rowVersion\",t.submitted_by_actor_id AS \"submittedBy\","+
     "t.verified_by_actor_id AS \"verifiedBy\" "+
     "FROM enterprise_exception_treatments t"+where+
     " ORDER BY t.due_on,t.id LIMIT $3 OFFSET $"+(owner?'4':'5'),params);
   return {items:records.rows.slice(0,25),pageInfo:{page,hasMore:records.rows.length>25}};
  });
  return respond({...results,scope:'active_tenant_membership',source:'persisted_treatment_events',
   warning:'Aprovação de tratamento não equivale à certificação do lançamento ou do banco.'},ctx);
 }catch(error){return failure(error,ctx);}
}
export async function POST(request:Request){
 let ctx:RequestContext|undefined;
 try{
  ctx=requestContext(request,true);
  const parsed=command.safeParse(await jsonBody(request));
  if(!parsed.success)throw new ApiError(400,'VALIDATION_FAILED','Comando de tratamento inválido.');
  const data=parsed.data;
  const hash=await fingerprint({actor:ctx.actorId,data});
  const result=await database().transaction(async q=>{
   const role=await member(q,data.tenantId,ctx!.actorId);
   const owner=role==='owner';
   const reserved=await q(
    "INSERT INTO business_commands(id,actor_id,entity_type,entity_id,command,request_hash,result,correlation_id,created_at) "+
    "VALUES($1,$2,'enterpriseExceptionTreatment',$3,$4,$5,'',$6,$7) "+
    "ON CONFLICT(id) DO NOTHING RETURNING id",
    [data.key,ctx!.actorId,data.id,data.action,hash,ctx!.correlationId,new Date().toISOString()]);
   if(!reserved.rowCount){
    const previous=await q('SELECT actor_id,entity_type,entity_id,request_hash,result FROM business_commands WHERE id=$1',
      [data.key]);
    const v=previous.rows[0];
    if(!v||v.actor_id!==ctx!.actorId||v.entity_type!=='enterpriseExceptionTreatment'||
      v.entity_id!==data.id||v.request_hash!==hash||!v.result)
      throw new ApiError(409,'IDEMPOTENCY_CONFLICT','Chave de comando já utilizada.');
    return {...JSON.parse(String(v.result)),replayed:true};
   }
   const now=new Date().toISOString(),today=now.slice(0,10);
   const prior=await q('SELECT * FROM enterprise_exception_treatments WHERE id=$1 AND tenant_id=$2 FOR UPDATE',
    [data.id,data.tenantId]);
   let current=prior.rows[0] as Treatment|undefined;
   let state:Treatment['status'],from:string|null=current?.status??null,evidence:string|null=null;
   if(data.action==='assign'){
    if(!owner)throw new ApiError(403,'FORBIDDEN','Somente o proprietário atribui pendências.');
    if(current)throw new ApiError(409,'TREATMENT_EXISTS','Tratamento já registrado.');
    if(data.dueOn<today)throw new ApiError(400,'VALIDATION_FAILED','Prazo não pode estar vencido.');
    await memberTarget(q,data.tenantId,data.assigneeActorId);
    const exists=await isPersistedExceptionOpen(q,ctx!.actorId,data.category,data.ruleCode,data.entityId,today);
    if(!exists)throw new ApiError(409,'EXCEPTION_NOT_OPEN','A ocorrência não existe mais no livro de origem.');
    const unique=await q("SELECT id FROM enterprise_exception_treatments "+
      "WHERE owner_id=$1 AND category=$2 AND rule_code=$3 AND entity_id=$4 FOR UPDATE",
      [ctx!.actorId,data.category,data.ruleCode,data.entityId]);
    if(unique.rows.length)throw new ApiError(409,'TREATMENT_EXISTS','Esta ocorrência já possui tratamento.');
    await q("INSERT INTO enterprise_exception_treatments "+
     "(id,tenant_id,owner_id,category,rule_code,entity_id,status,assignee_actor_id,assigned_by_actor_id,due_on) "+
     "VALUES($1,$2,$3,$4,$5,$6,'assigned',$7,$8,$9)",
      [data.id,data.tenantId,ctx!.actorId,data.category,data.ruleCode,data.entityId,data.assigneeActorId,ctx!.actorId,data.dueOn]);
    state='assigned';
   }else{
    if(!current)throw new ApiError(404,'NOT_FOUND','Tratamento indisponível.');
    if(current.row_version!==data.expectedVersion)
      throw new ApiError(409,'VERSION_CONFLICT','Tratamento alterado. Recarregue.');
    const assigned=current.assignee_actor_id===ctx!.actorId;
    if(data.action==='start'){
      if(current.status!=='assigned'||!assigned)throw new ApiError(409,'INVALID_STATE','Somente responsável inicia tratamento atribuído.');
      state='in_progress';
    }else if(data.action==='submit'){
      if(current.status!=='in_progress'||!assigned)throw new ApiError(409,'INVALID_STATE','Somente responsável apresenta evidência.');
      state='submitted';evidence=data.evidenceReference;
    }else if(data.action==='verify'){
      if(current.status!=='submitted'||!owner)
        throw new ApiError(409,'INVALID_STATE','Verificação exige proprietário e tratamento submetido.');
      if(current.submitted_by_actor_id===ctx!.actorId)
        throw new ApiError(409,'SEGREGATION_OF_DUTIES','O autor da evidência não pode verificá-la.');
      if(await isPersistedExceptionOpen(q,current.owner_id,current.category,current.rule_code,current.entity_id,today))
        throw new ApiError(409,'EXCEPTION_STILL_OPEN','O fato persistido ainda viola a regra.');
      state='verified';
    }else if(data.action==='close'){
      if(current.status!=='verified'||!owner)throw new ApiError(409,'INVALID_STATE','Verificação independente obrigatória.');
      if(await isPersistedExceptionOpen(q,current.owner_id,current.category,current.rule_code,current.entity_id,today))
        throw new ApiError(409,'EXCEPTION_STILL_OPEN','O problema reapareceu, não pode ser encerrado.');
      state='closed';
    }else{
      if(current.status!=='closed'||!owner)throw new ApiError(409,'INVALID_STATE','Somente caso encerrado pode ser reaberto.');
      if(!await isPersistedExceptionOpen(q,current.owner_id,current.category,current.rule_code,current.entity_id,today))
        throw new ApiError(409,'NO_ACTIVE_EXCEPTION','O problema não reapareceu.');
      state='assigned';
    }
    await q(
      'UPDATE enterprise_exception_treatments SET status=$1,row_version=row_version+1,'+
      'updated_at=$2,submitted_by_actor_id=CASE WHEN $3::text IS NOT NULL THEN $4 ELSE submitted_by_actor_id END,'+
      'evidence_reference=COALESCE($3,evidence_reference),'+
      "verified_by_actor_id=CASE WHEN $1='verified' THEN $4 WHEN $1='assigned' THEN NULL ELSE verified_by_actor_id END "+
      'WHERE id=$5 AND tenant_id=$6',
      [state,now,evidence,ctx!.actorId,data.id,data.tenantId]);
   }
   await q("INSERT INTO enterprise_exception_treatment_events"+
     "(id,treatment_id,owner_id,actor_id,action,from_status,to_status,evidence_reference,correlation_id,created_at) "+
     "VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)",
     [crypto.randomUUID(),data.id,current?.owner_id??ctx!.actorId,ctx!.actorId,data.action,from,state,evidence,ctx!.correlationId,now]);
   const receipt={id:data.id,status:state,rowVersion:(current?.row_version??0)+1,readOnlySource:true};
   await q('UPDATE business_commands SET result=$1 WHERE id=$2 AND actor_id=$3',
     [JSON.stringify(receipt),data.key,ctx!.actorId]);
   return {...receipt,replayed:false};
  });
  return respond(result,ctx,result.replayed?200:201);
 }catch(error){return failure(error,ctx);}
}
