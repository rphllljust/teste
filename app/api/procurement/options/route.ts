import {z} from 'zod';
import {database} from '../../../../db/raw';
import {ApiError,failure,requestContext,respond,type RequestContext} from '../../../../lib/api/http';

export const dynamic='force-dynamic';
const args=z.object({
 kind:z.enum(['suppliers','inventoryItems']),
 q:z.string().trim().max(120).default(''),
 page:z.coerce.number().int().min(1).max(100000).default(1),
}).strict();

export async function GET(request:Request){
 let ctx:RequestContext|undefined;
 try{
  ctx=requestContext(request);
  const qs=new URL(request.url).searchParams;
  if([...qs.keys()].some(k=>!['kind','q','page'].includes(k)))
   throw new ApiError(400,'VALIDATION_FAILED','Filtro do catálogo de compras inválido.');
  const parsed=args.safeParse(Object.fromEntries(qs.entries()));
  if(!parsed.success)throw new ApiError(400,'VALIDATION_FAILED','Filtro do catálogo de compras inválido.');
  const v=parsed.data,term='%'+v.q+'%',offset=(v.page-1)*50;
  const result=await database().transaction(async q=>{
   await q('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');
   const table=v.kind==='suppliers'?'suppliers':'inventory_items';
   const where=v.kind==='suppliers'
    ?'owner_id=$1 AND status=\'active\' AND (legal_name ILIKE $2 OR document ILIKE $2)'
    :'owner_id=$1 AND (name ILIKE $2 OR sku ILIKE $2)';
   const columns=v.kind==='suppliers'
    ?'id,legal_name AS "legalName",document'
    :'id,sku,name,unit';
   const sort=v.kind==='suppliers'?'legal_name ASC,id ASC':'sku ASC,id ASC';
   // Only the identifier/type comes from validated enums; all user criteria
   // and organization identity are SQL parameters.
   const count=await q('SELECT COUNT(*)::int n FROM '+table+' WHERE '+where,[ctx!.actorId,term]);
   const rows=await q('SELECT '+columns+' FROM '+table+' WHERE '+where+' ORDER BY '+sort+' LIMIT 50 OFFSET $3',
    [ctx!.actorId,term,offset]);
   return {items:rows.rows,pageInfo:{page:v.page,pageSize:50,total:Number(count.rows[0]?.n??0),
    hasMore:v.page*50<Number(count.rows[0]?.n??0)}};
  });
  return respond(result,ctx);
 }catch(error){return failure(error,ctx);}
}
