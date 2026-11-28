import {z} from 'zod';
import {database} from '../../../../../../../../db/raw';
import {ApiError,failure,jsonBody,requestContext,respond,type RequestContext} from '../../../../../../../../lib/api/http';
import {commercialOriginDossier,linkCommercialOrigin} from '../../../../../../../../lib/application/service-commercial-origins';
export const dynamic='force-dynamic';
const schema=z.object({commandKey:z.string().uuid(),
 sourceType:z.enum(['proposal','contract','customer_po']),sourceId:z.string().uuid()}).strict();
type Params={params:Promise<{id:string;needId:string}>};
async function context(route:Params){const {id,needId}=await route.params;
 if(!z.string().uuid().safeParse(id).success||!z.string().uuid().safeParse(needId).success)
  throw new ApiError(400,'VALIDATION_FAILED','Empresa ou necessidade inválida.');
 return {id,needId};
}
export async function GET(req:Request,route:Params){
 let ctx:RequestContext|undefined;
 try{ctx=requestContext(req);const {id,needId}=await context(route);
  return respond(await database().transaction(q=>commercialOriginDossier(q,{
   tenantId:id,needId,actorId:ctx!.actorId,correlationId:ctx!.correlationId})),ctx);
 }catch(e){return failure(e,ctx);}
}
export async function POST(req:Request,route:Params){
 let ctx:RequestContext|undefined;
 try{ctx=requestContext(req,true);const {id,needId}=await context(route);
  const p=schema.safeParse(await jsonBody(req));
  if(!p.success)throw new ApiError(400,'VALIDATION_FAILED','Origem comercial inválida.');
  const result=await database().transaction(q=>linkCommercialOrigin(q,{
   tenantId:id,needId,actorId:ctx!.actorId,correlationId:ctx!.correlationId},p.data));
  return respond(result,ctx,result.replayed?200:201);
 }catch(e){return failure(e,ctx);}
}
