import {z} from 'zod';
import {database} from '../../../../../../db/raw';
import {ApiError,failure,fingerprint,jsonBody,requestContext,respond,type RequestContext} from '../../../../../../lib/api/http';

export const dynamic='force-dynamic';
type Route={params:Promise<{id:string}>};
const input=z.discriminatedUnion('action',[
 z.object({action:z.literal('propose'),key:z.string().uuid(),
   reason:z.string().trim().min(15).max(500)}).strict(),
 z.object({action:z.literal('approve'),key:z.string().uuid()}).strict()
]);
type Query=(sql:string,values?:unknown[])=>Promise<{rows:Array<Record<string,unknown>>}>;

async function scope(q:Query,tenantId:string,actorId:string){
 const r=await q(
  "SELECT m.actor_id FROM enterprise_tenant_memberships m "+
  "JOIN enterprise_tenants t ON t.id=m.tenant_id "+
  "JOIN cisne_erp_owner_declarations d ON d.identity_actor_id=m.actor_id AND d.identity_state='verified' "+
  "WHERE m.tenant_id=$1 AND m.actor_id=$2 AND m.role='owner' "+
  "AND m.status='active' AND t.status='active' FOR SHARE OF m,t",
  [tenantId,actorId]);
 if(!r.rows.length)throw new ApiError(403,'FORBIDDEN','Apenas proprietários verificados podem validar o acervo legado.');
}
function legacyOwner(){
 // Server-owned, already configured in the staging environment before the
 // three identities were introduced; never select an arbitrary tenant by ID.
 if(process.env.RAILWAY_ENVIRONMENT_NAME!=='staging' &&
    process.env.NODE_ENV!=='test')throw new ApiError(403,'HML_ONLY','Vínculo legado restrito à homologação.');
 if(process.env.RAILWAY_ENVIRONMENT_NAME==='staging' &&
    process.env.CISNE_STAGING_AUTH_MODE!=='individual')
  throw new ApiError(409,'PERSONAL_LOGIN_REQUIRED','A autenticação individual é obrigatória.');
 const owner=process.env.CISNE_STAGING_ACTOR_ID;
 if(!owner||owner.length<8||owner.length>200)throw new ApiError(503,'LEGACY_OWNER_UNCONFIGURED','Titular histórico não configurado.');
 return owner;
}
async function counts(q:Query,owner:string){
 const rows=await q(
  "SELECT "+
  "(SELECT count(*)::int FROM clients WHERE owner_id=$1) AS clients,"+
  "(SELECT count(*)::int FROM crm_opportunities WHERE owner_id=$1) AS opportunities,"+
  "(SELECT count(*)::int FROM service_orders WHERE owner_id=$1) AS orders,"+
  "(SELECT count(*)::int FROM invoices i JOIN service_orders o ON o.id=i.order_id WHERE o.owner_id=$1) AS invoices,"+
  "(SELECT count(*)::int FROM payables WHERE actor_id=$1) AS payables,"+
  "(SELECT count(*)::int FROM journal_entries WHERE actor_id=$1) AS journals",
  [owner]);
 return rows.rows[0] as {clients:number;opportunities:number;orders:number;invoices:number;payables:number;journals:number};
}

export async function GET(request:Request,route:Route){
 let ctx:RequestContext|undefined;
 try{
  ctx=requestContext(request);
  const tenantId=(await route.params).id;
  if(!z.string().uuid().safeParse(tenantId).success)throw new ApiError(400,'VALIDATION_FAILED','Empresa inválida.');
  const legacy=legacyOwner();
  const data=await database().transaction(async q=>{
   await scope(q,tenantId,ctx!.actorId);
   const row=await q('SELECT state,requested_by_actor_id AS "requestedBy",approved_by_actor_id AS "approvedBy",created_at AS "createdAt",approved_at AS "approvedAt" FROM enterprise_legacy_owner_links WHERE tenant_id=$1 AND legacy_owner_id=$2',[tenantId,legacy]);
   const link=row.rows[0]??null;
   // Do not expose even totals from an unapproved historical ledger.
   const totals=link?.state==='approved'?await counts(q,legacy):null;
   return {link:link?{state:link.state,requestedBySelf:link.requestedBy===ctx!.actorId,
    approvedBySelf:link.approvedBy===ctx!.actorId,createdAt:link.createdAt,approvedAt:link.approvedAt}:null,
    totals,readOnly:true,scope:'explicit_dual_owner_approved_legacy_portfolio'};
  });
  return respond(data,ctx);
 }catch(error){return failure(error,ctx);}
}

