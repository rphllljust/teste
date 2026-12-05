import {z} from 'zod';
import {database} from '../../../../db/raw';
import {assertFinancePeriodOpen} from '../../../../lib/application/finance';
import {ApiError,failure,fingerprint,jsonBody,requestContext,respond,validDate,type RequestContext} from '../../../../lib/api/http';
export const dynamic='force-dynamic';
const uuid=z.string().uuid(),date=z.string().refine(validDate);
const command=z.discriminatedUnion('action',[
 z.object({action:z.literal('allocate'),key:uuid,sourceKind:z.enum(['rental','transport']),
  sourceId:uuid,costCenterId:uuid,effectiveOn:date}).strict(),
 z.object({action:z.literal('reverse'),key:uuid,allocationId:uuid,effectiveOn:date,
  reason:z.string().trim().min(8).max(1200)}).strict(),
 z.object({action:z.literal('linkJournal'),key:uuid,allocationId:uuid,journalId:uuid}).strict()
]);
export async function GET(request:Request){
 let ctx:RequestContext|undefined;
 try{
  ctx=requestContext(request);
  const qs=new URL(request.url).searchParams,page=Number(qs.get('page')??'1');
  if(!Number.isSafeInteger(page)||page<1||page>10000||[...qs.keys()].some(k=>k!=='page'))
   throw new ApiError(400,'VALIDATION_FAILED','Página de apropriação inválida.');
  const result=await database().transaction(async q=>{
   await q('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');
   const count=await q("SELECT COUNT(*)::int n FROM accounting_operational_costs WHERE owner_id=$1 AND kind='allocate'",
     [ctx!.actorId]);
   const rows=await q(`SELECT a.id,a.order_id AS "orderId",a.cost_center_id AS "costCenterId",
    c.code AS "centerCode",a.source_kind AS "sourceKind",a.source_id AS "sourceId",
    a.amount_scaled::text AS "amountScaled",a.effective_on AS "effectiveOn",
    a.created_at AS "createdAt",j.journal_id AS "journalId",
    (rev.id IS NOT NULL) AS reversed
    FROM accounting_operational_costs a
    JOIN accounting_cost_centers c ON c.id=a.cost_center_id AND c.owner_id=a.owner_id
    LEFT JOIN accounting_operational_costs rev ON rev.reverses_id=a.id AND rev.owner_id=a.owner_id
    LEFT JOIN accounting_operational_cost_journal_links j ON j.cost_id=a.id AND j.owner_id=a.owner_id
    WHERE a.owner_id=$1 AND a.kind='allocate' ORDER BY a.created_at DESC,a.id DESC LIMIT 25 OFFSET $2`,
    [ctx!.actorId,(page-1)*25]);
   return {items:rows.rows,total:Number(count.rows[0]?.n??0)};
  });
  return respond({...result,pageInfo:{page,pageSize:25,total:result.total,hasMore:page*25<result.total},
   accounting:'Apropriações operacionais não geram diário automático. Vínculo contábil exige diário já publicado e valor conciliado.'},ctx);
 }catch(e){return failure(e,ctx);}
}
export async function POST(request:Request){
 let ctx:RequestContext|undefined;
 try{
  ctx=requestContext(request,true);
  const parsed=command.safeParse(await jsonBody(request));
  if(!parsed.success)throw new ApiError(400,'VALIDATION_FAILED','Apropriação operacional inválida.');
  const p=parsed.data,hash=await fingerprint({owner:ctx.actorId,scope:'accounting.operationalCost',command:p});
  const result=await database().transaction(async q=>{
   await q('SELECT pg_advisory_xact_lock(hashtext($1))',[p.key]);
   const prior=await q('SELECT actor_id,request_hash,result FROM accounting_operational_cost_events WHERE id=$1',[p.key]);
   if(prior.rowCount){
    const row=prior.rows[0];if(row.actor_id!==ctx!.actorId||row.request_hash!==hash)
     throw new ApiError(409,'IDEMPOTENCY_CONFLICT','Chave de custo utilizada em outra operação.');
    return {...(typeof row.result==='string'?JSON.parse(row.result):row.result),replayed:true};
   }
   let allocationId:string,orderId:string,receipt:Record<string,unknown>;
   if(p.action==='allocate'){
    let source;
    if(p.sourceKind==='rental'){
     source=await q(`SELECT r.order_id,r.status,
       ((r.return_meter_milli-r.delivery_meter_milli)::numeric*r.hourly_rate_scaled/1000)::numeric(38,0)::text AS amount
       FROM rental_jobs r WHERE r.id=$1 AND r.owner_id=$2 FOR SHARE`,[p.sourceId,ctx!.actorId]);
     if(!source.rowCount||source.rows[0].status!=='returned')
      throw new ApiError(409,'SOURCE_NOT_COMPLETED','Locação deve estar devolvida.');
    }else{
     source=await q(`SELECT t.order_id,t.status,
      ((t.odometer_end_milli-t.odometer_start_milli)::numeric*t.cost_per_km_scaled/1000)::numeric(38,0)::text AS amount
      FROM transport_jobs t WHERE t.id=$1 AND t.owner_id=$2 FOR SHARE`,[p.sourceId,ctx!.actorId]);
     if(!source.rowCount||source.rows[0].status!=='completed')
      throw new ApiError(409,'SOURCE_NOT_COMPLETED','Transporte deve estar concluído.');
    }
    const amount=BigInt(String(source.rows[0].amount));
    if(amount<=0n||amount>9223372036854775807n)
     throw new ApiError(409,'VALUATION_INVALID','Custo efetivo fora dos limites de apropriação.');
    const center=await q("SELECT id FROM accounting_cost_centers WHERE id=$1 AND owner_id=$2 AND status='active' FOR SHARE",
     [p.costCenterId,ctx!.actorId]);
    if(!center.rowCount)throw new ApiError(409,'COST_CENTER_UNAVAILABLE','Centro de custo inativo ou de outra empresa.');
    await assertFinancePeriodOpen(q,ctx!.actorId,p.effectiveOn);
    const old=await q(`SELECT id FROM accounting_operational_costs WHERE owner_id=$1
      AND source_kind=$2 AND source_id=$3 AND kind='allocate'`,[ctx!.actorId,p.sourceKind,p.sourceId]);
    if(old.rowCount)throw new ApiError(409,'COST_ALREADY_ALLOCATED','Fonte operacional já apropriada.');
    orderId=String(source.rows[0].order_id);allocationId=p.key;
    receipt={ok:true,resource:{type:'operationalCost',id:p.key,orderId,costCenterId:p.costCenterId,
      amountScaled:String(amount),sourceKind:p.sourceKind,sourceId:p.sourceId}};
    await q(`INSERT INTO accounting_operational_costs(id,owner_id,order_id,cost_center_id,source_kind,source_id,
     kind,amount_scaled,effective_on,reverses_id,actor_id,request_hash,result,correlation_id,created_at)
     VALUES($1,$2,$3,$4,$5,$6,'allocate',$7,$8,NULL,$2,$9,$10,$11,now())`,
     [p.key,ctx!.actorId,orderId,p.costCenterId,p.sourceKind,p.sourceId,String(amount),
      p.effectiveOn,hash,JSON.stringify(receipt),ctx!.correlationId]);
   }else{
    const previous=await q(`SELECT * FROM accounting_operational_costs WHERE id=$1 AND owner_id=$2
     AND kind='allocate' FOR UPDATE`,[p.allocationId,ctx!.actorId]);
    if(!previous.rowCount)throw new ApiError(404,'NOT_FOUND','Apropriação original não encontrada.');
    const a=previous.rows[0];orderId=String(a.order_id);allocationId=p.allocationId;
    if(p.action==='reverse'){
     await assertFinancePeriodOpen(q,ctx!.actorId,p.effectiveOn);
     await assertFinancePeriodOpen(q,ctx!.actorId,String(a.effective_on).slice(0,10));
     if((await q('SELECT id FROM accounting_operational_costs WHERE reverses_id=$1',[allocationId])).rowCount)
      throw new ApiError(409,'ALREADY_REVERSED','Custo já estornado.');
     if((await q('SELECT id FROM accounting_operational_cost_journal_links WHERE cost_id=$1',[allocationId])).rowCount)
      throw new ApiError(409,'ACCOUNTING_LINK_EXISTS','Custo contabilizado exige regularização do diário vinculado.');
     receipt={ok:true,resource:{type:'operationalCostReversal',id:p.key,reversesId:allocationId,
      amountScaled:String(a.amount_scaled)}};
     await q(`INSERT INTO accounting_operational_costs(id,owner_id,order_id,cost_center_id,source_kind,source_id,
      kind,amount_scaled,effective_on,reverses_id,actor_id,request_hash,result,correlation_id,created_at)
      VALUES($1,$2,$3,$4,$5,$6,'reverse',$7,$8,$9,$2,$10,$11,$12,now())`,
      [p.key,ctx!.actorId,orderId,a.cost_center_id,a.source_kind,a.source_id,a.amount_scaled,
       p.effectiveOn,allocationId,hash,JSON.stringify(receipt),ctx!.correlationId]);
    }else{
     if((await q('SELECT id FROM accounting_operational_costs WHERE reverses_id=$1',[allocationId])).rowCount)
      throw new ApiError(409,'ALREADY_REVERSED','Não contabilize custo estornado.');
     const posted=await q(`SELECT j.id FROM journal_entries j
       WHERE j.id=$1 AND j.actor_id=$2 AND j.status='posted' AND j.reversal_of IS NULL
       AND NOT EXISTS(SELECT 1 FROM journal_entries rev WHERE rev.reversal_of=j.id)
       FOR SHARE OF j`,[p.journalId,ctx!.actorId]);
     if(!posted.rowCount)throw new ApiError(409,'JOURNAL_NOT_MATCHED','Diário publicado não disponível.');
     const journal=await q(`SELECT COALESCE(SUM(debit) FILTER(WHERE cost_center_id=$2),0)::text AS debit,
       COALESCE(SUM(credit) FILTER(WHERE cost_center_id=$2),0)::text AS credit
       FROM journal_lines WHERE entry_id=$1`,[p.journalId,a.cost_center_id]);
     if(!journal.rowCount||BigInt(String(journal.rows[0].debit))!==BigInt(String(a.amount_scaled))||
       BigInt(String(journal.rows[0].credit))!==0n)
      throw new ApiError(409,'JOURNAL_NOT_MATCHED','Diário publicado não corresponde ao custo do centro.');
     receipt={ok:true,resource:{type:'operationalCostJournalLink',id:p.key,allocationId,journalId:p.journalId}};
     await q(`INSERT INTO accounting_operational_cost_journal_links(id,owner_id,cost_id,journal_id,
       actor_id,request_hash,result,correlation_id,created_at)
       VALUES($1,$2,$3,$4,$2,$5,$6,$7,now())`,
       [p.key,ctx!.actorId,allocationId,p.journalId,hash,JSON.stringify(receipt),ctx!.correlationId]);
    }
   }
   await q(`INSERT INTO accounting_operational_cost_events(id,owner_id,actor_id,order_id,allocation_id,action,
     request_hash,result,correlation_id,created_at) VALUES($1,$2,$2,$3,$4,$5,$6,$7,$8,now())`,
     [p.key,ctx!.actorId,orderId,allocationId,p.action,hash,JSON.stringify(receipt),ctx!.correlationId]);
   return receipt;
  });
  return respond(result,ctx,p.action==='allocate'&&!result.replayed?201:200);
 }catch(e){const err=e as {code?:string};return failure(err?.code==='23505'?
  new ApiError(409,'DUPLICATE_OPERATION','Apropriação ou vínculo já registrado.'):e,ctx);}
}
