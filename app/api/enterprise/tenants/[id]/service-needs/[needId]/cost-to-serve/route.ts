import {z} from 'zod';
import {database} from '../../../../../../../../db/raw';
import {ApiError,failure,requestContext,respond,type RequestContext} from '../../../../../../../../lib/api/http';
import {costToServe} from '../../../../../../../../lib/application/service-cost-to-serve';
export const dynamic='force-dynamic';
export async function GET(req:Request,route:{params:Promise<{id:string;needId:string}>}){
 let ctx:RequestContext|undefined;
 try{
  ctx=requestContext(req);const {id,needId}=await route.params;
  if(!z.string().uuid().safeParse(id).success||!z.string().uuid().safeParse(needId).success)
   throw new ApiError(400,'VALIDATION_FAILED','Identificador empresarial inválido.');
  const result=await database().transaction(async q=>{
   await q('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');
   return costToServe(q,{tenantId:id,needId,actorId:ctx!.actorId});
  });
  return respond(result,ctx);
 }catch(e){return failure(e,ctx);}
}
