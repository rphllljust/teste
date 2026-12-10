import { z } from 'zod';
import { commercialToday } from '../../../lib/domain/proposals';
import { validDate } from '../../../lib/api/http';
import { database } from '../../../db/raw';
import { ApiError, failure, fingerprint, jsonBody, requestContext, respond, type RequestContext } from '../../../lib/api/http';

export const dynamic = 'force-dynamic';

const key = z.string().uuid();
const id = z.string().uuid();
const createLead = z.object({
  action: z.literal('createLead'), key,
  lead: z.object({
    id, contactName: z.string().trim().min(2).max(120),
    companyName: z.string().trim().min(2).max(160),
    contactEmail: z.string().trim().email().max(254).nullable(),
    source: z.enum(['manual','referral','web','event']).default('manual'),
  }).strict(),
}).strict();
const qualifyLead = z.object({
  action: z.literal('qualifyLead'), key, leadId: id,
  expectedVersion: z.number().int().positive(),
  outcome: z.enum(['qualified','disqualified']),
  clientId: id.nullable(),
}).strict();
const createOpportunity = z.object({
  action: z.literal('createOpportunity'), key,
  opportunity: z.object({
    id, leadId: id, title: z.string().trim().min(3).max(160),
    amountCents: z.number().int().nonnegative().max(1000000000000),
  }).strict(),
}).strict();
const changeStage = z.object({
  action: z.literal('changeStage'), key, opportunityId: id,
  expectedVersion: z.number().int().positive(),
  stage: z.enum(['proposal','negotiation','won','lost']),
}).strict();
const linkLeadClient = z.object({
  action:z.literal('linkLeadClient'),key,leadId:id,expectedVersion:z.number().int().positive(),clientId:id,
}).strict();
const draftProposal = z.object({
  action: z.literal('createDraftProposal'), key, opportunityId:id, proposalId:id,
  expectedVersion:z.number().int().positive(),
  scope:z.string().trim().min(3).max(4000),
  validUntil:z.string().refine(validDate),
}).strict();
const crmCommand = z.discriminatedUnion('action', [
  createLead, qualifyLead, createOpportunity, changeStage, draftProposal, linkLeadClient,
]);
const allowedNext: Record<string,readonly string[]> = {
  discovery: ['proposal','lost'],
  proposal: ['negotiation','lost'],
  negotiation: ['won','lost'],
  won: [], lost: [],
};

type LeadRow = {
  id:string; contactName:string; companyName:string;
  contactEmail:string|null; source:string; status:string;
  clientId:string|null; rowVersion:number; createdAt:string;
};
type OpportunityRow = {
  id:string; leadId:string; clientId:string|null; title:string;
  amountCents:string; stage:string; rowVersion:number; createdAt:string;
  proposalId:string|null; proposalStatus:string|null;
};
const listFilter=z.object({
 view:z.enum(['all','leads','opportunities','clients']).default('all'),
 page:z.coerce.number().int().min(1).max(100000).default(1),
 pageSize:z.coerce.number().int().min(1).max(50).default(25),
 q:z.string().trim().max(160).default(''),
 status:z.enum(['all','new','qualified','disqualified']).default('all'),
 stage:z.enum(['all','discovery','proposal','negotiation','won','lost']).default('all'),
 sort:z.enum(['recent','value']).default('recent'),
}).strict();

