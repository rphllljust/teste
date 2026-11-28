import {z} from 'zod';
import {database} from '../../../../../../../../db/raw';
import {ApiError,failure,jsonBody,requestContext,respond,type RequestContext} from '../../../../../../../../lib/api/http';
import {materialPlanDossier,bindPlannedMaterial} from '../../../../../../../../lib/application/service-material-plan';
export const dynamic='force-dynamic';
type Route={params:Promise<{id:string;needId:string}>};
async function ids(route:Route){const {id,needId}=await route.params;
 if(!z.string().uuid().safeParse(id).success||!z.string().uuid().safeParse(needId).success)
  throw new ApiError(400,'VALIDATION_FAILED','Empresa ou necessidade inválida.');
 return {id,needId};
}
const body=z.object({
 commandKey:z.string().uuid(),resourceRef:z.string().trim().min(1).max(200),
 unit:z.string().trim().min(1).max(20),itemId:z.string().uuid(),
}).strict();
export async function GET(req:Request,route:Route){
 let c:RequestContext|undefined;
 try{c=requestContext(req);const {id,needId}=await ids(route);
  const data=await database().transaction(q=>materialPlanDossier(q,{
   tenantId:id,needId,actorId:c!.actorId,correlationId:c!.correlationId}));
  return respond(data,c);
 }catch(e){return failure(e,c);}
}
export async function POST(req:Request,route:Route){
 let c:RequestContext|undefined;
 try{c=requestContext(req,true);const {id,needId}=await ids(route);
  const parsed=body.safeParse(await jsonBody(req));
  if(!parsed.success)throw new ApiError(400,'VALIDATION_FAILED','Vínculo de material inválido.');
  const data=await database().transaction(q=>bindPlannedMaterial(q,{
   tenantId:id,needId,actorId:c!.actorId,correlationId:c!.correlationId},parsed.data));
  return respond(data,c,data.replayed?200:201);
 }catch(e){return failure(e,c);}
}
