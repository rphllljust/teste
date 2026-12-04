import { z } from 'zod';
import { database } from '../../../../../db/raw';
import { ApiError, failure, fingerprint, jsonBody, requestContext, respond, type RequestContext } from '../../../../../lib/api/http';

export const dynamic = 'force-dynamic';
const uuid = z.string().uuid();
const when = z.string().datetime({ offset: true });
const origin = z.object({ opportunityId: uuid.nullable(), leadId: uuid.nullable() })
  .refine(value => !!value.opportunityId || !!value.leadId, 'Informe uma origem comercial.');
const createActivity = z.object({
  action: z.literal('createActivity'), key: uuid, id: uuid,
  origin, kind: z.enum(['task','call','meeting','followup']),
  title: z.string().trim().min(3).max(180),
  description: z.string().trim().max(4000).default(''),
  priority: z.enum(['low','normal','high']).default('normal'),
  dueAt: when.nullable(), startsAt: when.nullable(), endsAt: when.nullable(),
  timezone: z.string().min(3).max(64).default('America/Sao_Paulo'),
}).strict();
const finishActivity = z.object({
  action: z.literal('finishActivity'), key: uuid, id: uuid, expectedVersion: z.number().int().positive(),
  outcome: z.enum(['completed','cancelled']), note: z.string().trim().max(4000).default(''),
}).strict();
const recordCommunication = z.object({
  action: z.literal('recordCommunication'), key: uuid, id: uuid, origin,
  activityId: uuid.nullable(), channel: z.enum(['email','phone','meeting','message','note']),
  direction: z.enum(['incoming','outgoing','internal']),
  subject: z.string().trim().min(3).max(180), body: z.string().trim().min(1).max(10000),
  occurredAt: when,
}).strict();
const finishFollowup = z.object({
  action: z.literal('finishFollowup'), key: uuid, id: uuid,
}).strict();
const commandSchema = z.discriminatedUnion('action', [createActivity,finishActivity,recordCommunication,finishFollowup]);

type DbRow = Record<string,unknown>;
const errorOrigin = new ApiError(404,'NOT_FOUND','Origem comercial inexistente ou não autorizada.');

export async function GET(request: Request) {
  let ctx:RequestContext|undefined;
  try {
    ctx=requestContext(request);
    const url=new URL(request.url);
    const kind=url.searchParams.get('view')??'all';
    if(!['all','agenda','overdue'].includes(kind))throw new ApiError(400,'VALIDATION_FAILED','Filtro inválido.');
    const limit=Math.min(100,Math.max(1,Number(url.searchParams.get('limit')??50)||50));
    const db=database();
    const [activities,communications,followups,totals]=await Promise.all([
      db.prepare("SELECT id,opportunity_id AS \"opportunityId\",lead_id AS \"leadId\",kind,title,description,priority,status,due_at AS \"dueAt\",starts_at AS \"startsAt\",ends_at AS \"endsAt\",timezone,row_version AS \"rowVersion\",completed_at AS \"completedAt\",created_at AS \"createdAt\" FROM crm_sales_activities WHERE owner_id=? AND (?='all' OR (?='agenda' AND starts_at IS NOT NULL) OR (?='overdue' AND due_at<now() AND status='open')) ORDER BY COALESCE(starts_at,due_at,created_at),id LIMIT ?").bind(ctx.actorId,kind,kind,kind,limit).all<DbRow>(),
      db.prepare('SELECT id,opportunity_id AS "opportunityId",lead_id AS "leadId",channel,direction,subject,body,occurred_at AS "occurredAt",source FROM crm_communication_journal WHERE owner_id=? ORDER BY occurred_at DESC,id DESC LIMIT ?').bind(ctx.actorId,limit).all<DbRow>(),
      db.prepare("SELECT f.id,f.activity_id AS \"activityId\",a.title,f.due_at AS \"dueAt\",f.state,(f.due_at<now() AND f.state='scheduled') AS overdue FROM crm_followup_queue f JOIN crm_sales_activities a ON a.id=f.activity_id AND a.owner_id=f.owner_id WHERE f.owner_id=? ORDER BY CASE WHEN f.state='scheduled' THEN 0 ELSE 1 END,f.due_at,f.id LIMIT ?").bind(ctx.actorId,limit).all<DbRow>(),
      db.prepare("SELECT (SELECT count(*)::int FROM crm_sales_activities WHERE owner_id=?) AS activities,(SELECT count(*)::int FROM crm_followup_queue WHERE owner_id=? AND state='scheduled' AND due_at<now()) AS overdue").bind(ctx.actorId,ctx.actorId).first<{activities:number;overdue:number}>(),
    ]);
    return respond({activities:activities.results,communications:communications.results,followups:followups.results,totals,limit,communicationMode:'record_only',reminderDelivery:'in_app_queue'},ctx);
  } catch(error){return failure(error,ctx);}
}

