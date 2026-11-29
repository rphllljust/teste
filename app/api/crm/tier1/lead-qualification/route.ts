import {z} from 'zod';
import {database} from '../../../../../db/raw';
import {ApiError,failure,fingerprint,jsonBody,requestContext,respond,type RequestContext} from '../../../../../lib/api/http';

export const dynamic='force-dynamic';
const uuid=z.string().uuid();
const field=(max:number)=>z.string().trim().max(max).nullable();
const profile=z.object({
 contactPhone:field(40),jobTitle:field(120),sellerActorId:field(200),
 teamId:uuid.nullable(),territoryId:uuid.nullable(),segment:field(120),
 companySize:z.enum(['micro','small','medium','large','unknown']).nullable(),
 potentialCents:z.number().int().min(0).max(1000000000000).nullable(),
 leadScore:z.number().int().min(0).max(100).nullable(),
 temperature:z.enum(['unrated','cold','warm','hot']),
 consentStatus:z.enum(['not_recorded','granted','refused','revoked']),
 consentBasis:field(300),sourceDetail:field(200),campaign:field(120),
 productInterest:field(300),nextActionAt:z.string().datetime({offset:true}).nullable(),
 slaDueAt:z.string().datetime({offset:true}).nullable(),
}).strict();
const command=z.object({action:z.literal('upsertProfile'),key:uuid,leadId:uuid,expectedVersion:z.number().int().min(0),profile}).strict();
type DbRow=Record<string,unknown>;
const columns=['contact_phone','job_title','seller_actor_id','team_id','territory_id','segment','company_size','potential_cents','lead_score','temperature','consent_status','consent_basis','consent_recorded_at','source_detail','campaign','product_interest','next_action_at','sla_due_at'];
export async function GET(request:Request){
 let ctx:RequestContext|undefined;
 try{
  ctx=requestContext(request);
  const rows=(await database().prepare('SELECT l.id,l.contact_name AS "contactName",l.company_name AS "companyName",l.contact_email AS "contactEmail",l.status,p.contact_phone AS "contactPhone",p.job_title AS "jobTitle",p.seller_actor_id AS "sellerActorId",p.team_id AS "teamId",p.territory_id AS "territoryId",p.segment,p.company_size AS "companySize",p.potential_cents::text AS "potentialCents",p.lead_score AS "leadScore",p.temperature,p.consent_status AS "consentStatus",p.consent_basis AS "consentBasis",p.source_detail AS "sourceDetail",p.campaign,p.product_interest AS "productInterest",p.next_action_at AS "nextActionAt",p.sla_due_at AS "slaDueAt",p.row_version AS "profileVersion" FROM crm_leads l LEFT JOIN crm_lead_profiles p ON p.owner_id=l.owner_id AND p.lead_id=l.id WHERE l.owner_id=? ORDER BY l.created_at DESC LIMIT 100').bind(ctx.actorId).all<DbRow>()).results;
  const overdue=rows.filter(r=>r.slaDueAt&&new Date(String(r.slaDueAt)).getTime()<Date.now()).length;
  return respond({leads:rows,overdueSla:overdue,profileMode:'explicit_customer_data_only'},ctx);
 }catch(e){return failure(e,ctx);}
}
export async function POST(request:Request){
 let ctx:RequestContext|undefined;
 try{
  ctx=requestContext(request,true);
  const parsed=command.safeParse(await jsonBody(request));
  if(!parsed.success)throw new ApiError(400,'VALIDATION_FAILED','Perfil comercial inválido.');
  const c=parsed.data,p=c.profile;
  if(p.consentStatus==='granted'&&(!p.consentBasis||p.consentBasis.trim().length<4))
   throw new ApiError(400,'CONSENT_BASIS_REQUIRED','Registre fundamento/registro explícito do consentimento.');
  if(p.sellerActorId&&p.sellerActorId!==ctx.actorId&&
     process.env.RAILWAY_ENVIRONMENT_NAME==='staging'&&process.env.CISNE_STAGING_AUTH_MODE!=='individual')
   throw new ApiError(409,'INDIVIDUAL_AUTH_REQUIRED','Não atribua carteiras a terceiros com sessão compartilhada.');
  const hash=await fingerprint({actorId:ctx.actorId,command:c});
  const result=await database().transaction(async q=>{
   const stored=await q('INSERT INTO crm_tier1_command_receipts(id,owner_id,request_hash,action) VALUES($1,$2,$3,$4) ON CONFLICT(id) DO NOTHING RETURNING id',[c.key,ctx!.actorId,hash,c.action]);
   if(!stored.rowCount){
    const prior=await q('SELECT owner_id,request_hash,result FROM crm_tier1_command_receipts WHERE id=$1',[c.key]);
    if(!prior.rowCount||prior.rows[0].owner_id!==ctx!.actorId||prior.rows[0].request_hash!==hash||!prior.rows[0].result)
     throw new ApiError(409,'IDEMPOTENCY_CONFLICT','Comando já utilizado.');
    return prior.rows[0].result;
   }
   const lead=await q('SELECT id FROM crm_leads WHERE id=$1 AND owner_id=$2 FOR UPDATE',[c.leadId,ctx!.actorId]);
   if(!lead.rowCount)throw new ApiError(404,'NOT_FOUND','Lead não encontrado ou não autorizado.');
   for(const [dim,kind] of [[p.teamId,'team'],[p.territoryId,'territory']]){
    if(dim){
     const check=await q('SELECT id FROM crm_sales_dimensions WHERE id=$1 AND owner_id=$2 AND kind=$3 AND active=true',[dim,ctx!.actorId,kind]);
     if(!check.rowCount)throw new ApiError(409,'INVALID_DIMENSION','Equipe ou território inexistente ou inativo.');
    }
   }
   if(p.sellerActorId&&p.sellerActorId!==ctx!.actorId){
    const check=await q('SELECT actor_id FROM cisne_login_accounts WHERE actor_id=$1 AND enabled=true',[p.sellerActorId]);
    if(!check.rowCount)throw new ApiError(409,'UNKNOWN_SELLER','Responsável não tem identidade ativa verificada.');
   }
   const old=await q('SELECT row_version FROM crm_lead_profiles WHERE lead_id=$1 AND owner_id=$2 FOR UPDATE',[c.leadId,ctx!.actorId]);
   const previous=old.rows[0]?.row_version as number|undefined;
   if((previous??0)!==c.expectedVersion)throw new ApiError(409,'VERSION_CONFLICT','O perfil foi alterado.');
   const values=[p.contactPhone,p.jobTitle,p.sellerActorId??ctx!.actorId,p.teamId,p.territoryId,p.segment,p.companySize,p.potentialCents,p.leadScore,p.temperature,p.consentStatus,p.consentBasis,p.consentStatus==='granted'?new Date().toISOString():null,p.sourceDetail,p.campaign,p.productInterest,p.nextActionAt,p.slaDueAt];
   if(previous){
    const updates=columns.map((col,i)=>col+'=$'+(i+1)).join(',');
    await q('UPDATE crm_lead_profiles SET '+updates+',row_version=row_version+1,updated_at=now(),updated_by=$19 WHERE owner_id=$20 AND lead_id=$21',
      [...values,ctx!.actorId,ctx!.actorId,c.leadId]);
   }else{
    const all=['lead_id','owner_id',...columns,'updated_by'];
    await q('INSERT INTO crm_lead_profiles('+all.join(',')+') VALUES('+all.map((_,i)=>'$'+(i+1)).join(',')+')',
      [c.leadId,ctx!.actorId,...values,ctx!.actorId]);
   }
   const rowVersion=(previous??0)+1;
   await q('INSERT INTO crm_lead_profile_events(id,owner_id,lead_id,actor_id,action,previous_version,next_version,changes) VALUES($1,$2,$3,$4,$5,$6,$7,$8)',
    [crypto.randomUUID(),ctx!.actorId,c.leadId,ctx!.actorId,previous?'updated':'created',previous??null,rowVersion,JSON.stringify({fields:Object.keys(p),consentState:p.consentStatus,source:'explicit_profile_command'})]);
   const receipt={leadId:c.leadId,rowVersion,state:'profile_saved'};
   await q('UPDATE crm_tier1_command_receipts SET result=$1 WHERE id=$2 AND owner_id=$3',[JSON.stringify(receipt),c.key,ctx!.actorId]);
   return receipt;
  });
  return respond({result},ctx,c.expectedVersion===0?201:200);
 }catch(e){return failure(e,ctx);}
}
