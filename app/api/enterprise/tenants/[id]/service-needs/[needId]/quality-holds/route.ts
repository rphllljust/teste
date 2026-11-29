import {z} from 'zod';
import {database} from '../../../../../../../../db/raw';
import {ApiError,failure,jsonBody,requestContext,respond,type RequestContext} from '../../../../../../../../lib/api/http';
import {requireIndividualStagingAction} from '../../../../../../../../lib/api/individual-stage-guard';
import {getQualityHolds,openQualityHold,decideQualityHold} from '../../../../../../../../lib/application/service-quality-holds';
export const dynamic='force-dynamic';
type Route={params:Promise<{id:string;needId:string}>};
const command=z.discriminatedUnion('action',[
 z.object({action:z.literal('open'),commandKey:z.string().uuid(),kind:z.enum(['safety','quality','client','material','equipment']),
  severity:z.enum(['minor','major','critical']),description:z.string().trim().min(10).max(2000),
  evidenceRef:z.string().trim().min(3).max(500).nullable().optional(),assignmentId:z.string().uuid().optional()}).strict(),
 z.object({action:z.literal('decide'),commandKey:z.string().uuid(),holdId:z.string().uuid(),
  decision:z.enum(['resolved','rejected']),reason:z.string().trim().min(10).max(2000)}).strict(),
]);
async function ids(route:Route){const {id,needId}=await route.params;
 if(!z.string().uuid().safeParse(id).success||!z.string().uuid().safeParse(needId).success)
  throw new ApiError(400,'VALIDATION_FAILED','Empresa/necessidade inválidas.');return {id,needId};
}
export async function GET(req:Request,route:Route){let ctx:RequestContext|undefined;try{
 ctx=requestContext(req);const {id,needId}=await ids(route);
 return respond(await database().transaction(q=>getQualityHolds(q,{tenantId:id,needId,actorId:ctx!.actorId,correlationId:ctx!.correlationId})),ctx);
 }catch(e){return failure(e,ctx);}
}
export async function POST(req:Request,route:Route){let ctx:RequestContext|undefined;try{
 ctx=requestContext(req,true);const {id,needId}=await ids(route);
 const p=command.safeParse(await jsonBody(req));
 if(!p.success)throw new ApiError(400,'VALIDATION_FAILED','Ocorrência inválida.');
 requireIndividualStagingAction('ocorrência ou resolução de qualidade');
 const c={tenantId:id,needId,actorId:ctx!.actorId,correlationId:ctx!.correlationId};
 const result=await database().transaction(q=>p.data.action==='open'?
  openQualityHold(q,c,p.data):decideQualityHold(q,c,p.data));
 return respond(result,ctx,result.replayed?200:201);
 }catch(e){return failure(e,ctx);}
}
