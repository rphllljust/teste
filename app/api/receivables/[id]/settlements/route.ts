import { z } from 'zod';
import { ApiError, failure, fingerprint, jsonBody, requestContext, respond, validDate, type RequestContext } from '../../../../../lib/api/http';
import { registerReceivableSettlement, reverseReceivableSettlement } from '../../../../../lib/application/finance';
import {database} from '../../../../../db/raw';

const command = z.object({ command: z.enum(['record_receipt', 'reverse_receipt']), key: z.string().uuid(), version: z.number().int().nonnegative().optional(), amount: z.string().trim().regex(/^\d{1,12}(?:[,.]\d{1,4})?$/).optional(), effectiveDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), reference: z.string().trim().min(1).max(160), reversesId: z.string().uuid().optional() }).strict();
const money = (value: string) => { const [whole, fraction = ''] = value.split(/[,.]/); return Number(whole) * 10000 + Number(fraction.padEnd(4, '0')); };

export const dynamic='force-dynamic';
export async function GET(request:Request,{params}:{params:Promise<{id:string}>}){
 let ctx:RequestContext|undefined;
 try{
  ctx=requestContext(request);
  const id=(await params).id,qs=new URL(request.url).searchParams;
  const page=Number(qs.get('page')??'1');
  if(!z.string().uuid().safeParse(id).success||!Number.isSafeInteger(page)||page<1||page>10000||
   [...qs.keys()].some(k=>k!=='page'))throw new ApiError(400,'VALIDATION_FAILED','Recebível ou página inválidos.');
  const ledger=await database().transaction(async q=>{
   await q('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');
   const title=await q(`SELECT r.id,r.amount::text AS "principalScaled",r.due_date AS "dueDate",
     i.id AS "invoiceId",o.id AS "orderId",o.contract_id AS "contractId",
     (r.amount-COALESCE((SELECT SUM(CASE WHEN s.kind='receipt' THEN s.amount ELSE -s.amount END)
      FROM receivable_settlements s WHERE s.receivable_id=r.id),0))::text AS "outstandingScaled"
     FROM receivables r JOIN invoices i ON i.id=r.invoice_id
     JOIN service_orders o ON o.id=i.order_id WHERE r.id=$1 AND o.owner_id=$2`,
    [id,ctx!.actorId]);
   if(!title.rowCount)throw new ApiError(404,'NOT_FOUND','Título não pertence ao operador autenticado.');
   const n=await q('SELECT COUNT(*)::int n FROM receivable_settlements WHERE receivable_id=$1 AND actor_id=$2',
    [id,ctx!.actorId]);
   const entries=await q(`SELECT s.id,s.kind,s.amount::text AS "amountScaled",
     s.effective_date AS "effectiveDate",s.reference,s.reverses_id AS "reversesId",
     s.created_at AS "createdAt",l.journal_id AS "journalId",
     EXISTS(SELECT 1 FROM receivable_settlements rev WHERE rev.reverses_id=s.id) AS reversed
     FROM receivable_settlements s LEFT JOIN accounting_settlement_links l ON l.settlement_id=s.id AND l.actor_id=s.actor_id
     WHERE s.receivable_id=$1 AND s.actor_id=$2 ORDER BY s.created_at DESC,s.id DESC LIMIT 25 OFFSET $3`,
     [id,ctx!.actorId,(page-1)*25]);
   const total=Number(n.rows[0]?.n??0);
   return {receivable:title.rows[0],items:entries.rows,pageInfo:{page,pageSize:25,total,hasMore:page*25<total}};
  });
  return respond({...ledger,note:'Baixas têm origem em comandado autenticado; não comprovam conciliação bancária sem vínculo específico.'},ctx);
 }catch(e){return failure(e,ctx);}
}
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  let context: RequestContext | undefined;
  try {
    context = requestContext(request, true);
    const receivableId = (await params).id;
    if (!z.string().uuid().safeParse(receivableId).success) throw new ApiError(400, 'VALIDATION_FAILED', 'Título inválido.');
    const parsed = command.safeParse(await jsonBody(request));
    if (!parsed.success || !validDate(parsed.success ? parsed.data.effectiveDate : '') || (parsed.data.command === 'record_receipt' && !parsed.data.amount) || (parsed.data.command === 'reverse_receipt' && !parsed.data.reversesId)) throw new ApiError(400, 'VALIDATION_FAILED', 'Comando de recebimento inválido.');
    const data = parsed.data;
    const requestHash = await fingerprint({ actor: context.actorId, data: { receivableId, ...data } });
    const result = data.command === 'record_receipt'
      ? await registerReceivableSettlement(context, { receivableId, amount: money(data.amount!), effectiveDate: data.effectiveDate, reference: data.reference, commandKey: data.key, requestHash })
      : await reverseReceivableSettlement(context, { settlementId: data.reversesId!, commandKey: data.key, effectiveDate: data.effectiveDate, reference: data.reference, requestHash });
    return respond(result, context, result.replayed ? 200 : 201);
  } catch (error) { return failure(error, context); }
}
