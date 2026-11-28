import {z} from 'zod';
import {database} from '../../../../../../../../db/raw';
import {ApiError,failure,jsonBody,requestContext,respond,type RequestContext} from '../../../../../../../../lib/api/http';
import {allocatePurchaseDemand,supplyNeedDossier} from '../../../../../../../../lib/application/service-supply-demand';
export const dynamic='force-dynamic';
type P={params:Promise<{id:string;needId:string}>};
const schema=z.object({commandKey:z.string().uuid(),materialBindingId:z.string().uuid(),
 purchaseOrderLineId:z.string().uuid(),quantityMilli:z.number().int().positive().max(999999999999)}).strict();
async function ids(p:P){const {id,needId}=await p.params;
 if(!z.string().uuid().safeParse(id).success||!z.string().uuid().safeParse(needId).success)
  throw new ApiError(400,'VALIDATION_FAILED','Empresa ou necessidade inválida.');return {id,needId};
}
export async function GET(req:Request,p:P){let ctx:RequestContext|undefined;try{
 ctx=requestContext(req);const {id,needId}=await ids(p);
 return respond(await database().transaction(q=>supplyNeedDossier(q,{
  tenantId:id,needId,actorId:ctx!.actorId,correlationId:ctx!.correlationId})),ctx);
 }catch(e){return failure(e,ctx);}
}
export async function POST(req:Request,p:P){let ctx:RequestContext|undefined;try{
 ctx=requestContext(req,true);const {id,needId}=await ids(p);
 const parsed=schema.safeParse(await jsonBody(req));
 if(!parsed.success)throw new ApiError(400,'VALIDATION_FAILED','Alocação de demanda inválida.');
 const result=await database().transaction(q=>allocatePurchaseDemand(q,{
  tenantId:id,needId,actorId:ctx!.actorId,correlationId:ctx!.correlationId},parsed.data));
 return respond(result,ctx,result.replayed?200:201);
 }catch(e){return failure(e,ctx);}
}
