import { database } from '../../../../db/raw';
import { ApiError, failure, requestContext, respond, type RequestContext } from '../../../../lib/api/http';

export const dynamic='force-dynamic';

/** Search every fiscal origin with matching tenant, filter and page.
 * The previous unsearchable 100-item cap silently hid valid older records.
 * Server-side validation remains mandatory when posting fiscal documents.
 */
export async function GET(request:Request){
 let context:RequestContext|undefined;
 try{
  context=requestContext(request);
  const params=new URL(request.url).searchParams;
  const q=(params.get('q')??'').trim(),page=Number(params.get('page')??'1');
  if(q.length>120||!Number.isSafeInteger(page)||page<1||page>10000)
   throw new ApiError(400,'VALIDATION_FAILED','Pesquisa de origens fiscais inválida.');
  const size=100,offset=(page-1)*size;
  const bind=[context.actorId,q,q,q,size+1,offset];
  const db=database();
  const batch=await db.batch([
   db.prepare("SELECT id,legal_name FROM clients WHERE owner_id=? AND status='active' "+
     "AND (?='' OR id ILIKE '%'||?||'%' OR legal_name ILIKE '%'||?||'%') "+
     "ORDER BY legal_name,id LIMIT ? OFFSET ?").bind(...bind),
   db.prepare('SELECT id,title,contract_id AS "contractId" FROM service_orders '+
     "WHERE owner_id=? AND status NOT IN ('cancelled') "+
     "AND (?='' OR id ILIKE '%'||?||'%' OR title ILIKE '%'||?||'%') "+
     'ORDER BY created_at DESC,id DESC LIMIT ? OFFSET ?').bind(...bind),
   db.prepare('SELECT id,reference FROM contracts '+
     "WHERE owner_id=? AND status NOT IN ('cancelled','closed') "+
     "AND (?='' OR id ILIKE '%'||?||'%' OR reference ILIKE '%'||?||'%') "+
     'ORDER BY created_at DESC,id DESC LIMIT ? OFFSET ?').bind(...bind),
   db.prepare('SELECT i.id,i.amount,i.due_date AS "dueDate",i.order_id AS "orderId" FROM invoices i '+
     'JOIN service_orders o ON o.id=i.order_id WHERE o.owner_id=? '+
     "AND (?='' OR i.id ILIKE '%'||?||'%' OR o.title ILIKE '%'||?||'%') "+
     'ORDER BY i.created_at DESC,i.id DESC LIMIT ? OFFSET ?').bind(...bind),
   db.prepare('SELECT r.id,r.amount,r.due_date AS "dueDate",r.invoice_id AS "invoiceId" FROM receivables r '+
     'JOIN invoices i ON i.id=r.invoice_id JOIN service_orders o ON o.id=i.order_id '+
     "WHERE o.owner_id=? AND (?='' OR r.id ILIKE '%'||?||'%' OR o.title ILIKE '%'||?||'%') "+
     'ORDER BY r.created_at DESC,r.id DESC LIMIT ? OFFSET ?').bind(...bind),
   db.prepare('SELECT id,source_reference,amount,due_date FROM payables '+
     "WHERE actor_id=? AND (?='' OR id ILIKE '%'||?||'%' OR source_reference ILIKE '%'||?||'%') "+
     'ORDER BY created_at DESC,id DESC LIMIT ? OFFSET ?').bind(...bind),
  ]);
  const keys=['clients','orders','contracts','invoices','receivables','payables'] as const;
  const groups=keys.map((key,i)=>({key,rows:batch[i] as {results:Array<Record<string,unknown>>}}));
  const data=Object.fromEntries(groups.map(g=>[g.key,g.rows.results.slice(0,size)]));
  const hasMoreByType=Object.fromEntries(groups.map(g=>[g.key,g.rows.results.length>size]));
  return respond({...data,pageInfo:{page,pageSize:size,hasMore:Object.values(hasMoreByType).some(Boolean),hasMoreByType},
   notice:'Origens internas exibidas por usuário; busca e paginação não equivalem a autorização fiscal externa.'},context);
 }catch(e){return failure(e,context);}
}
