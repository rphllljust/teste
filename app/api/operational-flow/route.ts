import { z } from 'zod';
import type { QueryResult } from 'pg';
import { database, databasePool } from '../../../db/raw';
import { ApiError, failure, fingerprint, jsonBody, requestContext, respond, validDate, type RequestContext } from '../../../lib/api/http';
import { parseAmount } from '../../../lib/domain/orders';
import { quantityScaled, resourceKinds } from '../../../lib/domain/execution';
import { nextState, needTransitionTable, assignmentTransitionTable, orderTransitionTable, canPerformAssignedWork } from '../../../lib/domain/operational-flow';

export const dynamic = 'force-dynamic';
const uuid = z.string().uuid();
const version = z.number().int().positive();
const key = uuid;
const common = {key};
const needFields = {clientId:uuid,clientVersion:version,title:z.string().trim().min(3).max(160),description:z.string().trim().min(3).max(4000),category:z.enum(['Locação','Serviços','Transporte','Obra']),dueDate:z.string().nullable().refine(value=>value===null||validDate(value))};
const mutation = z.discriminatedUnion('action',[
 z.object({action:z.literal('createNeed'),...common,...needFields}).strict(),
 z.object({action:z.literal('submitNeed'),...common,needId:uuid,version}).strict(),
 z.object({action:z.literal('approveNeed'),...common,needId:uuid,version}).strict(),
 z.object({action:z.literal('rejectNeed'),...common,needId:uuid,version,reason:z.string().trim().min(3).max(300)}).strict(),
 z.object({action:z.literal('convertNeed'),...common,needId:uuid,version}).strict(),
 z.object({action:z.literal('authorizeOrder'),...common,orderId:uuid,version}).strict(),
 z.object({action:z.literal('assign'),...common,orderId:uuid,assigneeActorId:z.string().min(1).max(200)}).strict(),
 z.object({action:z.literal('accept'),...common,assignmentId:uuid,version}).strict(),
 z.object({action:z.literal('decline'),...common,assignmentId:uuid,version,reason:z.string().trim().min(3).max(300)}).strict(),
 z.object({action:z.literal('revoke'),...common,assignmentId:uuid,version,reason:z.string().trim().min(3).max(300)}).strict(),
 z.object({action:z.literal('startWork'),...common,orderId:uuid,version}).strict(),
 z.object({action:z.literal('reportWork'),...common,orderId:uuid,version,resourceKind:z.enum(resourceKinds),description:z.string().trim().min(3).max(1000),quantity:z.string().regex(/^\d+(?:[,.]\d{1,6})?$/).max(24),unit:z.string().trim().min(1).max(20),resourceReference:z.string().trim().min(3).max(160).nullable(),effectiveDate:z.string().refine(validDate),reference:z.string().trim().min(3).max(160)}).strict(),
 z.object({action:z.literal('voidWork'),...common,orderId:uuid,version,executionId:uuid,reason:z.string().trim().min(3).max(300)}).strict(),
 z.object({action:z.literal('finishWork'),...common,orderId:uuid,version}).strict(),
 z.object({action:z.literal('createMeasurement'),...common,orderId:uuid,executionId:uuid,description:z.string().trim().min(3).max(1000),amount:z.string().regex(/^\d{1,10}(?:,\d{1,4})?$/)}).strict(),
 z.object({action:z.literal('submitMeasurement'),...common,measurementId:uuid,version}).strict(),
]);
type Command = z.infer<typeof mutation>;
type Tx = (sql:string,params?:unknown[])=>Promise<QueryResult>;
type RecordRow = Record<string,unknown>;
function str(v:unknown){return String(v??'');}
function number(v:unknown){return Number(v);}
function failNotFound(kind:string):never{throw new ApiError(404,'NOT_FOUND',`${kind} não encontrado ou sem acesso autorizado.`);}
function state(from:string,cmd:string,table:Record<string,Record<string,string>>){const to=nextState(table,from,cmd);if(!to)throw new ApiError(409,'INVALID_STATE',`Transição ${cmd} não permitida no estado ${from}.`);return to;}
function assertVersion(row:RecordRow,expected:number){if(number(row.row_version??row.version)!==expected)throw new ApiError(409,'VERSION_CONFLICT','O registro mudou. Recarregue os dados.');}
async function one(q:Tx,sql:string,args:unknown[]):Promise<RecordRow|null>{return (await q(sql,args)).rows[0]??null;}
async function replay(q:Tx,table:'operational_need_events'|'operational_assignment_events'|'order_events'|'field_measurement_events',keyId:string,hash:string,actor:string){
 const row=await one(q,`SELECT actor_id,request_hash,result FROM ${table} WHERE id=$1`,[keyId]);
 if(!row)return null;
 if(row.actor_id!==actor||row.request_hash!==hash||!row.result)throw new ApiError(409,'IDEMPOTENCY_CONFLICT','Chave já utilizada para outra operação.');
 return JSON.parse(str(row.result)) as Record<string,unknown>;
}
async function appendNeedEvent(q:Tx,p:{key:string;needId:string;actor:string;command:string;from:string|null;to:string;hash:string;result:object;correlationId:string;now:string}){
 await q(`INSERT INTO operational_need_events(id,need_id,actor_id,command,from_status,to_status,request_hash,result,correlation_id,created_at)
  VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,[p.key,p.needId,p.actor,p.command,p.from,p.to,p.hash,JSON.stringify(p.result),p.correlationId,p.now]);
}
async function appendAssignmentEvent(q:Tx,p:{key:string;assignmentId:string;orderId:string;actor:string;command:string;from:string|null;to:string;hash:string;result:object;correlationId:string;now:string}){
 await q(`INSERT INTO operational_assignment_events(id,assignment_id,order_id,actor_id,command,from_status,to_status,request_hash,result,correlation_id,created_at)
  VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,[p.key,p.assignmentId,p.orderId,p.actor,p.command,p.from,p.to,p.hash,JSON.stringify(p.result),p.correlationId,p.now]);
}
async function appendOrderEvent(q:Tx,p:{key:string;orderId:string;actor:string;command:string;version:number;hash:string;result:object;correlationId:string;now:string}){
 await q(`INSERT INTO order_events(id,order_id,command,version,created_at,actor_id,request_hash,target_id,result,correlation_id)
  VALUES($1,$2,$3,$4,$5,$6,$7,$2,$8,$9)`,[p.key,p.orderId,p.command,p.version,p.now,p.actor,p.hash,JSON.stringify(p.result),p.correlationId]);
}
async function ownedNeed(q:Tx,id:string,actor:string){const row=await one(q,'SELECT * FROM operational_service_needs WHERE id=$1 AND owner_id=$2 FOR UPDATE',[id,actor]);if(!row)failNotFound('Necessidade');return row;}
async function ownedOrder(q:Tx,id:string,actor:string){const row=await one(q,'SELECT * FROM service_orders WHERE id=$1 AND owner_id=$2 FOR UPDATE',[id,actor]);if(!row)failNotFound('Ordem');return row;}
async function assignedOrder(q:Tx,id:string,actor:string){
 const row=await one(q,`SELECT o.*,a.id AS assignment_id,a.assignee_actor_id,a.status AS assignment_status
  FROM service_orders o JOIN operational_order_assignments a ON a.order_id=o.id
  WHERE o.id=$1 AND a.assignee_actor_id=$2 AND a.status='accepted' AND a.owner_id=o.owner_id
  AND EXISTS (
    SELECT 1 FROM enterprise_tenant_memberships manager
    JOIN enterprise_tenant_memberships worker ON worker.tenant_id=manager.tenant_id
    JOIN enterprise_tenants tenant ON tenant.id=manager.tenant_id
    WHERE manager.actor_id=o.owner_id AND manager.status='active'
      AND worker.actor_id=a.assignee_actor_id AND worker.status='active'
      AND tenant.status='active'
  )
  ORDER BY a.assigned_at DESC LIMIT 1 FOR UPDATE OF o,a`,[id,actor]);
 if(!row)failNotFound('Atribuição ativa');return row;
}
function pageParams(request:Request){const search=new URL(request.url).searchParams,section=search.get('section')??'dashboard',page=Number(search.get('page')??'1'),pageSize=Number(search.get('pageSize')??'25');if(!Number.isInteger(page)||page<1||!Number.isInteger(pageSize)||pageSize<1||pageSize>50)throw new ApiError(400,'VALIDATION_FAILED','Paginação inválida.');const q=(search.get('q')??'').trim();if(q.length>160)throw new ApiError(400,'VALIDATION_FAILED','Busca muito longa.');return{section,page,pageSize,offset:(page-1)*pageSize,q,orderId:search.get('orderId')};}
function pageResult(items:RecordRow[],total:number,page:number,pageSize:number){return{items,total,page,pageSize,pageInfo:{total,page,limit:pageSize,hasMore:page*pageSize<total}};}
export async function GET(request:Request):Promise<Response>{let context:RequestContext|undefined;try{
 context=requestContext(request);const {section,page,pageSize,offset,q,orderId}=pageParams(request),db=databasePool(),actor=context.actorId;
 const match='%'+q.replace(/[\\%_]/g,'\\$&')+'%';
 if(section==='dashboard'){
  const r=await db.query(`SELECT
    (SELECT count(*)::int FROM operational_service_needs WHERE owner_id=$1 AND status NOT IN ('converted','rejected')) AS needs_open,
    (SELECT count(*)::int FROM service_orders WHERE owner_id=$1) AS orders_total,
    (SELECT count(*)::int FROM service_orders WHERE owner_id=$1 AND status='executing') AS orders_executing,
    (SELECT count(*)::int FROM operational_order_assignments WHERE assignee_actor_id=$1 AND status IN ('assigned','accepted')) AS personal_inbox,
    (SELECT count(*)::int FROM measurements m JOIN service_orders o ON o.id=m.order_id WHERE o.owner_id=$1 AND m.status='draft') AS pending_measurements`,[actor]);
  return respond({summary:r.rows[0],generatedAt:new Date().toISOString()},context);
 }
 if(section==='clients'){
  const rows=await db.query('SELECT id,legal_name,row_version FROM clients WHERE owner_id=$1 AND status=\'active\' ORDER BY legal_name,id LIMIT 50',[actor]);
  return respond({items:rows.rows},context);
 }
 if(section==='workers'){
  const rows=await db.query(`SELECT DISTINCT worker.actor_id,worker.role FROM enterprise_tenant_memberships owner
    JOIN enterprise_tenant_memberships worker ON worker.tenant_id=owner.tenant_id
    JOIN enterprise_tenants tenant ON tenant.id=owner.tenant_id
    WHERE owner.actor_id=$1 AND owner.status='active' AND worker.status='active' AND tenant.status='active'
      AND worker.actor_id<>$1 ORDER BY worker.actor_id LIMIT 50`,[actor]);
  return respond({items:rows.rows},context);
 }
 if(section==='needs'){
  const where="owner_id=$1 AND ($2='' OR title ILIKE $3 ESCAPE '\\' OR description ILIKE $3 ESCAPE '\\')",args=[actor,q,match];
  const [rows,count]=await Promise.all([db.query(`SELECT * FROM operational_service_needs WHERE ${where} ORDER BY created_at DESC,id DESC LIMIT $4 OFFSET $5`,[...args,pageSize,offset]),db.query(`SELECT count(*)::int AS n FROM operational_service_needs WHERE ${where}`,args)]);
  return respond(pageResult(rows.rows,number(count.rows[0]?.n),page,pageSize),context);
 }
 if(section==='inbox'){
  const where="a.assignee_actor_id=$1 AND ($2='' OR o.title ILIKE $3 ESCAPE '\\' OR o.client ILIKE $3 ESCAPE '\\')",args=[actor,q,match];
  const from=`FROM operational_order_assignments a JOIN service_orders o ON o.id=a.order_id AND o.owner_id=a.owner_id WHERE ${where}`;
  const [rows,count]=await Promise.all([db.query(`SELECT a.id,a.order_id,a.status,a.row_version,a.assigned_at,o.title,o.client,o.category,o.due_date,o.status AS order_status,o.version AS order_version ${from} ORDER BY a.assigned_at DESC,a.id DESC LIMIT $4 OFFSET $5`,[...args,pageSize,offset]),db.query(`SELECT count(*)::int AS n ${from}`,args)]);
  return respond(pageResult(rows.rows,number(count.rows[0]?.n),page,pageSize),context);
 }
 if(section==='assignments'){
  const from=`FROM operational_order_assignments a JOIN service_orders o ON o.id=a.order_id AND o.owner_id=a.owner_id WHERE a.owner_id=$1`;
  const [rows,count]=await Promise.all([db.query(`SELECT a.*,o.title,o.status AS order_status ${from} ORDER BY a.assigned_at DESC,a.id DESC LIMIT $2 OFFSET $3`,[actor,pageSize,offset]),db.query(`SELECT count(*)::int AS n ${from}`,[actor])]);
  return respond(pageResult(rows.rows,number(count.rows[0]?.n),page,pageSize),context);
 }
 if(section==='orders'){
  const from=`FROM service_orders o WHERE (o.owner_id=$1 OR EXISTS (SELECT 1 FROM operational_order_assignments a WHERE a.order_id=o.id AND a.owner_id=o.owner_id AND a.assignee_actor_id=$1 AND a.status IN ('assigned','accepted','completed'))) AND ($2='' OR o.title ILIKE $3 ESCAPE '\\' OR o.client ILIKE $3 ESCAPE '\\')`;
  const [rows,count]=await Promise.all([db.query(`SELECT o.id,o.title,o.client,o.category,o.due_date,o.status,o.version,o.created_at, (o.owner_id=$1) AS is_owner ${from} ORDER BY o.created_at DESC,o.id DESC LIMIT $4 OFFSET $5`,[actor,q,match,pageSize,offset]),db.query(`SELECT count(*)::int AS n ${from}`,[actor,q,match])]);
  return respond(pageResult(rows.rows,number(count.rows[0]?.n),page,pageSize),context);
 }
 if(section==='order'){
  if(!orderId||!uuid.safeParse(orderId).success)throw new ApiError(400,'VALIDATION_FAILED','Ordem requerida.');
  const row=await db.query(`SELECT o.id,o.title,o.client,o.status,o.version,o.owner_id=$1 AS is_owner
    FROM service_orders o WHERE o.id=$2 AND (o.owner_id=$1 OR EXISTS(
      SELECT 1 FROM operational_order_assignments a WHERE a.order_id=o.id AND a.owner_id=o.owner_id
      AND a.assignee_actor_id=$1 AND a.status='accepted')) LIMIT 1`,[actor,orderId]);
  if(!row.rows.length)failNotFound('Ordem');return respond({order:row.rows[0]},context);
 }
 if(section==='production'){
  if(!orderId||!uuid.safeParse(orderId).success)throw new ApiError(400,'VALIDATION_FAILED','Ordem requerida.');
  const access=`EXISTS (SELECT 1 FROM service_orders o WHERE o.id=$2 AND (o.owner_id=$1 OR EXISTS (SELECT 1 FROM operational_order_assignments a WHERE a.order_id=o.id AND a.owner_id=o.owner_id AND a.assignee_actor_id=$1 AND a.status IN ('accepted','completed'))))`;
  const allowed=await db.query(`SELECT ${access} AS allowed, EXISTS (SELECT 1 FROM service_orders o WHERE o.id=$2 AND o.owner_id=$1) AS can_measure`,[actor,orderId]);if(!allowed.rows[0]?.allowed)failNotFound('Ordem');
  const from=`FROM execution_entries e WHERE e.order_id=$2 AND e.kind='report'`;
  const [rows,count]=await Promise.all([db.query(`SELECT e.id,e.description,e.resource_kind,e.quantity,e.unit,e.effective_date,e.reference,e.actor_id,e.created_at, EXISTS(SELECT 1 FROM execution_entries v WHERE v.reverses_id=e.id) AS corrected, EXISTS(SELECT 1 FROM measurements m WHERE m.execution_entry_id=e.id) AS measured ${from} ORDER BY e.created_at DESC,e.id DESC LIMIT $3 OFFSET $4`,[actor,orderId,pageSize,offset]),db.query(`SELECT count(*)::int AS n ${from}`,[actor,orderId])]);
  return respond({...pageResult(rows.rows,number(count.rows[0]?.n),page,pageSize),canMeasure:Boolean(allowed.rows[0]?.can_measure)},context);
 }
 if(section==='measurements'){
  const from=`FROM measurements m JOIN service_orders o ON o.id=m.order_id AND o.owner_id=$1`;
  const [rows,count]=await Promise.all([db.query(`SELECT m.id,m.order_id,m.execution_entry_id,m.description,m.amount,m.status,m.version,m.created_at,o.title AS order_title ${from} ORDER BY m.created_at DESC,m.id DESC LIMIT $2 OFFSET $3`,[actor,pageSize,offset]),db.query(`SELECT count(*)::int AS n ${from}`,[actor])]);
  return respond(pageResult(rows.rows,number(count.rows[0]?.n),page,pageSize),context);
 }
 throw new ApiError(400,'VALIDATION_FAILED','Consulta operacional desconhecida.');
 }catch(error){return failure(error,context);}}

