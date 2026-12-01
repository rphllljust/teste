import {z} from 'zod';
import {database} from '../../../../../../../../db/raw';
import {ApiError,failure,requestContext,respond,type RequestContext} from '../../../../../../../../lib/api/http';
import {getServiceFulfillmentReadiness} from '../../../../../../../../lib/application/service-fulfillment-readiness';
export const dynamic='force-dynamic';
export async function GET(request:Request,route:{params:Promise<{id:string;needId:string}>}){
 let ctx:RequestContext|undefined;
 try{
  ctx=requestContext(request);const {id,needId}=await route.params;
  if(!z.string().uuid().safeParse(id).success||!z.string().uuid().safeParse(needId).success)
   throw new ApiError(400,'VALIDATION_FAILED','Empresa ou OS inválida.');
  const data=await database().transaction(q=>getServiceFulfillmentReadiness(q,{
   tenantId:id,needId,actorId:ctx!.actorId}));
  return respond(data,ctx);
 }catch(e){return failure(e,ctx);}
}