export async function GET(request:Request) {
 let context:RequestContext|undefined;
 try{
  context=requestContext(request);
  const query=new URL(request.url).searchParams;
  if([...query.keys()].some(k=>!['view','page','pageSize','q','status','stage','sort'].includes(k)))
   throw new ApiError(400,'VALIDATION_FAILED','Filtro comercial não reconhecido.');
  const parsed=listFilter.safeParse(Object.fromEntries(query.entries()));
  if(!parsed.success)throw new ApiError(400,'VALIDATION_FAILED','Parâmetros da consulta comercial inválidos.');
  const p=parsed.data,offset=(p.page-1)*p.pageSize;
  const leadArgs:unknown[]=[context.actorId],leadWhere=['l.owner_id=$1'];
  if(p.status!=='all'){leadArgs.push(p.status);leadWhere.push('l.status=$'+leadArgs.length);}
  if(p.q){leadArgs.push('%'+p.q+'%');const id='$'+leadArgs.length;
   leadWhere.push('(l.contact_name ILIKE '+id+' OR l.company_name ILIKE '+id+' OR COALESCE(l.contact_email,\'\') ILIKE '+id+')');}
  const opportunityArgs:unknown[]=[context.actorId],opportunityWhere=['o.owner_id=$1'];
  if(p.stage!=='all'){opportunityArgs.push(p.stage);opportunityWhere.push('o.stage=$'+opportunityArgs.length);}
  if(p.q){opportunityArgs.push('%'+p.q+'%');const id='$'+opportunityArgs.length;
   opportunityWhere.push('(o.title ILIKE '+id+' OR l.company_name ILIKE '+id+')');}
  const clientArgs:unknown[]=[context.actorId],clientWhere=["c.owner_id=$1","c.status='active'"];
  if(p.q){clientArgs.push('%'+p.q+'%');const id='$'+clientArgs.length;clientWhere.push('c.legal_name ILIKE '+id);}
  const leadClause=leadWhere.join(' AND '),opportunityClause=opportunityWhere.join(' AND '),clientClause=clientWhere.join(' AND ');
  const result=await database().transaction(async tx=>{
   await tx('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');
   const summary=await tx(`SELECT
    (SELECT count(*)::int FROM crm_leads WHERE owner_id=$1) AS leads,
    (SELECT count(*)::int FROM crm_leads WHERE owner_id=$1 AND status='qualified') AS qualified,
    (SELECT count(*)::int FROM crm_opportunities WHERE owner_id=$1) AS opportunities,
    (SELECT count(*)::int FROM crm_opportunities WHERE owner_id=$1 AND stage NOT IN ('won','lost')) AS open,
    (SELECT count(*)::int FROM crm_opportunities WHERE owner_id=$1 AND stage='won') AS won,
    (SELECT count(*)::int FROM clients WHERE owner_id=$1 AND status='active') AS clients`,[context!.actorId]);
   let leads:LeadRow[]=[],opportunities:OpportunityRow[]=[],clients:Array<{id:string;legalName:string}>=[];
   const totals={leads:0,opportunities:0,qualified:0,open:0,won:0,clients:0,
    ...(summary.rows[0] as Record<string,number>||{})};
   const counts={leads:0,opportunities:0,clients:0};
   if(p.view==='all'||p.view==='leads'){
    const n=await tx('SELECT count(*)::int n FROM crm_leads l WHERE '+leadClause,leadArgs);
    counts.leads=Number(n.rows[0]?.n??0);
    const order=p.sort==='value'?'l.company_name ASC,l.id ASC':'l.created_at DESC,l.id DESC';
    const rows=await tx(`SELECT l.id,l.contact_name AS "contactName",l.company_name AS "companyName",
      l.contact_email AS "contactEmail",l.source,l.status,l.client_id AS "clientId",
      l.row_version AS "rowVersion",l.created_at AS "createdAt"
      FROM crm_leads l WHERE ${leadClause} ORDER BY ${order}
      LIMIT $${leadArgs.length+1} OFFSET $${leadArgs.length+2}`,[...leadArgs,p.pageSize,offset]);
    leads=rows.rows as LeadRow[];
   }
   if(p.view==='all'||p.view==='opportunities'){
    const from=`FROM crm_opportunities o
      JOIN crm_leads l ON l.owner_id=o.owner_id AND l.id=o.lead_id
      LEFT JOIN crm_opportunity_proposals cp ON cp.owner_id=o.owner_id AND cp.opportunity_id=o.id
      LEFT JOIN proposals pp ON pp.owner_id=cp.owner_id AND pp.id=cp.proposal_id`;
    const n=await tx('SELECT count(*)::int n '+from+' WHERE '+opportunityClause,opportunityArgs);
    counts.opportunities=Number(n.rows[0]?.n??0);
    const order=p.sort==='value'?'o.amount_cents DESC,o.id DESC':'o.created_at DESC,o.id DESC';
    const rows=await tx(`SELECT o.id,o.lead_id AS "leadId",o.client_id AS "clientId",o.title,
      o.amount_cents::text AS "amountCents",o.stage,o.row_version AS "rowVersion",
      o.created_at AS "createdAt",cp.proposal_id AS "proposalId",pp.status AS "proposalStatus",
      l.company_name AS "leadCompanyName",l.contact_name AS "leadContactName",
      l.row_version AS "leadRowVersion",l.status AS "leadStatus",l.client_id AS "leadClientId"
      ${from} WHERE ${opportunityClause} ORDER BY ${order}
      LIMIT $${opportunityArgs.length+1} OFFSET $${opportunityArgs.length+2}`,
      [...opportunityArgs,p.pageSize,offset]);
    opportunities=rows.rows as OpportunityRow[];
   }
   if(p.view==='all'||p.view==='clients'){
    const n=await tx('SELECT count(*)::int n FROM clients c WHERE '+clientClause,clientArgs);
    counts.clients=Number(n.rows[0]?.n??0);
    const rows=await tx(`SELECT c.id,c.legal_name AS "legalName" FROM clients c
      WHERE ${clientClause} ORDER BY c.legal_name ASC,c.id ASC
      LIMIT $${clientArgs.length+1} OFFSET $${clientArgs.length+2}`,
      [...clientArgs,p.pageSize,offset]);
    clients=rows.rows as Array<{id:string;legalName:string}>;
   }
   const total=p.view==='all'?counts.leads+counts.opportunities+counts.clients:counts[p.view];
   return {leads,opportunities,clients,totals,
    limits:{leads:p.pageSize,opportunities:p.pageSize},
    pageInfo:{view:p.view,page:p.page,pageSize:p.pageSize,total,hasMore:p.page*p.pageSize<total}};
  });
  return respond(result,context);
 }catch(error){return failure(error,context);}
}

