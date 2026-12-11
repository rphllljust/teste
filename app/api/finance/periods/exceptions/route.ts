import { z } from 'zod';
import { database } from '../../../../../db/raw';
import { ApiError, failure, requestContext, respond, validDate, type RequestContext } from '../../../../../lib/api/http';
import { getFinanceSourceExceptions } from '../../../../../lib/application/finance-source-exceptions';

export const dynamic='force-dynamic';
const types=z.enum(['all','invoice','receivable_settlement','payable','payable_payment']);

// Reconciliation evidence, never an adjustment or a new general-ledger entry.
// The identity is from the existing ERP session and the transaction is read only.
export async function GET(request:Request){
 let context:RequestContext|undefined;
 try{
  context=requestContext(request);
  const params=new URL(request.url).searchParams;
  if([...params.keys()].some(key=>!['periodStart','periodEnd','page','sourceType'].includes(key))||
   ['periodStart','periodEnd','page','sourceType'].some(key=>params.getAll(key).length>1))
   throw new ApiError(400,'VALIDATION_FAILED','Parâmetros do inventário inválidos.');
  const start=params.get('periodStart')??'',end=params.get('periodEnd')??'';
  const pageToken=params.get('page')??'1',sourceType=types.safeParse(params.get('sourceType')??'all');
  if(!validDate(start)||!validDate(end)||start>end||
   !/^[1-9][0-9]{0,3}$/.test(pageToken)||!sourceType.success)
   throw new ApiError(400,'VALIDATION_FAILED','Competência, página ou origem inválida.');
  const page=Number(pageToken);
  const result=await database().transaction(async query=>{
   await query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');
   return getFinanceSourceExceptions(query,context!.actorId,start,end,page,sourceType.data);
  });
  return respond({...result,advisoryOnly:true,
   policy:'Fatos e diários históricos são imutáveis. Identificação e vínculo documental não autorizam contabilização automática ou fechamento.'},context);
 }catch(error){return failure(error,context);}
}
