import {database} from '../../../../../db/raw';
import {ApiError,failure,requestContext,respond,validDate,type RequestContext} from '../../../../../lib/api/http';
import {getHistoricalLedgerIntegrity} from '../../../../../lib/application/accounting-ledger-integrity';

export const dynamic='force-dynamic';

// Historical figures are read directly from the authorized owner only.
// The endpoint cannot execute corrections, migrate records or post journals.
export async function GET(request:Request){
 let context:RequestContext|undefined;
 try{
  context=requestContext(request);
  const params=new URL(request.url).searchParams;
  const keys=['periodStart','periodEnd'];
  if([...params.keys()].some(key=>!keys.includes(key))||
    keys.some(key=>params.getAll(key).length!==1))
   throw new ApiError(400,'VALIDATION_FAILED','Escopo do inventário contábil inválido.');
  const start=params.get('periodStart')??'',end=params.get('periodEnd')??'';
  if(!validDate(start)||!validDate(end)||start>end)
   throw new ApiError(400,'VALIDATION_FAILED','Competência do inventário contábil inválida.');
  const result=await database().transaction(async query=>{
   await query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');
   return getHistoricalLedgerIntegrity(query,context!.actorId,start,end);
  });
  return respond({...result,advisoryOnly:true},context);
 }catch(error){return failure(error,context);}
}