export async function POST(request:Request):Promise<Response>{let context:RequestContext|undefined;try{
 context=requestContext(request,true);const parsed=mutation.safeParse(await jsonBody(request));if(!parsed.success)throw new ApiError(400,'VALIDATION_FAILED','Comando operacional inválido.');
 const p:Command=parsed.data,actor=context.actorId,hash=await fingerprint({actor,domain:'operationalFlow.v1',payload:p});
 const result=await database().transaction(async (query:Tx)=>{
  const now=new Date().toISOString(),base={key:p.key,actor,hash,correlationId:context!.correlationId,now};
  if(p.action==='createNeed'){
   const prior=await replay(query,'operational_need_events',p.key,hash,actor);if(prior)return{...prior,replayed:true};
   const client=await one(query,"SELECT id,row_version,status FROM clients WHERE id=$1 AND owner_id=$2 FOR SHARE",[p.clientId,actor]);
   if(!client)failNotFound('Cliente');if(client.status!=='active')throw new ApiError(409,'INVALID_STATE','Cliente inativo.');assertVersion(client,p.clientVersion);
   const id=crypto.randomUUID(),receipt={ok:true,resource:{type:'serviceNeed',id,rowVersion:1},refreshPolicy:['serviceNeeds.worklist']};
   await query(`INSERT INTO operational_service_needs(id,owner_id,requester_id,client_id,client_version,title,description,category,due_date,status,row_version,created_at,updated_at) VALUES($1,$2,$2,$3,$4,$5,$6,$7,$8,'draft',1,$9,$9)`,[id,actor,p.clientId,p.clientVersion,p.title,p.description,p.category,p.dueDate,now]);
   await appendNeedEvent(query,{...base,needId:id,command:'create',from:null,to:'draft',result:receipt});return receipt;
  }
  if(p.action==='submitNeed'||p.action==='approveNeed'||p.action==='rejectNeed'||p.action==='convertNeed'){
   if(!('needId' in p))throw new ApiError(400,'VALIDATION_FAILED','Necessidade ausente.');
   const prior=await replay(query,'operational_need_events',p.key,hash,actor);if(prior)return{...prior,replayed:true};
   const need=await ownedNeed(query,p.needId,actor);assertVersion(need,p.version);
   const command={submitNeed:'submit',approveNeed:'approve',rejectNeed:'reject',convertNeed:'convert'}[p.action] as string;
   const to=state(str(need.status),command,needTransitionTable),nextVersion=number(need.row_version)+1;
   let orderId:string|null=null;
   if(p.action==='convertNeed'){
    const client=await one(query,"SELECT id,legal_name,row_version,status FROM clients WHERE id=$1 AND owner_id=$2 FOR SHARE",[need.client_id,actor]);
    if(!client||client.status!=='active')throw new ApiError(409,'INVALID_CLIENT','Cliente indisponível.');
    assertVersion(client,number(need.client_version));
    orderId=crypto.randomUUID();
    await query(`INSERT INTO service_orders(id,title,client,category,description,due_date,created_at,client_id,owner_id,status,version) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,'draft',1)`,[orderId,need.title,client.legal_name,need.category,need.description,need.due_date,now,need.client_id,actor]);
    // Native order event ID equals the new OS ID, matching the existing create contract.
    const nativeReceipt={id:orderId,ok:true,resource:{type:'serviceOrder',id:orderId,rowVersion:1},sourceNeedId:p.needId};
    await appendOrderEvent(query,{...base,key:orderId,orderId,command:'create',version:1,result:nativeReceipt});
   }
   const receipt={ok:true,resource:{type:'serviceNeed',id:p.needId,rowVersion:nextVersion,status:to,orderId},...(p.action==='rejectNeed'?{reason:p.reason}:{})};
   await query('UPDATE operational_service_needs SET status=$1,row_version=$2,updated_at=$3,order_id=COALESCE($4,order_id) WHERE id=$5',[to,nextVersion,now,orderId,p.needId]);
   await appendNeedEvent(query,{...base,needId:p.needId,command,from:str(need.status),to,result:receipt});return receipt;
  }
  if(p.action==='authorizeOrder'){
   const prior=await replay(query,'order_events',p.key,hash,actor);if(prior)return{...prior,replayed:true};
   const order=await ownedOrder(query,p.orderId,actor);assertVersion(order,p.version);const to=state(str(order.status),'authorize',orderTransitionTable),nextVersion=number(order.version)+1;
   const receipt={ok:true,resource:{type:'serviceOrder',id:p.orderId,rowVersion:nextVersion,status:to}};
   await query('UPDATE service_orders SET status=$1,version=$2 WHERE id=$3',[to,nextVersion,p.orderId]);
   await appendOrderEvent(query,{...base,orderId:p.orderId,command:'authorize',version:nextVersion,result:receipt});return receipt;
  }
  if(p.action==='assign'){
   const prior=await replay(query,'operational_assignment_events',p.key,hash,actor);if(prior)return{...prior,replayed:true};
   if(p.assigneeActorId===actor)throw new ApiError(403,'IDENTITY_REQUIRED','A conta proprietária não pode substituir o funcionário.');
   const order=await ownedOrder(query,p.orderId,actor);
   if(!['authorized','executing'].includes(str(order.status)))throw new ApiError(409,'INVALID_STATE','Autorize a ordem antes da atribuição.');
   const member=await one(query,`SELECT 1 AS allowed FROM enterprise_tenant_memberships owner
     JOIN enterprise_tenant_memberships worker ON worker.tenant_id=owner.tenant_id
     JOIN enterprise_tenants tenant ON tenant.id=owner.tenant_id
     WHERE owner.actor_id=$1 AND owner.status='active' AND worker.actor_id=$2 AND worker.status='active' AND tenant.status='active' LIMIT 1`,[actor,p.assigneeActorId]);
   if(!member)throw new ApiError(403,'MEMBERSHIP_REQUIRED','A atribuição exige contas individuais ativas na mesma empresa.');
   const active=await one(query,"SELECT id FROM operational_order_assignments WHERE order_id=$1 AND assignee_actor_id=$2 AND status IN ('assigned','accepted') FOR UPDATE",[p.orderId,p.assigneeActorId]);
   if(active)throw new ApiError(409,'ALREADY_ASSIGNED','Já existe atribuição ativa para esta identidade.');
   const id=crypto.randomUUID(),receipt={ok:true,resource:{type:'assignment',id,orderId:p.orderId,assigneeActorId:p.assigneeActorId,rowVersion:1,status:'assigned'}};
   await query("INSERT INTO operational_order_assignments(id,owner_id,order_id,assignee_actor_id,assigned_by,status,row_version,assigned_at,updated_at) VALUES($1,$2,$3,$4,$2,'assigned',1,$5,$5)",[id,actor,p.orderId,p.assigneeActorId,now]);
   await appendAssignmentEvent(query,{...base,assignmentId:id,orderId:p.orderId,command:'assign',from:null,to:'assigned',result:receipt});return receipt;
  }
  if(p.action==='accept'||p.action==='decline'||p.action==='revoke'){
   if(!('assignmentId' in p))throw new ApiError(400,'VALIDATION_FAILED','Atribuição ausente.');
   const prior=await replay(query,'operational_assignment_events',p.key,hash,actor);if(prior)return{...prior,replayed:true};
   const assignment=await one(query,'SELECT * FROM operational_order_assignments WHERE id=$1 FOR UPDATE',[p.assignmentId]);
   if(!assignment)failNotFound('Atribuição');
   const manager=p.action==='revoke';
   if(manager?assignment.owner_id!==actor:assignment.assignee_actor_id!==actor)failNotFound('Atribuição');
   if(!manager){
    const liveMembership=await one(query,`SELECT 1 AS allowed FROM enterprise_tenant_memberships owner
      JOIN enterprise_tenant_memberships worker ON worker.tenant_id=owner.tenant_id
      JOIN enterprise_tenants tenant ON tenant.id=owner.tenant_id
      WHERE owner.actor_id=$1 AND owner.status='active' AND worker.actor_id=$2
        AND worker.status='active' AND tenant.status='active' LIMIT 1`,[assignment.owner_id,actor]);
    if(!liveMembership)throw new ApiError(403,'MEMBERSHIP_REQUIRED','A atribuição exige vínculo empresarial ativo.');
   }
   assertVersion(assignment,p.version);
   const to=state(str(assignment.status),p.action,assignmentTransitionTable),nextVersion=number(assignment.row_version)+1;
   const receipt={ok:true,resource:{type:'assignment',id:p.assignmentId,rowVersion:nextVersion,status:to},...(p.action==='decline'||p.action==='revoke'?{reason:p.reason}:{})};
   await query('UPDATE operational_order_assignments SET status=$1,row_version=$2,updated_at=$3 WHERE id=$4',[to,nextVersion,now,p.assignmentId]);
   await appendAssignmentEvent(query,{...base,assignmentId:p.assignmentId,orderId:str(assignment.order_id),command:p.action,from:str(assignment.status),to,result:receipt});return receipt;
  }
  if(p.action==='startWork'||p.action==='reportWork'||p.action==='voidWork'||p.action==='finishWork'){
   if(!('orderId' in p))throw new ApiError(400,'VALIDATION_FAILED','Ordem ausente.');
   const prior=await replay(query,'order_events',p.key,hash,actor);if(prior)return{...prior,replayed:true};
   const order=await assignedOrder(query,p.orderId,actor);assertVersion(order,p.version);
   const op=p.action==='startWork'?'start':p.action==='finishWork'?'complete':p.action==='voidWork'?'void':'report';
   if(!canPerformAssignedWork({actorId:actor,assigneeId:str(order.assignee_actor_id),assignmentStatus:str(order.assignment_status),orderStatus:str(order.status),operation:op==='start'?'start':op==='complete'?'complete':op==='void'?'void':'report'}))throw new ApiError(409,'INVALID_STATE','A ordem ou a atribuição não habilita o comando.');
   if(p.action==='startWork'||p.action==='finishWork'){
    const cmd=p.action==='startWork'?'start':'complete',to=state(str(order.status),cmd,orderTransitionTable);
    if(p.action==='finishWork'){
     const active=await one(query,`SELECT 1 AS ready FROM execution_entries e WHERE e.order_id=$1 AND e.kind='report' AND NOT EXISTS(SELECT 1 FROM execution_entries v WHERE v.reverses_id=e.id) LIMIT 1`,[p.orderId]);
     if(!active)throw new ApiError(409,'EXECUTION_REQUIRED','A conclusão exige produção registrada e não anulada.');
    }
    const nextVersion=number(order.version)+1,receipt={ok:true,resource:{type:'serviceOrder',id:p.orderId,rowVersion:nextVersion,status:to}};
    await query('UPDATE service_orders SET status=$1,version=$2 WHERE id=$3',[to,nextVersion,p.orderId]);
    await appendOrderEvent(query,{...base,orderId:p.orderId,command:cmd,version:nextVersion,result:receipt});
    if(p.action==='finishWork')await query("UPDATE operational_order_assignments SET status='completed',row_version=row_version+1,updated_at=$2 WHERE order_id=$1 AND status='accepted'",[p.orderId,now]);
    return receipt;
   }
   if(p.action==='reportWork'){
    let qty:number;try{qty=quantityScaled(p.quantity);if(qty>2147483647)throw new Error('PG integer limit');}catch{throw new ApiError(400,'VALIDATION_FAILED','Quantidade inválida ou fora do limite nativo.');}
    const receipt={ok:true,resource:{type:'executionEntry',id:p.key,orderId:p.orderId}};
    await appendOrderEvent(query,{...base,orderId:p.orderId,command:'report',version:number(order.version),result:receipt});
    await query(`INSERT INTO execution_entries(id,order_id,kind,resource_kind,description,quantity,unit,resource_reference,effective_date,reference,actor_id,created_at) VALUES($1,$2,'report',$3,$4,$5,$6,$7,$8,$9,$10,$11)`,[p.key,p.orderId,p.resourceKind,p.description,qty,p.unit,p.resourceReference,p.effectiveDate,p.reference,actor,now]);
    return receipt;
   }
   if(p.action==='voidWork'){
    const original=await one(query,`SELECT e.* FROM execution_entries e WHERE e.id=$1 AND e.order_id=$2 AND e.actor_id=$3 AND e.kind='report' AND NOT EXISTS(SELECT 1 FROM execution_entries v WHERE v.reverses_id=e.id) AND NOT EXISTS(SELECT 1 FROM measurements m WHERE m.execution_entry_id=e.id) FOR UPDATE OF e`,[p.executionId,p.orderId,actor]);
    if(!original)throw new ApiError(409,'EXECUTION_IMMUTABLE','Apontamento não encontrado, já corrigido ou medido.');
    const receipt={ok:true,resource:{type:'executionReversal',id:p.key,reversesId:p.executionId}};
    await appendOrderEvent(query,{...base,orderId:p.orderId,command:'void',version:number(order.version),result:receipt});
    await query(`INSERT INTO execution_entries(id,order_id,kind,resource_kind,description,quantity,unit,resource_reference,effective_date,reference,reverses_id,actor_id,created_at)
      VALUES($1,$2,'void',$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,[p.key,p.orderId,original.resource_kind,p.reason,original.quantity,original.unit,original.resource_reference,original.effective_date,'Estorno: '+p.reason,p.executionId,actor,now]);
    return receipt;
   }
  }
  if(p.action==='createMeasurement'){
   const prior=await replay(query,'field_measurement_events',p.key,hash,actor);if(prior)return{...prior,replayed:true};
   const order=await ownedOrder(query,p.orderId,actor);
   if(order.status!=='completed')throw new ApiError(409,'INVALID_STATE','A medição exige ordem concluída.');
   const execution=await one(query,`SELECT e.id FROM execution_entries e WHERE e.id=$1 AND e.order_id=$2 AND e.kind='report' AND NOT EXISTS(SELECT 1 FROM execution_entries v WHERE v.reverses_id=e.id) AND NOT EXISTS(SELECT 1 FROM measurements m WHERE m.execution_entry_id=e.id) FOR UPDATE OF e`,[p.executionId,p.orderId]);
   if(!execution)throw new ApiError(409,'EXECUTION_INVARIANT','Produção já medida, anulada ou inexistente.');
   const amount=parseAmount(p.amount);if(amount===null||amount>2147483647)throw new ApiError(400,'VALIDATION_FAILED','Valor inválido ou fora do limite nativo.');
   const id=crypto.randomUUID(),receipt={ok:true,resource:{type:'measurement',id,orderId:p.orderId,rowVersion:1,status:'draft'}};
   await query("INSERT INTO measurements(id,order_id,execution_entry_id,description,amount,status,version,created_at) VALUES($1,$2,$3,$4,$5,'draft',1,$6)",[id,p.orderId,p.executionId,p.description,amount,now]);
   await query(`INSERT INTO field_measurement_events(id,measurement_id,order_id,command,version,actor_id,request_hash,result,correlation_id,created_at) VALUES($1,$2,$3,'create',1,$4,$5,$6,$7,$8)`,[p.key,id,p.orderId,actor,hash,JSON.stringify(receipt),context!.correlationId,now]);return receipt;
  }
  if(p.action==='submitMeasurement'){
   const prior=await replay(query,'field_measurement_events',p.key,hash,actor);if(prior)return{...prior,replayed:true};
   const measurement=await one(query,`SELECT m.*,o.owner_id FROM measurements m JOIN service_orders o ON o.id=m.order_id WHERE m.id=$1 AND o.owner_id=$2 FOR UPDATE OF m`,[p.measurementId,actor]);
   if(!measurement)failNotFound('Medição');assertVersion(measurement,p.version);
   if(measurement.status!=='draft')throw new ApiError(409,'INVALID_STATE','Apenas medição em rascunho pode ser submetida.');
   const nextVersion=number(measurement.version)+1,receipt={ok:true,resource:{type:'measurement',id:p.measurementId,orderId:measurement.order_id,rowVersion:nextVersion,status:'submitted'}};
   await query("UPDATE measurements SET status='submitted',version=$2,submitted_at=$3,submitted_by=$4 WHERE id=$1",[p.measurementId,nextVersion,now,actor]);
   await query(`INSERT INTO field_measurement_events(id,measurement_id,order_id,command,version,actor_id,request_hash,result,correlation_id,created_at) VALUES($1,$2,$3,'submit',$4,$5,$6,$7,$8,$9)`,[p.key,p.measurementId,measurement.order_id,nextVersion,actor,hash,JSON.stringify(receipt),context!.correlationId,now]);return receipt;
  }
  throw new ApiError(400,'VALIDATION_FAILED','Comando não implementado.');
 });return respond(result,context,201);
 }catch(error){return failure(error,context);}}
