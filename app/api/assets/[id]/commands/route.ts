import {z} from 'zod';
import {database} from '../../../../../db/raw';
import {ApiError,failure,fingerprint,jsonBody,requestContext,respond,type RequestContext} from '../../../../../lib/api/http';
export const dynamic='force-dynamic';
const command=z.object({key:z.string().uuid(),version:z.number().int().positive(),command:z.enum(['revise','activate','start_maintenance','finish_maintenance']),data:z.object({code:z.string().trim().min(1).max(60),name:z.string().trim().min(2).max(160),kind:z.enum(['vehicle','equipment','asset']),location:z.string().trim().max(160).nullable(),responsible:z.string().trim().max(160).nullable(),hourlyCost:z.number().int().nonnegative().nullable()}).optional()}).strict();
export async function POST(request:Request,{params}:{params:Promise<{id:string}>}){let context:RequestContext|undefined;try{context=requestContext(request,true);const {id}=await params;const parsed=command.safeParse(await jsonBody(request));if(!parsed.success)throw new ApiError(400,'VALIDATION_FAILED','Comando de ativo inválido.');const p=parsed.data,hash=await fingerprint({actor:context.actorId,action:'asset_'+p.command,entityId:id,payload:p});const result=await database().transaction(async q=>{const prior=await q('SELECT result,actor_id,request_hash FROM asset_events WHERE id=$1',[p.key]);if(prior.rows.length){const x=prior.rows[0] as {result:string;actor_id:string;request_hash:string};if(x.actor_id!==context!.actorId||x.request_hash!==hash)throw new ApiError(409,'IDEMPOTENCY_CONFLICT','Chave de comando já utilizada.');return JSON.parse(x.result);}const current=await q('SELECT status,row_version,kind FROM assets WHERE id=$1 AND owner_id=$2 FOR UPDATE',[id,context!.actorId]);if(!current.rows.length)throw new ApiError(404,'NOT_FOUND','Ativo não encontrado.');const row=current.rows[0] as {status:string;row_version:number;kind:string};if(row.row_version!==p.version)throw new ApiError(409,'VERSION_CONFLICT','O ativo mudou. Atualize o contexto.');
// Allocation POST locks the same asset row before checking availability and inserting.
// This SELECT runs under the same lock so maintenance cannot race or invalidate
// an active assignment (including a future booking not yet in use).
if(p.command==='start_maintenance'&&row.status==='active'){
 const booked=await q("SELECT 1 FROM resource_allocations WHERE owner_id=$1 AND resource_type='asset' AND resource_id=$2 AND status='active' LIMIT 1",[context!.actorId,id]);
 if(booked.rows.length)throw new ApiError(409,'RESOURCE_IN_USE','Libere as alocações ativas antes de colocar o veículo ou equipamento em manutenção.');
}
// Resource allocation creation locks the same asset row. Reclassifying a booked
// vehicle/equipment would rewrite the identity of an already-committed assignment.
// Permit ordinary edits, but require audited release before changing its kind.
if(p.command==='revise'&&p.data&&p.data.kind!==row.kind){
 const booked=await q("SELECT 1 FROM resource_allocations WHERE owner_id=$1 AND resource_type='asset' AND resource_id=$2 AND status='active' LIMIT 1",[context!.actorId,id]);
 if(booked.rows.length)throw new ApiError(409,'RESOURCE_IN_USE','Libere as alocações ativas antes de mudar a categoria do veículo ou equipamento.');
}
// The canonical commands encode separate transitions; generic activation must never
// bypass the audited end of maintenance. Likewise, maintenance cannot start on
// an inactive asset or end on one that was never in maintenance.
if((p.command==='activate'&&row.status!=='inactive')||
   (p.command==='start_maintenance'&&row.status!=='active')||
   (p.command==='finish_maintenance'&&row.status!=='maintenance'))
 throw new ApiError(409,'INVALID_STATE','Transição de estado incompatível com a situação do ativo.');
let nextStatus=row.status;if(p.command==='activate')nextStatus='active';if(p.command==='start_maintenance')nextStatus='maintenance';if(p.command==='finish_maintenance')nextStatus='active';if(p.command!=='revise'&&nextStatus===row.status)throw new ApiError(409,'INVALID_STATE','Transição de estado inválida.');if(p.command==='revise'&&!p.data)throw new ApiError(400,'VALIDATION_FAILED','Dados de atualização obrigatórios.');const now=new Date().toISOString();let changed;if(p.command==='revise'){const d=p.data!;changed=await q('UPDATE assets SET code=$1,name=$2,kind=$3,location=$4,responsible=$5,hourly_cost=$6,row_version=row_version+1,updated_at=$7 WHERE id=$8 AND owner_id=$9 AND row_version=$10 RETURNING row_version',[d.code,d.name,d.kind,d.location,d.responsible,d.hourlyCost,now,id,context!.actorId,p.version]);}else changed=await q('UPDATE assets SET status=$1,row_version=row_version+1,updated_at=$2 WHERE id=$3 AND owner_id=$4 AND row_version=$5 RETURNING row_version',[nextStatus,now,id,context!.actorId,p.version]);if(!changed.rows.length)throw new ApiError(409,'VERSION_CONFLICT','O ativo mudou durante a operação.');const receipt={ok:true,resource:{type:'asset',id,rowVersion:Number(changed.rows[0].row_version)},refreshPolicy:['assets.list','asset.context']};await q('INSERT INTO asset_events(id,asset_id,owner_id,command,version,actor_id,request_hash,result,correlation_id,created_at) VALUES($1,$2,$3,$4,$5,$3,$6,$7,$8,$9)',[p.key,id,context!.actorId,p.command,Number(changed.rows[0].row_version),hash,JSON.stringify(receipt),context!.correlationId,now]);return receipt;});return respond(result,context);}catch(e){return failure(e,context);}}
