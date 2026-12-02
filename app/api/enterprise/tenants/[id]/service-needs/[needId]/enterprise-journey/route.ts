import {z} from 'zod';
import {database} from '../../../../../../../../db/raw';
import {ApiError,failure,requestContext,respond,type RequestContext} from '../../../../../../../../lib/api/http';
import {getServiceEnterpriseJourney} from '../../../../../../../../lib/application/service-enterprise-journey';
export const dynamic='force-dynamic';
export async function GET(req:Request,route:{params:Promise<{id:string;needId:string}>}){
 let ctx:RequestContext|undefined;
 try{
  ctx=requestContext(req);const {id,needId}=await route.params;
  if(!z.string().uuid().safeParse(id).success||!z.string().uuid().safeParse(needId).success)
   throw new ApiError(400,'VALIDATION_FAILED','Empresa ou necessidade inválida.');
  const data=await database().transaction(q=>getServiceEnterpriseJourney(q,
   {tenantId:id,needId,actorId:ctx!.actorId,correlationId:ctx!.correlationId}));
  return respond(data,ctx);
 }catch(e){return failure(e,ctx);}
}