export async function POST(request:Request) {
  let context:RequestContext|undefined;
  let operation='crm.reserve-command';
  try {
    context=requestContext(request,true);
    const body=await jsonBody(request);
    const parsed=crmCommand.safeParse(body);
    if(!parsed.success) {
      const action=body&&typeof body==='object'?'action' in body?body.action:undefined:undefined;
      const paths=parsed.error.issues.map(issue=>issue.path[0]);
      if(action==='createDraftProposal'&&paths.includes('validUntil'))
        throw new ApiError(400,'VALIDATION_FAILED','Informe uma data válida no campo de validade da proposta.');
      if(action==='createDraftProposal'&&paths.includes('scope'))
        throw new ApiError(400,'VALIDATION_FAILED','Informe o escopo dos serviços (de 3 a 4.000 caracteres).');
      throw new ApiError(400,'VALIDATION_FAILED','Revise os dados do comando comercial.');
    }
    const command=parsed.data;
    if(command.action==='qualifyLead' && command.outcome==='disqualified' && command.clientId)
      throw new ApiError(400,'VALIDATION_FAILED','Um lead desqualificado não pode ser vinculado a cliente.');
    if(command.action==='createDraftProposal' && command.validUntil<commercialToday())
      throw new ApiError(400,'VALIDATION_FAILED','A validade da proposta não pode estar no passado.');
    const hash=await fingerprint({actorId:context.actorId,command});
    const now=new Date().toISOString();
    const result=await database().transaction(async query=>{
      // Unique command key serializes concurrent retries; the effect and receipt
      // commit atomically, so a timeout can safely be retried with the same key.
      const reserved=await query(
        `INSERT INTO crm_commands(id,actor_id,request_hash,action,correlation_id,created_at)
         VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT(id) DO NOTHING RETURNING id`,
        [command.key,context!.actorId,hash,command.action,context!.correlationId,now],
      );
      if(!reserved.rowCount) {
        const prior=await query('SELECT actor_id,request_hash,result FROM crm_commands WHERE id=$1',[command.key]);
        const row=prior.rows[0] as {actor_id:string;request_hash:string;result:string}|undefined;
        if(!row||row.actor_id!==context!.actorId||row.request_hash!==hash||!row.result)
          throw new ApiError(409,'IDEMPOTENCY_CONFLICT','Chave já utilizada em outro comando.');
        return JSON.parse(row.result) as Record<string,unknown>;
      }
      let receipt:{id:string;action:string;state:string;rowVersion:number;resourceType:string};
      switch(command.action){
        case 'createLead':{
          const l=command.lead;
          const inserted=await query(
            `INSERT INTO crm_leads(id,owner_id,contact_name,company_name,contact_email,source,status,created_at,updated_at)
             VALUES($1,$2,$3,$4,$5,$6,'new',$7,$7) ON CONFLICT(id) DO NOTHING RETURNING id`,
            [l.id,context!.actorId,l.contactName,l.companyName,l.contactEmail,l.source,now],
          );
          if(!inserted.rowCount) throw new ApiError(409,'ALREADY_EXISTS','Lead já cadastrado.');
          receipt={id:l.id,action:command.action,state:'new',rowVersion:1,resourceType:'lead'};
          break;
        }
        case 'qualifyLead':{
          const current=await query('SELECT row_version,status FROM crm_leads WHERE id=$1 AND owner_id=$2 FOR UPDATE',
            [command.leadId,context!.actorId]);
          const lead=current.rows[0] as {row_version:number;status:string}|undefined;
          if(!lead) throw new ApiError(404,'NOT_FOUND','Lead não encontrado.');
          if(lead.row_version!==command.expectedVersion) throw new ApiError(409,'VERSION_CONFLICT','O lead foi alterado. Atualize a consulta.');
          if(lead.status!=='new') throw new ApiError(409,'INVALID_STATE','Este lead já foi classificado.');
          if(command.clientId){
            const client=await query('SELECT status FROM clients WHERE id=$1 AND owner_id=$2',
              [command.clientId,context!.actorId]);
            if(!client.rows.length||client.rows[0].status!=='active')
              throw new ApiError(404,'CLIENT_NOT_AVAILABLE','Cliente do Field não encontrado ou inativo.');
          }
          const changed=await query(
            `UPDATE crm_leads SET status=$1,client_id=$2,row_version=row_version+1,updated_at=$3
             WHERE id=$4 AND owner_id=$5 RETURNING row_version`,
            [command.outcome,command.clientId,now,command.leadId,context!.actorId],
          );
          receipt={id:command.leadId,action:command.action,state:command.outcome,rowVersion:changed.rows[0].row_version,resourceType:'lead'};
          break;
        }
        case 'createOpportunity':{
          const o=command.opportunity;
          const lr=await query('SELECT status,client_id FROM crm_leads WHERE id=$1 AND owner_id=$2 FOR UPDATE',
            [o.leadId,context!.actorId]);
          const lead=lr.rows[0] as {status:string;client_id:string|null}|undefined;
          if(!lead)throw new ApiError(404,'NOT_FOUND','Lead não encontrado.');
          if(lead.status!=='qualified')throw new ApiError(409,'INVALID_STATE','Qualifique o lead antes de criar uma oportunidade.');
          const inserted=await query(
            `INSERT INTO crm_opportunities(id,owner_id,lead_id,client_id,title,amount_cents,stage,created_at,updated_at)
             VALUES($1,$2,$3,$4,$5,$6,'discovery',$7,$7) ON CONFLICT(id) DO NOTHING RETURNING id`,
            [o.id,context!.actorId,o.leadId,lead.client_id,o.title,o.amountCents,now],
          );
          if(!inserted.rowCount)throw new ApiError(409,'ALREADY_EXISTS','Oportunidade já cadastrada.');
          receipt={id:o.id,action:command.action,state:'discovery',rowVersion:1,resourceType:'opportunity'};
          break;
        }
        case 'linkLeadClient':{
          const current=await query('SELECT row_version,status,client_id FROM crm_leads WHERE id=$1 AND owner_id=$2 FOR UPDATE',
            [command.leadId,context!.actorId]);
          const lead=current.rows[0] as {row_version:number;status:string;client_id:string|null}|undefined;
          if(!lead)throw new ApiError(404,'NOT_FOUND','Lead não encontrado.');
          if(lead.row_version!==command.expectedVersion)throw new ApiError(409,'VERSION_CONFLICT','O lead foi alterado. Atualize a consulta.');
          if(lead.status!=='qualified')throw new ApiError(409,'INVALID_STATE','Vincule cliente somente a um lead qualificado.');
          if(lead.client_id)throw new ApiError(409,'CLIENT_ALREADY_LINKED','O lead já está vinculado a um cliente.');
          const client=await query('SELECT status FROM clients WHERE id=$1 AND owner_id=$2 FOR SHARE',[command.clientId,context!.actorId]);
          if(!client.rows.length||client.rows[0].status!=='active')throw new ApiError(404,'CLIENT_NOT_AVAILABLE','Cliente não encontrado ou inativo.');
          await query('UPDATE crm_leads SET client_id=$1,row_version=row_version+1,updated_at=$2 WHERE id=$3 AND owner_id=$4',
            [command.clientId,now,command.leadId,context!.actorId]);
          await query('UPDATE crm_opportunities SET client_id=$1,row_version=row_version+1,updated_at=$2 WHERE owner_id=$3 AND lead_id=$4 AND client_id IS NULL',
            [command.clientId,now,context!.actorId,command.leadId]);
          const updated=await query('SELECT row_version FROM crm_leads WHERE id=$1 AND owner_id=$2',[command.leadId,context!.actorId]);
          receipt={id:command.leadId,action:command.action,state:'qualified',rowVersion:Number(updated.rows[0].row_version),resourceType:'lead'};
          break;
        }
        case 'createDraftProposal':{
          // The row lock and owner filter prevent concurrent conversions and
          // cross-tenant access. A lead must already be linked to a real
          // active ERP client; no CRM-only company name can become a contract.
          operation='proposal.lock-opportunity';
          const current=await query(
            `SELECT id,title,client_id,stage,row_version,amount_cents::text AS amount_cents
             FROM crm_opportunities WHERE id=$1 AND owner_id=$2 FOR UPDATE`,
            [command.opportunityId,context!.actorId],
          );
          const op=current.rows[0] as {
            id:string;title:string;client_id:string|null;stage:string;
            row_version:number;amount_cents:string;
          }|undefined;
          if(!op)throw new ApiError(404,'NOT_FOUND','Oportunidade não encontrada.');
          if(op.row_version!==command.expectedVersion)
            throw new ApiError(409,'VERSION_CONFLICT','A oportunidade mudou. Atualize o funil.');
          if(op.stage!=='proposal')
            throw new ApiError(409,'INVALID_STATE','Mova a oportunidade para Proposta antes de gerar o rascunho.');
          if(!op.client_id)
            throw new ApiError(409,'CLIENT_REQUIRED','Vincule um cliente ativo do ERP ao lead antes de gerar a proposta.');
          operation='proposal.validate-client';
          const clients=await query(
            'SELECT id FROM clients WHERE id=$1 AND owner_id=$2 AND status=$3 FOR SHARE',
            [op.client_id,context!.actorId,'active'],
          );
          if(!clients.rowCount)
            throw new ApiError(409,'CLIENT_NOT_AVAILABLE','Cliente do ERP inativo ou não autorizado.');
          operation='proposal.check-existing';
          const existing=await query(
            'SELECT proposal_id FROM crm_opportunity_proposals WHERE owner_id=$1 AND opportunity_id=$2',
            [context!.actorId,op.id],
          );
          if(existing.rowCount)
            throw new ApiError(409,'PROPOSAL_EXISTS','Esta oportunidade já possui uma proposta vinculada.');
          const cents=BigInt(op.amount_cents);
          // Single-line draft pricing reuses the same exact 4-place scale
          // used by the Field's proposal and line-item tables. The cap
          // enforces the current domain limit: R$ 100,000 per line.
          if(cents<=0n||cents>10000000n)
            throw new ApiError(409,'INVALID_AMOUNT','Valor estimado deve ser maior que zero e até R$ 100.000.');
          const total=Number(cents*100n);
          operation='proposal.insert-header';
          const proposalInsert=await query(
            `INSERT INTO proposals
             (id,owner_id,client_id,title,scope,valid_until,status,total,created_at,updated_at)
             VALUES($1,$2,$3,$4,$5,$6,'draft',$7,$8,$8)
             ON CONFLICT(id) DO NOTHING RETURNING id`,
            [command.proposalId,context!.actorId,op.client_id,op.title,
              command.scope,command.validUntil,total,now],
          );
          if(!proposalInsert.rowCount)
            throw new ApiError(409,'ALREADY_EXISTS','Identificador da proposta já utilizado.');
          operation='proposal.insert-line';
          await query(
            `INSERT INTO proposal_lines
             (id,proposal_id,position,description,unit,quantity,unit_price,amount)
             VALUES($1,$2,1,$3,'serviço',1000000,$4::integer,$4::integer)`,
            [crypto.randomUUID(),command.proposalId,op.title,total],
          );
          operation='proposal.link-origin';
          await query(
            `INSERT INTO crm_opportunity_proposals
             (owner_id,opportunity_id,proposal_id,command_key,created_at)
             VALUES($1,$2,$3,$4,$5)`,
            [context!.actorId,op.id,command.proposalId,command.key,now],
          );
          receipt={id:command.proposalId,action:command.action,state:'draft',rowVersion:1,resourceType:'proposal'};
          break;
        }
        case 'changeStage':{
          const curr=await query('SELECT row_version,stage FROM crm_opportunities WHERE id=$1 AND owner_id=$2 FOR UPDATE',
            [command.opportunityId,context!.actorId]);
          const row=curr.rows[0] as {row_version:number;stage:string}|undefined;
          if(!row)throw new ApiError(404,'NOT_FOUND','Oportunidade não encontrada.');
          if(row.row_version!==command.expectedVersion)throw new ApiError(409,'VERSION_CONFLICT','Oportunidade alterada. Atualize o funil.');
          if(!allowedNext[row.stage]?.includes(command.stage))throw new ApiError(409,'INVALID_STATE','Transição comercial não permitida.');
          if(command.stage==='won'){
            const acceptance=await query(
              `SELECT p.id FROM crm_opportunity_proposals cp
               JOIN proposals p ON p.id=cp.proposal_id AND p.owner_id=cp.owner_id
               WHERE cp.owner_id=$1 AND cp.opportunity_id=$2 AND p.status='accepted'
                 AND nullif(btrim(p.evidence_reference),'') IS NOT NULL`,
              [context!.actorId,command.opportunityId],
            );
            if(!acceptance.rowCount)
              throw new ApiError(409,'PROPOSAL_NOT_ACCEPTED','Feche como ganha somente após o aceite registrado de uma proposta vinculada.');
          }
          const updated=await query(
            `UPDATE crm_opportunities SET stage=$1,row_version=row_version+1,updated_at=$2
             WHERE id=$3 AND owner_id=$4 RETURNING row_version`,
            [command.stage,now,command.opportunityId,context!.actorId],
          );
          receipt={id:command.opportunityId,action:command.action,state:command.stage,rowVersion:updated.rows[0].row_version,resourceType:'opportunity'};
          break;
        }
      }
      operation='crm.save-receipt';
      await query('UPDATE crm_commands SET result=$1,resource_id=$2 WHERE id=$3 AND actor_id=$4',
        [JSON.stringify(receipt),receipt.id,command.key,context!.actorId]);
      return receipt;
    });
    return respond({result},context,['createLead','createOpportunity','createDraftProposal'].includes(command.action)?201:200);
  }catch(error){return failure(error,context,operation);}
}
