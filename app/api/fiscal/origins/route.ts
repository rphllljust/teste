import {z} from 'zod';
import {database} from '../../../../db/raw';
import {ApiError,failure,requestContext,respond,type RequestContext} from '../../../../lib/api/http';
export const dynamic='force-dynamic';
const input=z.object({page:z.coerce.number().int().min(1).max(100000).default(1),q:z.string().trim().max(160).default('')}).strict();
export async function GET(request:Request){
 let context:RequestContext|undefined;
 try{
  context=requestContext(request);
  const parsed=input.safeParse(Object.fromEntries(new URL(request.url).searchParams));
  if(!parsed.success)throw new ApiError(400,'VALIDATION_FAILED','Consulta de origens fiscais inválida.');
  const {page,q}=parsed.data,term='%'+q+'%',offset=(page-1)*100,db=database();
  // Fetch one extra row per source to distinguish a complete page from a
  // truncated catalog. Every query is scoped to the authenticated owner.
  const batch=await db.batch([
   db.prepare(`SELECT id,legal_name FROM clients WHERE owner_id=? AND status='active'
    AND (legal_name ILIKE ? OR id ILIKE ?) ORDER BY legal_name ASC,id ASC LIMIT 101 OFFSET ?`)
    .bind(context.actorId,term,term,offset),
   db.prepare(`SELECT id,title,contract_id AS "contractId" FROM service_orders
    WHERE owner_id=? AND status<>'cancelled' AND (title ILIKE ? OR id ILIKE ?)
    ORDER BY created_at DESC,id DESC LIMIT 101 OFFSET ?`)
    .bind(context.actorId,term,term,offset),
   db.prepare(`SELECT id,reference FROM contracts
    WHERE owner_id=? AND status NOT IN ('cancelled','closed') AND (reference ILIKE ? OR id ILIKE ?)
    ORDER BY created_at DESC,id DESC LIMIT 101 OFFSET ?`)
    .bind(context.actorId,term,term,offset),
   db.prepare(`SELECT i.id,i.amount,i.due_date AS "dueDate",i.order_id AS "orderId"
    FROM invoices i JOIN service_orders o ON o.id=i.order_id
    WHERE o.owner_id=? AND i.id ILIKE ? ORDER BY i.created_at DESC,i.id DESC LIMIT 101 OFFSET ?`)
    .bind(context.actorId,term,offset),
   db.prepare(`SELECT r.id,r.amount,r.due_date AS "dueDate",r.invoice_id AS "invoiceId"
    FROM receivables r JOIN invoices i ON i.id=r.invoice_id
    JOIN service_orders o ON o.id=i.order_id
    WHERE o.owner_id=? AND r.id ILIKE ? ORDER BY r.created_at DESC,r.id DESC LIMIT 101 OFFSET ?`)
    .bind(context.actorId,term,offset),
   db.prepare(`SELECT id,source_reference,amount,due_date FROM payables
    WHERE actor_id=? AND (source_reference ILIKE ? OR id ILIKE ?)
    ORDER BY created_at DESC,id DESC LIMIT 101 OFFSET ?`)
    .bind(context.actorId,term,term,offset),
  ]);
  const names=['clients','orders','contracts','invoices','receivables','payables'] as const;
  const full=Object.fromEntries(names.map((name,i)=>[name,(batch[i] as {results:Array<Record<string,unknown>>}).results]));
  const lists=Object.fromEntries(names.map(name=>[name,(full[name] as Array<Record<string,unknown>>).slice(0,100)]));
  const more=names.some(name=>(full[name] as unknown[]).length>100);
  return respond({...lists,pageInfo:{page,pageSize:100,hasMore:more},source:'manual_fiscal_internal_records'},context);
 }catch(error){return failure(error,context);}
}
