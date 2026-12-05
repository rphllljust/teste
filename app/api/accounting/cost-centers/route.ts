import {z} from 'zod';
import {database} from '../../../../db/raw';
import {ApiError,failure,fingerprint,jsonBody,requestContext,respond,type RequestContext} from '../../../../lib/api/http';
export const dynamic='force-dynamic';
const uuid=z.string().uuid(),version=z.number().int().positive();
const entry=z.discriminatedUnion('action',[
 z.object({action:z.literal('create'),key:uuid,id:uuid,code:z.string().trim().min(2).max(32).regex(/^[A-Za-z0-9._-]+$/),
  name:z.string().trim().min(3).max(160)}).strict(),
 z.object({action:z.literal('revise'),key:uuid,id:uuid,expectedVersion:version,
  name:z.string().trim().min(3).max(160)}).strict(),
 z.object({action:z.literal('deactivate'),key:uuid,id:uuid,expectedVersion:version}).strict(),
 z.object({action:z.literal('activate'),key:uuid,id:uuid,expectedVersion:version}).strict(),
]);
const json=(v:unknown)=>typeof v==='string'?JSON.parse(v):v;
export async function GET(request:Request){
 let ctx:RequestContext|undefined;
 try{
  ctx=requestContext(request);
  const qs=new URL(request.url).searchParams;
  const p=qs.get('page')??'1',search=qs.get('q')?.trim()??'';
  if([...qs.keys()].some(k=>!['page','q'].includes(k))||!/^[1-9][0-9]{0,3}$/.test(p)||search.length>160)
   throw new ApiError(400,'VALIDATION_FAILED','Filtro de centros de custo inválido.');
  const page=Number(p),like='%'+search+'%';
  const result=await database().transaction(async q=>{
   await q('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');
   const n=await q(`SELECT COUNT(*)::int n FROM accounting_cost_centers
    WHERE owner_id=$1 AND ($2='' OR code ILIKE $3 OR name ILIKE $3)`,[ctx!.actorId,search,like]);
   // Only posted journals contribute to balances. Draft journal lines are
   // deliberately excluded and tenant ownership is enforced on the journal.
   const lines=await q(`SELECT c.id,c.code,c.name,c.status,c.row_version AS "rowVersion",
    c.created_at AS "createdAt",COALESCE(p.debit_scaled,0)::text AS "debitScaled",
    COALESCE(p.credit_scaled,0)::text AS "creditScaled",
    COALESCE(p.journal_count,0)::int AS "journalCount"
    FROM accounting_cost_centers c
    LEFT JOIN LATERAL (
      SELECT SUM(l.debit) AS debit_scaled,SUM(l.credit) AS credit_scaled,
        COUNT(DISTINCT j.id)::int AS journal_count
      FROM journal_lines l
      JOIN journal_entries j ON j.id=l.entry_id AND j.actor_id=c.owner_id AND j.status='posted'
      WHERE l.cost_center_id=c.id
    ) p ON TRUE
    WHERE c.owner_id=$1 AND ($2='' OR c.code ILIKE $3 OR c.name ILIKE $3)
    ORDER BY c.code,c.id LIMIT 25 OFFSET $4`,[ctx!.actorId,search,like,(page-1)*25]);
   return {items:lines.rows,total:Number(n.rows[0]?.n??0)};
  });
  return respond({...result,pageInfo:{page,pageSize:25,total:result.total,hasMore:page*25<result.total},
   source:'posted_general_ledger_by_owner_cost_center',manualFiscal:true},ctx);
 }catch(e){return failure(e,ctx);}
}
export async function POST(request:Request){
 let ctx:RequestContext|undefined;
 try{
  ctx=requestContext(request,true);const p=entry.safeParse(await jsonBody(request));
  if(!p.success)throw new ApiError(400,'VALIDATION_FAILED','Comando de centro de custo inválido.');
  const data=p.data,hash=await fingerprint({owner:ctx.actorId,scope:'accounting.costCenter',payload:data});
  const result=await database().transaction(async q=>{
   await q('SELECT pg_advisory_xact_lock(hashtext($1))',[data.key]);
   const prior=await q('SELECT actor_id,request_hash,result FROM accounting_cost_center_events WHERE id=$1',[data.key]);
   if(prior.rowCount){
    if(prior.rows[0].actor_id!==ctx!.actorId||prior.rows[0].request_hash!==hash)
     throw new ApiError(409,'IDEMPOTENCY_CONFLICT','Chave contábil utilizada em outro comando.');
    return {...json(prior.rows[0].result),replayed:true};
   }
   const now=new Date().toISOString();
   let state:string,next:number;
   if(data.action==='create'){
    const existing=await q('SELECT id FROM accounting_cost_centers WHERE id=$1',[data.id]);
    if(existing.rowCount)throw new ApiError(409,'ALREADY_EXISTS','Centro de custo já registrado.');
    await q(`INSERT INTO accounting_cost_centers(id,owner_id,code,name,created_at,updated_at)
     VALUES($1,$2,$3,$4,$5,$5)`,[data.id,ctx!.actorId,data.code.toUpperCase(),data.name,now]);
    state='active';next=1;
   }else{
    const rows=await q('SELECT status,row_version FROM accounting_cost_centers WHERE id=$1 AND owner_id=$2 FOR UPDATE',[data.id,ctx!.actorId]);
    if(!rows.rowCount)throw new ApiError(404,'NOT_FOUND','Centro de custo indisponível.');
    const old=rows.rows[0];
    if(Number(old.row_version)!==data.expectedVersion)
     throw new ApiError(409,'VERSION_CONFLICT','Centro de custo foi alterado.');
    if(data.action==='revise' && old.status!=='active')
     throw new ApiError(409,'INVALID_STATE','Centro de custo inativo não aceita revisão.');
    if(data.action==='activate' && old.status!=='inactive')
     throw new ApiError(409,'INVALID_STATE','Centro de custo já ativo.');
    if(data.action==='deactivate' && old.status!=='active')
     throw new ApiError(409,'INVALID_STATE','Centro de custo já inativo.');
    state=data.action==='activate'?'active':data.action==='deactivate'?'inactive':String(old.status);
    next=Number(old.row_version)+1;
    await q('UPDATE accounting_cost_centers SET status=$3,name=COALESCE($4,name),row_version=$5,updated_at=$6 WHERE id=$1 AND owner_id=$2',
     [data.id,ctx!.actorId,state,data.action==='revise'?data.name:null,next,now]);
   }
   const receipt={ok:true,resource:{type:'accountingCostCenter',id:data.id,status:state,rowVersion:next}};
   await q(`INSERT INTO accounting_cost_center_events(id,owner_id,cost_center_id,actor_id,action,row_version,request_hash,result,correlation_id,created_at)
    VALUES($1,$2,$3,$2,$4,$5,$6,$7,$8,$9)`,[data.key,ctx!.actorId,data.id,data.action,next,hash,JSON.stringify(receipt),ctx!.correlationId,now]);
   return receipt;
  });
  return respond(result,ctx,p.data.action==='create'?201:200);
 }catch(e){
  const err=e as {code?:string};
  return failure(err?.code==='23505'?new ApiError(409,'ALREADY_EXISTS','Código ou identidade de centro de custo duplicado.'):e,ctx);
 }
}
