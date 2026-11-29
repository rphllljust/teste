import {z} from 'zod';
import {database} from '../../../../../../../../db/raw';
import {ApiError,failure,jsonBody,requestContext,respond,type RequestContext} from '../../../../../../../../lib/api/http';
import {requireIndividualStagingAction} from '../../../../../../../../lib/api/individual-stage-guard';
import {getFieldTime,recordFieldTime,reviewFieldTime} from '../../../../../../../../lib/application/service-field-time';
export const dynamic='force-dynamic';
type Route={params:Promise<{id:string;needId:string}>};
const post=z.discriminatedUnion('action',[
 z.object({action:z.literal('start'),commandKey:z.string().uuid(),assignmentId:z.string().uuid()}).strict(),
 z.object({action:z.literal('stop'),commandKey:z.string().uuid(),assignmentId:z.string().uuid(),startEventId:z.string().uuid()}).strict(),
 z.object({action:z.literal('review'),commandKey:z.string().uuid(),stopEventId:z.string().uuid(),
  decision:z.enum(['accepted','returned']),reason:z.string().trim().min(3).max(1000)}).strict()
]);
async function ids(p:Route){const {id,needId}=await p.params;
 if(!z.string().uuid().safeParse(id).success||!z.string().uuid().safeParse(needId).success)
  throw new ApiError(400,'VALIDATION_FAILED','Empresa ou necessidade inválida.');return {id,needId};
}
export async function GET(req:Request,p:Route){let ctx:RequestContext|undefined;try{
 ctx=requestContext(req);const {id,needId}=await ids(p);
 const assignment=new URL(req.url).searchParams.get('assignmentId')??undefined;
 if(assignment&&!z.string().uuid().safeParse(assignment).success)
  throw new ApiError(400,'VALIDATION_FAILED','Atribuição inválida.');
 const result=await database().transaction(q=>getFieldTime(q,{tenantId:id,needId,actorId:ctx!.actorId,
  correlationId:ctx!.correlationId},assignment));
 return respond(result,ctx);
 }catch(e){return failure(e,ctx);}
}
export async function POST(req:Request,p:Route){let ctx:RequestContext|undefined;try{
 ctx=requestContext(req,true);const {id,needId}=await ids(p);
 const parsed=post.safeParse(await jsonBody(req));
 if(!parsed.success)throw new ApiError(400,'VALIDATION_FAILED','Registro de jornada inválido.');
 requireIndividualStagingAction('registro ou aprovação da jornada de campo');
 const c={tenantId:id,needId,actorId:ctx!.actorId,correlationId:ctx!.correlationId};
 const data=await database().transaction(q=>parsed.data.action==='review'?
  reviewFieldTime(q,c,parsed.data):recordFieldTime(q,c,parsed.data));
 return respond(data,ctx,data.replayed?200:201);
 }catch(e){return failure(e,ctx);}
}
