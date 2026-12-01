import {z} from 'zod';
import {database} from '../../../../db/raw';
import {ApiError,failure,requestContext,respond,validDate,type RequestContext} from '../../../../lib/api/http';
import {payableBalance} from '../../../../lib/projections/payables';
import {outstandingExpression} from '../../../../lib/projections/operation';

export const dynamic='force-dynamic';
const category=z.enum(['all','procurement','inventory','capacity','operations','measurements','billing','accounting','receivables','payables','treasury']);
const filters=z.object({category:category.default('all'),
 severity:z.enum(['all','critical','warning']).default('all'),
 q:z.string().trim().max(120).default(''),
 page:z.coerce.number().int().min(1).max(10000).default(1),
 asOf:z.string().refine(validDate).optional()}).strict();
/** Every exception has a persisted owner-scoped source and a destination.
 * It is a read model: identifying a gap never initiates a business transaction.
 */
const source=[
 'WITH events AS (',
 "SELECT 'procurement'::text category,'PURCHASE_ORDER_LATE'::text code,'warning'::text severity,",
 "po.id AS entity_id,NULL::text AS order_id,po.reference AS title,'Compras'::text module,",
 'po.expected_on AS reference_date,po.total::text AS amount_scaled',
 'FROM supplier_purchase_orders po WHERE po.owner_id=$1 AND po.status=\'approved\' AND po.expected_on<$2',
 'UNION ALL',
 "SELECT 'inventory','FREE_STOCK_BELOW_MINIMUM','warning',i.id,NULL::text,",
 "('SKU '||i.sku||' · '||i.name),'Estoque',LEFT(i.created_at,10),'0'::text",
 'FROM inventory_items i WHERE i.owner_id=$1 AND',
 '((SELECT COALESCE(SUM(m.delta),0) FROM inventory_movements m WHERE m.item_id=i.id AND m.owner_id=$1)',
 "-(SELECT COALESCE(SUM(r.quantity-r.consumed_quantity),0) FROM inventory_reservations r WHERE r.item_id=i.id AND r.owner_id=$1 AND r.status='reserved'))<i.minimum",
 'UNION ALL',
 "SELECT 'inventory','RECEIPT_STOCK_MISMATCH','critical',r.id,NULL::text,",
 "('Recebimento de '||i.sku),'Compras',LEFT(p.created_at::text,10),'0'::text",
 'FROM procurement_receipt_lines r JOIN procurement_receipts p ON p.id=r.receipt_id AND p.owner_id=$1',
 'JOIN inventory_items i ON i.id=r.item_id AND i.owner_id=$1',
 'WHERE COALESCE((SELECT SUM(m.delta) FROM inventory_movements m',
 'WHERE m.procurement_receipt_line_id=r.id AND m.owner_id=$1 AND m.item_id=r.item_id),0)<>r.accepted_quantity',
 'UNION ALL',
 // Critical cross-module exceptions are sourced exclusively from current
 // OS plan revision and immutable supply/field/quality events.
 "SELECT 'procurement','OS_SKU_PURCHASE_GAP','warning',b.id::text,n.order_id,",
 "('OS '||LEFT(n.order_id,8)||' · Material '||i.sku),'Compras',n.requested_date,'0'::text",
 'FROM svc_material_plan_bindings b',
 'JOIN svc_needs n ON n.tenant_id=b.tenant_id AND n.id=b.need_id',
 'JOIN service_orders o ON o.id=n.order_id AND o.owner_id=b.owner_id',
 'JOIN inventory_items i ON i.id=b.item_id AND i.owner_id=b.owner_id',
 "WHERE b.owner_id=$1 AND o.status IN ('authorized','executing')",
 'AND b.plan_revision=(SELECT MAX(p.revision) FROM svc_plan_revisions p',
 ' WHERE p.tenant_id=b.tenant_id AND p.need_id=b.need_id)',
 'AND COALESCE((SELECT SUM(a.quantity_milli) FROM svc_supply_plan_allocations a',
 ' WHERE a.tenant_id=b.tenant_id AND a.need_id=b.need_id',
 ' AND a.plan_revision=b.plan_revision AND a.material_binding_id=b.id),0)<b.planned_quantity_milli',
 'UNION ALL',
 "SELECT 'operations','OS_QUALITY_HOLD_OPEN',",
 " CASE WHEN h.severity='critical' THEN 'critical' ELSE 'warning' END,",
 " h.id::text,n.order_id,('Bloqueio '||h.kind||' · '||LEFT(h.description,60)),",
 " 'Ordens de serviço',h.opened_at::date::text,'0'::text",
 'FROM svc_quality_holds h',
 'JOIN svc_needs n ON n.tenant_id=h.tenant_id AND n.id=h.need_id',
 'JOIN service_orders o ON o.id=n.order_id',
 'WHERE o.owner_id=$1 AND o.status NOT IN (\'completed\',\'cancelled\')',
 'AND NOT EXISTS(SELECT 1 FROM svc_quality_hold_decisions d WHERE d.hold_id=h.id)',
 'UNION ALL',
 "SELECT 'operations','OS_FIELD_SHIFT_OPEN','warning',t.id::text,n.order_id,",
 "('Jornada iniciada sem encerramento · OS '||LEFT(n.order_id,8)),",
 " 'Execução',t.occurred_at::date::text,'0'::text",
 'FROM svc_field_time_events t',
 'JOIN svc_needs n ON n.tenant_id=t.tenant_id AND n.id=t.need_id',
 'JOIN service_orders o ON o.id=n.order_id',
 "WHERE o.owner_id=$1 AND o.status='executing' AND t.kind='start'",
 'AND NOT EXISTS(SELECT 1 FROM svc_field_time_events stop WHERE stop.start_event_id=t.id)',
 'UNION ALL',
 "SELECT 'capacity','ASSET_IN_MAINTENANCE_ALLOCATED','critical',a.id,a.order_id,",
 "('Ativo '||asset.code||' · '||asset.name),'Recursos',LEFT(a.starts_at::text,10),'0'::text",
 'FROM resource_allocations a JOIN assets asset ON asset.id=a.resource_id AND asset.owner_id=a.owner_id',
 "WHERE a.owner_id=$1 AND a.resource_type='asset' AND a.status='active' AND asset.status<>'active'",
 'UNION ALL',
 "SELECT 'capacity','BOOKING_ON_FINISHED_OS','warning',a.id,a.order_id,",
 "('Alocação '||LEFT(a.id,8)),'Recursos',LEFT(a.starts_at::text,10),'0'::text",
 'FROM resource_allocations a JOIN service_orders o ON o.id=a.order_id AND o.owner_id=a.owner_id',
 "WHERE a.owner_id=$1 AND a.status='active' AND o.status IN ('completed','cancelled')",
 'UNION ALL',
 "SELECT 'treasury','RECEIPT_WITHOUT_BANK_MATCH','warning',s.id,o.id,",
 "('Recebimento '||LEFT(s.id,8)),'Caixa e conciliação',s.effective_date,s.amount::text",
 'FROM receivable_settlements s JOIN receivables r ON r.id=s.receivable_id',
 'JOIN invoices i ON i.id=r.invoice_id JOIN service_orders o ON o.id=i.order_id AND o.owner_id=$1',
 "WHERE s.actor_id=$1 AND s.kind='receipt'",
 'AND NOT EXISTS(SELECT 1 FROM receivable_settlements rev WHERE rev.reverses_id=s.id)',
 'AND NOT EXISTS(SELECT 1 FROM bank_reconciliation_events e',
 "WHERE e.receipt_id=s.id AND e.actor_id=$1 AND e.kind='match'",
 'AND NOT EXISTS(SELECT 1 FROM bank_reconciliation_events undo WHERE undo.reverses_id=e.id))',
 'UNION ALL',
 "SELECT 'treasury','PAYMENT_WITHOUT_BANK_MATCH','warning',pay.id,NULL::text,",
 "('Fornecedor pago '||LEFT(pay.id,8)),'Caixa e conciliação',pay.effective_date,pay.amount::text",
 'FROM payable_payments pay JOIN payables p ON p.id=pay.payable_id AND p.actor_id=$1',
 "WHERE pay.actor_id=$1 AND pay.kind='payment'",
 'AND NOT EXISTS(SELECT 1 FROM payable_payments rev WHERE rev.reverses_id=pay.id)',
 'AND NOT EXISTS(SELECT 1 FROM bank_reconciliation_events e',
 "WHERE e.payment_id=pay.id AND e.actor_id=$1 AND e.kind='match'",
 'AND NOT EXISTS(SELECT 1 FROM bank_reconciliation_events undo WHERE undo.reverses_id=e.id))',

 'UNION ALL',
 "SELECT 'operations','COMPLETED_WITHOUT_MEASUREMENT','warning',o.id,o.id,o.title,'Ordens de serviço',",
 "COALESCE(o.due_date,LEFT(o.created_at,10)),'0'::text FROM service_orders o",
 "WHERE o.owner_id=$1 AND o.status='completed' AND NOT EXISTS",
 '(SELECT 1 FROM measurements m WHERE m.order_id=o.id AND m.status<>\'cancelled\')',
 'UNION ALL',
 "SELECT 'measurements','MEASUREMENT_PENDING_APPROVAL','warning',m.id,o.id,m.description,'Medições',",
 'LEFT(m.created_at,10),m.amount::text FROM measurements m',
 'JOIN service_orders o ON o.id=m.order_id AND o.owner_id=$1',
 "WHERE m.status IN ('draft','submitted')",
 'UNION ALL',
 "SELECT 'operations','EXECUTION_NOT_MEASURED','warning',e.id,o.id,",
 "('Execução '||e.reference),'Execução',e.effective_date,'0'::text",
 'FROM execution_entries e JOIN service_orders o ON o.id=e.order_id AND o.owner_id=$1',
 "WHERE o.status='completed' AND e.kind='report'",
 'AND NOT EXISTS(SELECT 1 FROM execution_entries undo WHERE undo.reverses_id=e.id)',
 "AND NOT EXISTS(SELECT 1 FROM measurements m WHERE m.execution_entry_id=e.id AND m.status<>'cancelled')",
 'UNION ALL',
 "SELECT 'measurements','APPROVED_UNBILLED','warning',m.id,o.id,m.description,'Medições',",
 'LEFT(m.created_at,10),m.amount::text FROM measurements m',
 'JOIN service_orders o ON o.id=m.order_id AND o.owner_id=$1',
 "WHERE m.status='approved' AND NOT EXISTS(SELECT 1 FROM invoices i WHERE i.measurement_id=m.id)",
 'UNION ALL',
 "SELECT 'billing','INVOICE_WITHOUT_RECEIVABLE','critical',i.id,o.id,",
 "('Fatura '||LEFT(i.id,8)),'Faturamento',LEFT(i.created_at,10),i.amount::text",
 'FROM invoices i JOIN service_orders o ON o.id=i.order_id AND o.owner_id=$1',
 'WHERE NOT EXISTS(SELECT 1 FROM receivables r WHERE r.invoice_id=i.id)',
 'UNION ALL',
 "SELECT 'accounting','INVOICE_JOURNAL_UNVERIFIED','warning',i.id,o.id,",
 "('Fatura '||LEFT(i.id,8)),'Contabilidade',LEFT(i.created_at,10),i.amount::text",
 'FROM invoices i JOIN service_orders o ON o.id=i.order_id AND o.owner_id=$1',
 'LEFT JOIN accounting_invoice_links l ON l.invoice_id=i.id AND l.actor_id=$1',
 'LEFT JOIN journal_entries j ON j.id=l.journal_id AND j.actor_id=$1',
 'WHERE NOT COALESCE((l.id IS NOT NULL AND l.amount=i.amount',
 "AND j.status='posted' AND j.reversal_of IS NULL",
 'AND NOT EXISTS(SELECT 1 FROM journal_entries rev WHERE rev.reversal_of=j.id)',
 'AND (SELECT COALESCE(SUM(debit),0) FROM journal_lines jl WHERE jl.entry_id=j.id)=i.amount',
 'AND (SELECT COALESCE(SUM(credit),0) FROM journal_lines jl WHERE jl.entry_id=j.id)=i.amount),FALSE)',
 'UNION ALL',
 "SELECT 'receivables','RECEIVABLE_OVERDUE','warning',r.id,o.id,",
 "('Recebível '||LEFT(r.id,8)),'Financeiro',r.due_date,("+outstandingExpression+")::text",
 'FROM receivables r JOIN invoices i ON i.id=r.invoice_id',
 'JOIN service_orders o ON o.id=i.order_id AND o.owner_id=$1',
 "WHERE r.due_date<$2 AND ("+outstandingExpression+")>0",
 'UNION ALL',
 "SELECT 'payables','PAYABLE_OVERDUE','warning',p.id,NULL::text,p.supplier,",
 "'Contas a pagar',p.due_date,("+payableBalance+")::text FROM payables p",
 "WHERE p.actor_id=$1 AND p.due_date<$2 AND ("+payableBalance+")>0",
 'UNION ALL',
 "SELECT 'accounting','PAYABLE_GL_UNVERIFIED','warning',p.id,NULL::text,",
 "('Obrigação '||LEFT(p.id,8)),'Contabilidade',LEFT(p.created_at,10),p.amount::text",
 'FROM payables p LEFT JOIN accounting_payable_links l ON l.payable_id=p.id AND l.actor_id=p.actor_id',
 'LEFT JOIN journal_entries j ON j.id=l.journal_id AND j.actor_id=p.actor_id',
 'WHERE p.actor_id=$1 AND NOT COALESCE((l.id IS NOT NULL AND l.amount=p.amount',
 "AND j.status='posted' AND j.reversal_of IS NULL",
 'AND NOT EXISTS(SELECT 1 FROM journal_entries rev WHERE rev.reversal_of=j.id)',
 'AND (SELECT COALESCE(SUM(debit),0) FROM journal_lines WHERE entry_id=j.id)=p.amount',
 'AND (SELECT COALESCE(SUM(credit),0) FROM journal_lines WHERE entry_id=j.id)=p.amount),FALSE)',
 'UNION ALL',
 "SELECT 'accounting','PAYMENT_GL_UNVERIFIED','warning',e.id,NULL::text,",
 "('Baixa fornecedor '||LEFT(e.id,8)),'Contabilidade',e.effective_date,e.amount::text",
 'FROM payable_payments e JOIN payables p ON p.id=e.payable_id AND p.actor_id=$1',
 'LEFT JOIN accounting_payable_payment_links l ON l.payment_id=e.id AND l.actor_id=p.actor_id',
 'LEFT JOIN journal_entries j ON j.id=l.journal_id AND j.actor_id=p.actor_id',
 'WHERE NOT COALESCE((l.id IS NOT NULL AND l.amount=e.amount AND l.kind=e.kind',
 'AND l.effective_date=e.effective_date AND j.effective_date=e.effective_date',
 "AND j.status='posted'",
 'AND (SELECT COALESCE(SUM(debit),0) FROM journal_lines WHERE entry_id=j.id)=e.amount',
 'AND (SELECT COALESCE(SUM(credit),0) FROM journal_lines WHERE entry_id=j.id)=e.amount),FALSE)',
 'UNION ALL',
 "SELECT 'accounting','RECEIPT_GL_UNVERIFIED','warning',s.id,o.id,",
 "('Baixa recebível '||LEFT(s.id,8)),'Contabilidade',s.effective_date,s.amount::text",
 'FROM receivable_settlements s JOIN receivables r ON r.id=s.receivable_id',
 'JOIN invoices i ON i.id=r.invoice_id JOIN service_orders o ON o.id=i.order_id AND o.owner_id=$1',
 'LEFT JOIN accounting_settlement_links l ON l.settlement_id=s.id AND l.actor_id=o.owner_id',
 'LEFT JOIN journal_entries j ON j.id=l.journal_id AND j.actor_id=o.owner_id',
 'WHERE NOT COALESCE((l.id IS NOT NULL AND l.kind=s.kind AND l.amount=s.amount',
 'AND l.effective_date=s.effective_date AND j.effective_date=s.effective_date',
 "AND j.status='posted'",
 'AND (SELECT COALESCE(SUM(debit),0) FROM journal_lines WHERE entry_id=j.id)=s.amount',
 'AND (SELECT COALESCE(SUM(credit),0) FROM journal_lines WHERE entry_id=j.id)=s.amount),FALSE)',
 'UNION ALL',
 "SELECT 'treasury','BANK_LINE_UNMATCHED','warning',l.id,NULL::text,",
 "(s.account_reference||' · '||l.description),'Caixa e conciliação',l.booked_date,l.amount::text",
 'FROM bank_statement_lines l JOIN bank_statements s ON s.id=l.statement_id AND s.actor_id=$1',
 'WHERE NOT EXISTS (SELECT 1 FROM bank_reconciliation_events m',
 "WHERE m.line_id=l.id AND m.actor_id=$1 AND m.kind='match'",
 'AND NOT EXISTS(SELECT 1 FROM bank_reconciliation_events u WHERE u.reverses_id=m.id))',
 ')'
].join(' ');

