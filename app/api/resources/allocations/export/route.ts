import {z} from 'zod';
import {database} from '../../../../../db/raw';
import {ApiError,failure,requestContext,type RequestContext} from '../../../../../lib/api/http';

export const dynamic='force-dynamic';
// Refuse rather than publish a partial report if the server cannot safely
// serialize the full authorized resource inventory in this request.
const MAX_EXPORT_RESOURCES=10000;
const queryInput=z.object({
 from:z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
 to:z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
 resourceType:z.enum(['all','professional','asset']).default('all'),
 status:z.enum(['active','released','all']).default('active'),
}).strict();
function cell(value:unknown){
 let text=String(value??'');
 // Prevent Excel/LibreOffice formula evaluation for user-controlled names.
 if(/^[\s\u0000-\u001f]*[=+@-]/.test(text))text="'"+text;
 return '"'+text.replaceAll('"','""')+'"';
}

export async function GET(request:Request){
 let context:RequestContext|undefined;
 try{
  context=requestContext(request);
  const search=new URL(request.url).searchParams;
  const parsed=queryInput.safeParse({
   from:search.get('from')??'',to:search.get('to')??'',
   resourceType:search.get('resourceType')??'all',
   status:search.get('status')??'active',
  });
  if(!parsed.success||[...search.keys()].some(key=>!['from','to','resourceType','status'].includes(key)))
   throw new ApiError(400,'VALIDATION_FAILED','Filtros de exportação inválidos.');
  const p=parsed.data;
  const start=new Date(p.from+'T00:00:00.000Z'),end=new Date(p.to+'T00:00:00.000Z');
  const days=(end.valueOf()-start.valueOf())/86400000;
  if(!Number.isFinite(days)||days<1||days>31||
     start.toISOString().slice(0,10)!==p.from||end.toISOString().slice(0,10)!==p.to)
   throw new ApiError(400,'VALIDATION_FAILED','Informe período de 1 a 31 dias.');

  const rows=await database().transaction(async query=>{
   await query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');
   const params=[context!.actorId,p.resourceType];
   const counts=await query(`SELECT
     (SELECT COUNT(*) FROM professionals WHERE owner_id=$1 AND ($2='all' OR $2='professional'))+
     (SELECT COUNT(*) FROM assets WHERE owner_id=$1 AND ($2='all' OR $2='asset')) AS total`,params);
   const total=BigInt(String(counts.rows[0]?.total??0));
   if(total>BigInt(MAX_EXPORT_RESOURCES))
    throw new ApiError(413,'EXPORT_SCOPE_TOO_LARGE','Escopo excede o limite seguro da exportação; refine o tipo de recurso.');
   const result=await query(`WITH resources AS (
      SELECT id,'professional'::text AS type,name,registration AS reference
        FROM professionals WHERE owner_id=$1 AND ($2='all' OR $2='professional')
      UNION ALL
      SELECT id,'asset'::text AS type,name,code AS reference
        FROM assets WHERE owner_id=$1 AND ($2='all' OR $2='asset')
     ), allocations AS (
      SELECT a.resource_type,a.resource_id,COUNT(*)::integer AS bookings,
        STRING_AGG(o.title,' / ' ORDER BY a.starts_at,a.id) AS linked_orders
      FROM resource_allocations a
      INNER JOIN service_orders o ON o.id=a.order_id AND o.owner_id=a.owner_id
      WHERE a.owner_id=$1 AND a.starts_at<$3 AND a.ends_at>$4
        AND ($2='all' OR a.resource_type=$2)
        AND ($5='all' OR a.status=$5)
      GROUP BY a.resource_type,a.resource_id
     )
     SELECT r.name,r.reference,r.type,
       COALESCE(a.bookings,0)::integer AS bookings,
       COALESCE(a.linked_orders,'') AS linked_orders
     FROM resources r LEFT JOIN allocations a
       ON a.resource_type=r.type AND a.resource_id=r.id
     ORDER BY r.type,r.name,r.id`,
    [context!.actorId,p.resourceType,end.toISOString(),start.toISOString(),p.status]);
   if(BigInt(result.rows.length)!==total)
    throw new ApiError(409,'EXPORT_INCOMPLETE','Inventário inconsistente durante a exportação.');
   return result.rows as Array<{name:string;reference:string;type:string;bookings:number;linked_orders:string}>;
  });
  const records=[
   ['Recurso','Referência','Tipo','Alocações no período','Ordens vinculadas'],
   ...rows.map(row=>[row.name,row.reference,row.type==='professional'?'Profissional':'Ativo',
    String(row.bookings),row.linked_orders]),
  ];
  const csv='\uFEFF'+records.map(row=>row.map(cell).join(';')).join('\r\n')+'\r\n';
  return new Response(csv,{status:200,headers:{
   'Content-Type':'text/csv;charset=utf-8',
   'Content-Disposition':'attachment; filename="cisne-planejamento-'+p.from+'.csv"',
   'Cache-Control':'no-store, private','X-Content-Type-Options':'nosniff',
   'X-Export-Scope':'all-authorized-resources','X-Export-Row-Count':String(rows.length),
  }});
 }catch(error){return failure(error,context);}
}
