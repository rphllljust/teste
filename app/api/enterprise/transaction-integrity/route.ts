import {database} from '../../../../db/raw';
import {failure,requestContext,respond,type RequestContext} from '../../../../lib/api/http';
import {enterpriseTransactionIntegrity} from '../../../../lib/application/enterprise-transaction-integrity';

export const dynamic='force-dynamic';

/** Audit canonical cross-module ERP invariants from one REPEATABLE READ snapshot.
 * No DDL, external calls, generated fixtures or hidden fallback to zero results.
 */
export async function GET(request:Request){
 let context:RequestContext|undefined;
 try{
  context=requestContext(request);
  const result=await database().transaction(async q=>{
   await q('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');
   return enterpriseTransactionIntegrity(q,context!.actorId);
  });
  return respond({...result,checkedAt:new Date().toISOString()},context);
 }catch(error){return failure(error,context);}
}