/**
 * Evaluate exactly one active persisted exception for its canonical ledger
 * owner. This is read-only and must be invoked only after authenticated ACL.
 * Treatment notes can never substitute for disappearance of source evidence.
 */
export async function isPersistedExceptionOpen(
 query:(sql:string,params?:unknown[])=>Promise<{rows:Array<Record<string,unknown>>}>,
 ownerId:string,categoryCode:string,ruleCode:string,entityId:string,asOf:string,
):Promise<boolean>{
 const r=await query(source+
   " SELECT EXISTS(SELECT 1 FROM events WHERE category=$3 AND code=$4 AND entity_id=$5) AS open",
   [ownerId,asOf,categoryCode,ruleCode,entityId]);
 return r.rows[0]?.open===true;
}

type CategoryRow={category:string;total:number};
type ExceptionRow={category:string;code:string;severity:string;entity_id:string;order_id:string|null;
 title:string;module:string;reference_date:string;amount_scaled:string};

export async function GET(request:Request){
 let ctx:RequestContext|undefined;
 try{
  ctx=requestContext(request);
  const parsed=filters.safeParse(Object.fromEntries(new URL(request.url).searchParams));
  if(!parsed.success)throw new ApiError(400,'VALIDATION_FAILED','Filtros do centro de exceções inválidos.');
  const f=parsed.data,asOf=f.asOf??new Date().toISOString().slice(0,10);
  const data=await database().transaction(async q=>{
   await q('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');
   const searchFilter=" WHERE ($3='all' OR severity=$3) AND "+
    "($4='' OR title ILIKE '%'||$4||'%' OR code ILIKE '%'||$4||'%' "+
    "OR entity_id ILIKE '%'||$4||'%')";
   const counts=await q(source+' SELECT category,COUNT(*)::int AS total FROM events'+
    searchFilter+' GROUP BY category ORDER BY category',
    [ctx!.actorId,asOf,f.severity,f.q]);
   const page=await q(source+' SELECT category,code,severity,entity_id,order_id,title,module,'+
    'reference_date,amount_scaled FROM events WHERE ($3=\'all\' OR category=$3) '+
    "AND ($4='all' OR severity=$4) AND "+
    "($5='' OR title ILIKE '%'||$5||'%' OR code ILIKE '%'||$5||'%' "+
    "OR entity_id ILIKE '%'||$5||'%') "+
    "ORDER BY CASE severity WHEN 'critical' THEN 0 ELSE 1 END,reference_date ASC NULLS LAST,"+
    'category,entity_id LIMIT $6 OFFSET $7',
    [ctx!.actorId,asOf,f.category,f.severity,f.q,26,(f.page-1)*25]);
   return {counts:counts.rows as CategoryRow[],rows:page.rows as ExceptionRow[]};
  });
  const counts=data.counts.map(row=>({category:row.category,total:Number(row.total)}));
  const total=f.category==='all'?counts.reduce((n,r)=>n+r.total,0):
   counts.find(r=>r.category===f.category)?.total??0;
  return respond({
   asOf,filters:{category:f.category,severity:f.severity,q:f.q},items:data.rows.slice(0,25).map(row=>({
    category:row.category,code:row.code,severity:row.severity,id:row.entity_id,
    exceptionKey:[row.category,row.code,row.entity_id].join(':'),
    orderId:row.order_id,title:row.title,module:row.module,date:row.reference_date,
    amountScaled:row.amount_scaled,
   })),
   summary:{total,allOpen:counts.reduce((n,r)=>n+r.total,0),byCategory:counts},
   pageInfo:{page:f.page,pageSize:25,total,hasMore:f.page*25<total},
   scope:'authenticated_owner',source:'persisted_operational_finance_accounting_and_bank_facts',
   warnings:['Fila de exceções documental: vínculos sem diário válido impedem certificação contábil Tier 1 e precisam de regularização autorizada.',
    'Os registros financeiros usam saldos atuais por vencimento. Não reconstituem posições históricas.',
    'Compras aprovadas sem entrada real em estoque não satisfazem disponibilidade física; conciliação bancária exige evento ativo por pagamento ou recebimento.',
    'A fila encaminha ao módulo responsável, sem executar comandos nem aprovar exceções automaticamente.'],
   generatedAt:new Date().toISOString(),
  },ctx);
 }catch(error){return failure(error,ctx);}
}