export async function POST(request:Request,route:Route){
 let ctx:RequestContext|undefined;
 try{
  ctx=requestContext(request,true);
  const tenantId=(await route.params).id;
  if(!z.string().uuid().safeParse(tenantId).success)throw new ApiError(400,'VALIDATION_FAILED','Empresa inválida.');
  const parsed=input.safeParse(await jsonBody(request));
  if(!parsed.success)throw new ApiError(400,'VALIDATION_FAILED','Ação do acervo inválida.');
  const data=parsed.data,legacy=legacyOwner();
  const hash=await fingerprint({tenantId,legacy,actorId:ctx.actorId,data});
  const response=await database().transaction(async q=>{
   await scope(q,tenantId,ctx!.actorId);
   const clash=await q("SELECT tenant_id FROM enterprise_tenant_memberships WHERE actor_id=$1 AND tenant_id<>$2 AND status='active' LIMIT 1",[legacy,tenantId]);
   if(clash.rows.length)throw new ApiError(409,'CROSS_TENANT_OWNER','O titular histórico possui vínculo ativo com outra empresa.');
   const prior=await q('SELECT actor_id,request_hash,result FROM business_commands WHERE id=$1 FOR UPDATE',[data.key]);
   if(prior.rows.length){
    if(prior.rows[0].actor_id!==ctx!.actorId||prior.rows[0].request_hash!==hash)
     throw new ApiError(409,'IDEMPOTENCY_CONFLICT','Chave já utilizada por outra operação.');
    return {...JSON.parse(String(prior.rows[0].result)),replayed:true};
   }
   const link=await q('SELECT state,requested_by_actor_id FROM enterprise_legacy_owner_links WHERE legacy_owner_id=$1 FOR UPDATE',[legacy]);
   const now=new Date().toISOString();
   let status:'pending'|'approved';
   if(data.action==='propose'){
    if(link.rows.length)throw new ApiError(409,'LEGACY_LINK_EXISTS','Existe uma proposta anterior para este acervo.');
    const total=await counts(q,legacy);
    if(Object.values(total).every(n=>Number(n)===0))
     throw new ApiError(409,'LEGACY_LEDGER_EMPTY','Não há documentos históricos que justifiquem a vinculação.');
    await q('INSERT INTO enterprise_legacy_owner_links(tenant_id,legacy_owner_id,requested_by_actor_id,state,reason) VALUES($1,$2,$3,\'pending\',$4)',
     [tenantId,legacy,ctx!.actorId,data.reason]);
    status='pending';
   }else{
    if(!link.rows.length||link.rows[0].state!=='pending')
     throw new ApiError(409,'LEGACY_LINK_NOT_PENDING','A proposta precisa existir e estar pendente.');
    if(link.rows[0].requested_by_actor_id===ctx!.actorId)
     throw new ApiError(409,'SEGREGATION_OF_DUTIES','Outro proprietário deve aprovar a associação.');
    await q("UPDATE enterprise_legacy_owner_links SET state='approved',approved_by_actor_id=$1,approved_at=now() WHERE legacy_owner_id=$2 AND tenant_id=$3 AND state='pending'",
      [ctx!.actorId,legacy,tenantId]);
    status='approved';
   }
   const action=data.action==='propose'?'link.proposed':'link.approved';
   await q('INSERT INTO enterprise_legacy_owner_events(id,tenant_id,legacy_owner_id,actor_id,action,correlation_id,created_at) VALUES($1,$2,$3,$4,$5,$6,$7)',
    [crypto.randomUUID(),tenantId,legacy,ctx!.actorId,action,ctx!.correlationId,now]);
   const receipt={tenantId,state:status,readOnly:true};
   await q("INSERT INTO business_commands(id,actor_id,entity_type,entity_id,command,request_hash,result,correlation_id,created_at) VALUES($1,$2,'enterpriseLegacyOwner',$3,$4,$5,$6,$7,$8)",
    [data.key,ctx!.actorId,tenantId,data.action,hash,JSON.stringify(receipt),ctx!.correlationId,now]);
   return {...receipt,replayed:false};
  });
  return respond(response,ctx,response.replayed?200:201);
 }catch(error){return failure(error,ctx);}
}
