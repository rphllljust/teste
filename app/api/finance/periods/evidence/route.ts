import {z} from 'zod';
import {database} from '../../../../../db/raw';
import {ApiError,failure,fingerprint,jsonBody,requestContext,respond,validDate,type RequestContext} from '../../../../../lib/api/http';
import {requireIndividualStagingAction} from '../../../../../lib/api/individual-stage-guard';
import {getPeriodCloseReadiness,lockFinancePeriodScope} from '../../../../../lib/application/finance';

export const dynamic='force-dynamic';

const iso=z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const period=z.object({periodStart:iso,periodEnd:iso}).strict();
const submission=period.extend({
 commandKey:z.string().uuid(),
 expectedSnapshotHash:z.string().regex(/^[0-9a-f]{64}$/),
 reason:z.string().trim().min(15).max(1500),
}).strict();

type Query=(sql:string,params?:unknown[])=>Promise<{rows:Array<Record<string,unknown>>;rowCount:number|null}>;
type Preflight=Awaited<ReturnType<typeof getPeriodCloseReadiness>>;

export const closeControlKeys=[
 'blockingInvoices','invalidCashLinks','unpostedCashEvents',
 'unpostedPayables','unpostedPayablePayments','invalidPayableLinks','invalidPayablePaymentLinks',
 'unmatchedReceipts','unmatchedPayments','invalidActiveBankMatches',
] as const;

export function classifyPeriodEvidence(result:Preflight){
 const blockers=closeControlKeys.map(code=>({code,count:Number(result[code])}))
  .filter(item=>item.count>0);
 if(closeControlKeys.some(code=>!Number.isSafeInteger(Number(result[code]))||Number(result[code])<0))
  throw new ApiError(503,'EVIDENCE_UNAVAILABLE','Não foi possível validar os indicadores de fechamento.');
 return {status:blockers.length?'BLOCKED' as const:'INTERNAL_CHECKS_CLEAR' as const,blockers,
  externalBankVerified:false,productionGo:false,
  warning:'Verificação documental interna: NÃO certifica banco real, obrigação fiscal, aprovação contábil independente, nem GO para produção.'};
}
function checkDates(p:{periodStart:string;periodEnd:string}){
 if(!validDate(p.periodStart)||!validDate(p.periodEnd)||p.periodStart>p.periodEnd)
  throw new ApiError(400,'VALIDATION_FAILED','Competência inválida.');
}
async function snapshot(q:Query,owner:string,values:{periodStart:string;periodEnd:string}){
 const indicators=await getPeriodCloseReadiness(q,owner,values.periodStart,values.periodEnd);
 const status=classifyPeriodEvidence(indicators);
 const closed=await q(
  "SELECT count(*)::int AS count FROM finance_period_closes WHERE actor_id=$1 AND status='closed' "+
  "AND period_start<=$2 AND period_end>=$3",[owner,values.periodStart,values.periodEnd]);
 const canonical={
  ownerId:owner,periodStart:values.periodStart,periodEnd:values.periodEnd,
  indicators,control:status,closedInLedger:Number(closed.rows[0]?.count??0)>0,
  source:'owner_scoped_canonical_ar_ap_gl_bank_no_external_attestation_v6',
 };
 return {canonical,hash:await fingerprint(canonical)};
}
function parseParams(request:Request){
 const v=period.safeParse(Object.fromEntries(new URL(request.url).searchParams));
 if(!v.success)throw new ApiError(400,'VALIDATION_FAILED','Informe início e fim da competência.');
 checkDates(v.data);
 return v.data;
}

export async function GET(request:Request){
 let context:RequestContext|undefined;
 try{
  context=requestContext(request);
  const p=parseParams(request);
  const value=await database().transaction(async q=>{
   await q('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');
   const proof=await snapshot(q,context!.actorId,p);
   const history=await q(
    'SELECT id::text,period_start::text AS "periodStart",period_end::text AS "periodEnd",'+
    'event_status AS "eventStatus",snapshot_hash AS "snapshotHash",'+
    'reason,recorded_by_actor_id AS "recordedBy",recorded_at AS "recordedAt" '+
    'FROM erp_period_close_evidence WHERE owner_id=$1 AND period_start=$2 AND period_end=$3 '+
    'ORDER BY recorded_at DESC,id DESC LIMIT 30',
    [context!.actorId,p.periodStart,p.periodEnd]);
   return {snapshot:proof.canonical,hash:proof.hash,history:history.rows};
  });
  return respond({...value,advisoryOnly:true,readOnly:true,checkedAt:new Date().toISOString()},context);
 }catch(error){return failure(error,context);}
}

/** A permanent observation of today's documents, never a close, approval or
 * auditor's certificate. A stale client fingerprint must be rejected.
 */
export async function POST(request:Request){
 let context:RequestContext|undefined;
 try{
  context=requestContext(request,true);
  requireIndividualStagingAction('registro de evidência financeira');
  const parsed=submission.safeParse(await jsonBody(request));
  if(!parsed.success)throw new ApiError(400,'VALIDATION_FAILED','Dados da evidência inválidos.');
  const input=parsed.data;checkDates(input);
  const requestHash=await fingerprint({ownerId:context.actorId,...input});
  const result=await database().transaction(async q=>{
   await q('SELECT pg_advisory_xact_lock(hashtext($1),hashtext($2))',
    [context!.actorId,'close-proof:'+input.commandKey]);
   const prior=await q('SELECT id::text,request_hash,event_status,snapshot_hash FROM erp_period_close_evidence WHERE owner_id=$1 AND command_key=$2',
    [context!.actorId,input.commandKey]);
   if(prior.rows.length){
    const old=prior.rows[0];
    if(old.request_hash!==requestHash)
     throw new ApiError(409,'IDEMPOTENCY_CONFLICT','Chave já vinculada a outra evidência.');
    return {id:old.id,eventStatus:old.event_status,snapshotHash:old.snapshot_hash,
     replayed:true,externalBankVerified:false,productionGo:false};
   }
   await lockFinancePeriodScope(q,context!.actorId);
   const live=await snapshot(q,context!.actorId,input);
   if(live.hash!==input.expectedSnapshotHash)
    throw new ApiError(409,'EVIDENCE_STALE','Os documentos mudaram; revalide a competência antes de registrar evidência.');
   const id=crypto.randomUUID(),eventStatus=live.canonical.control.status;
   await q('INSERT INTO erp_period_close_evidence '+
    '(id,owner_id,period_start,period_end,event_status,command_key,request_hash,snapshot_hash,snapshot,reason,recorded_by_actor_id,correlation_id) '+
    'VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb,$10,$11,$12)',
    [id,context!.actorId,input.periodStart,input.periodEnd,eventStatus,input.commandKey,requestHash,
     live.hash,JSON.stringify(live.canonical),input.reason,context!.actorId,context!.correlationId]);
   return {id,eventStatus,snapshotHash:live.hash,replayed:false,
    externalBankVerified:false,productionGo:false};
  });
  return respond({result,caution:'Prova interna de snapshot imutável; não encerra competência nem substitui aceite de controller e banco externo.'},
   context,result.replayed?200:201);
 }catch(error){return failure(error,context);}
}
