import {z} from 'zod';
import {database} from '../../../../../../db/raw';
import {ApiError,failure,requestContext,respond,type RequestContext} from '../../../../../../lib/api/http';
import {getServiceAssignmentMonitor} from '../../../../../../lib/application/service-assignment-monitor';

export const dynamic='force-dynamic';
export async function GET(request:Request,route:{params:Promise<{id:string}>}){
 let ctx:RequestContext|undefined;
 try{
  ctx=requestContext(request);
  const {id}=await route.params;
  if(!z.string().uuid().safeParse(id).success)
   throw new ApiError(400,'VALIDATION_FAILED','Empresa inválida.');
  const params=new URL(request.url).searchParams;
  const pageRaw=params.get('page')??'1';
  if(params.getAll('page').length>1||!/^[1-9][0-9]{0,3}$|^10000$/.test(pageRaw))
   throw new ApiError(400,'VALIDATION_FAILED','Página inválida.');
  const page=Number(pageRaw),pageSize=50;
  const result=await database().transaction(async q=>{
   await q('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');
   return getServiceAssignmentMonitor(q,{tenantId:id,actorId:ctx!.actorId},{page,pageSize});
  });
  return respond(result,ctx);
 }catch(e){return failure(e,ctx);}
}