export async function POST(request: Request) {
  let ctx:RequestContext|undefined;
  try {
    ctx=requestContext(request,true);
    const input=commandSchema.safeParse(await jsonBody(request));
    if(!input.success)throw new ApiError(400,'VALIDATION_FAILED','Revise os campos comerciais.');
    const c=input.data;
    if(c.action==='createActivity' && ((c.startsAt===null)!==(c.endsAt===null) || (c.startsAt && c.endsAt && Date.parse(c.endsAt)<=Date.parse(c.startsAt))))
      throw new ApiError(400,'VALIDATION_FAILED','Agenda exige início e fim válidos.');
    const hash=await fingerprint({actorId:ctx.actorId,command:c});
    const receipt=await database().transaction(async q=>{
      const reserved=await q('INSERT INTO crm_tier1_command_receipts(id,owner_id,request_hash,action) VALUES($1,$2,$3,$4) ON CONFLICT(id) DO NOTHING RETURNING id',[c.key,ctx!.actorId,hash,c.action]);
      if(!reserved.rowCount){
        const old=await q('SELECT owner_id,request_hash,result FROM crm_tier1_command_receipts WHERE id=$1',[c.key]);
        if(!old.rowCount||old.rows[0].owner_id!==ctx!.actorId||old.rows[0].request_hash!==hash||!old.rows[0].result)
          throw new ApiError(409,'IDEMPOTENCY_CONFLICT','Comando repetido com conteúdo diferente.');
        return old.rows[0].result as Record<string,unknown>;
      }
      let result:{id:string;status:string;rowVersion?:number};
      if(c.action==='createActivity'||c.action==='recordCommunication'){
        const op=c.origin.opportunityId,lead=c.origin.leadId;
        if(op){
          const owned=await q('SELECT lead_id FROM crm_opportunities WHERE owner_id=$1 AND id=$2',[ctx!.actorId,op]);
          if(!owned.rowCount || (lead && owned.rows[0].lead_id!==lead))throw errorOrigin;
        }
        if(lead){
          const owned=await q('SELECT id FROM crm_leads WHERE owner_id=$1 AND id=$2',[ctx!.actorId,lead]);
          if(!owned.rowCount)throw errorOrigin;
        }
      }
      switch(c.action) {
        case 'createActivity':{
          const saved=await q('INSERT INTO crm_sales_activities(id,owner_id,opportunity_id,lead_id,kind,title,description,priority,due_at,starts_at,ends_at,timezone) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) ON CONFLICT(id) DO NOTHING RETURNING id,row_version',[c.id,ctx!.actorId,c.origin.opportunityId,c.origin.leadId,c.kind,c.title,c.description,c.priority,c.dueAt,c.startsAt,c.endsAt,c.timezone]);
          if(!saved.rowCount)throw new ApiError(409,'ALREADY_EXISTS','Atividade já cadastrada.');
          if(c.kind==='followup'||c.dueAt){
            await q('INSERT INTO crm_followup_queue(id,owner_id,activity_id,due_at) VALUES($1,$2,$3,$4)',[crypto.randomUUID(),ctx!.actorId,c.id,c.dueAt??c.startsAt??new Date().toISOString()]);
          }
          await q('INSERT INTO crm_sales_activity_events(id,activity_id,owner_id,actor_id,action,detail) VALUES($1,$2,$3,$4,$5,$6)',[crypto.randomUUID(),c.id,ctx!.actorId,ctx!.actorId,'created',JSON.stringify({kind:c.kind,title:c.title})]);
          result={id:c.id,status:'open',rowVersion:1};
          break;
        }
        case 'finishActivity':{
          const old=await q('SELECT status,row_version FROM crm_sales_activities WHERE owner_id=$1 AND id=$2 FOR UPDATE',[ctx!.actorId,c.id]);
          if(!old.rowCount)throw new ApiError(404,'NOT_FOUND','Atividade não encontrada.');
          if(old.rows[0].row_version!==c.expectedVersion)throw new ApiError(409,'VERSION_CONFLICT','Atualize a atividade.');
          if(old.rows[0].status!=='open')throw new ApiError(409,'INVALID_STATE','Atividade já finalizada.');
          const updated=await q("UPDATE crm_sales_activities SET status=$1,row_version=row_version+1,completed_at=CASE WHEN $1='completed' THEN now() ELSE NULL END,updated_at=now() WHERE id=$2 AND owner_id=$3 RETURNING row_version",[c.outcome,c.id,ctx!.actorId]);
          await q("UPDATE crm_followup_queue SET state=CASE WHEN $1='completed' THEN 'done' ELSE 'cancelled' END,completed_at=CASE WHEN $1='completed' THEN now() ELSE NULL END WHERE owner_id=$2 AND activity_id=$3 AND state='scheduled'",[c.outcome,ctx!.actorId,c.id]);
          await q('INSERT INTO crm_sales_activity_events(id,activity_id,owner_id,actor_id,action,detail) VALUES($1,$2,$3,$4,$5,$6)',[crypto.randomUUID(),c.id,ctx!.actorId,ctx!.actorId,c.outcome,JSON.stringify({note:c.note})]);
          result={id:c.id,status:c.outcome,rowVersion:updated.rows[0].row_version};
          break;
        }
        case 'recordCommunication':{
          if(c.activityId){
            const owned=await q('SELECT opportunity_id,lead_id FROM crm_sales_activities WHERE owner_id=$1 AND id=$2',[ctx!.actorId,c.activityId]);
            if(!owned.rowCount || (c.origin.opportunityId&&owned.rows[0].opportunity_id!==c.origin.opportunityId) || (c.origin.leadId&&owned.rows[0].lead_id!==c.origin.leadId))
              throw errorOrigin;
          }
          const saved=await q("INSERT INTO crm_communication_journal(id,owner_id,opportunity_id,lead_id,activity_id,channel,direction,subject,body,occurred_at,actor_id,source) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,'manual') ON CONFLICT(id) DO NOTHING RETURNING id",[c.id,ctx!.actorId,c.origin.opportunityId,c.origin.leadId,c.activityId,c.channel,c.direction,c.subject,c.body,c.occurredAt,ctx!.actorId]);
          if(!saved.rowCount)throw new ApiError(409,'ALREADY_EXISTS','Registro já existe.');
          result={id:c.id,status:'recorded'};
          break;
        }
        case 'finishFollowup':{
          const old=await q('SELECT state,activity_id FROM crm_followup_queue WHERE owner_id=$1 AND id=$2 FOR UPDATE',[ctx!.actorId,c.id]);
          if(!old.rowCount)throw new ApiError(404,'NOT_FOUND','Follow-up não encontrado.');
          if(old.rows[0].state!=='scheduled')throw new ApiError(409,'INVALID_STATE','Follow-up já finalizado.');
          await q("UPDATE crm_followup_queue SET state='done',completed_at=now() WHERE owner_id=$1 AND id=$2",[ctx!.actorId,c.id]);
          result={id:c.id,status:'done'};
          break;
        }
      }
      await q('UPDATE crm_tier1_command_receipts SET result=$1 WHERE id=$2 AND owner_id=$3',[JSON.stringify(result),c.key,ctx!.actorId]);
      return result;
    });
    return respond({result:receipt},ctx,201);
  }catch(error){return failure(error,ctx);}
}
