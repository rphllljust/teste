import {ApiError} from '../api/http';

type Query=(sql:string,params?:unknown[])=>Promise<{rows:Array<Record<string,unknown>>}>;
type Severity='critical'|'warning';
type Scope='commercial'|'operations'|'inventory'|'procurement'|'finance'|'accounting'|'treasury';
type Rule={code:string;scope:Scope;severity:Severity;label:string;query:string};

/**
 * Enterprise transaction-integrity engine.  Every finding is derived from
 * persisted canonical PostgreSQL facts, scoped to the authenticated ledger
 * owner.  Read-only snapshots: never mutate, repair, or fabricate evidence.
 * A missing external bank/fiscal service is NOT silently certified here.
 */
export const integrityRules:readonly Rule[]=[
 {code:'OS_CLIENT_OWNER_MISMATCH',scope:'commercial',severity:'critical',
  label:'OS com cliente que não pertence ao mesmo titular',
  query:`SELECT count(*)::int n FROM service_orders o JOIN clients c ON c.id=o.client_id
  WHERE o.owner_id=$1 AND c.owner_id<>o.owner_id`},
 {code:'CONTRACT_CLIENT_MISMATCH',scope:'commercial',severity:'critical',
  label:'OS e contrato associados a clientes diferentes',
  query:`SELECT count(*)::int n FROM service_orders o JOIN contracts c ON c.id=o.contract_id
  WHERE o.owner_id=$1 AND (c.owner_id<>o.owner_id OR c.client_id<>o.client_id)`},
 {code:'INVOICE_RECEIVABLE_MISMATCH',scope:'finance',severity:'critical',
  label:'Fatura sem recebível canônico ou com valor diferente',
  query:`SELECT count(*)::int n FROM invoices i JOIN service_orders o ON o.id=i.order_id
  LEFT JOIN receivables r ON r.invoice_id=i.id
  WHERE o.owner_id=$1 AND (r.id IS NULL OR r.amount<>i.amount)`},
 {code:'INVOICE_MEASUREMENT_ORIGIN_MISMATCH',scope:'operations',severity:'critical',
  label:'Fatura com medição de outra OS ou não aprovada',
  query:`SELECT count(*)::int n FROM invoices i JOIN service_orders o ON o.id=i.order_id
  LEFT JOIN measurements m ON m.id=i.measurement_id
  WHERE o.owner_id=$1 AND (m.id IS NULL OR m.order_id<>i.order_id OR m.status NOT IN ('approved','billed'))`},
 {code:'RECEIVABLE_OVERSETTLED',scope:'treasury',severity:'critical',
  label:'Recebimento líquido maior que o valor do título ou negativo',
  query:`SELECT count(*)::int n FROM receivables r JOIN invoices i ON i.id=r.invoice_id
  JOIN service_orders o ON o.id=i.order_id
  LEFT JOIN LATERAL (SELECT COALESCE(sum(CASE WHEN s.kind='receipt' THEN s.amount
     WHEN s.kind='reversal' THEN -s.amount ELSE 0 END),0)::bigint net
    FROM receivable_settlements s WHERE s.receivable_id=r.id AND s.actor_id=o.owner_id) x ON TRUE
  WHERE o.owner_id=$1 AND (x.net<0 OR x.net>r.amount)`},
 {code:'PAYABLE_OVERPAID',scope:'treasury',severity:'critical',
  label:'Pagamento líquido de fornecedor ultrapassa a obrigação',
  query:`SELECT count(*)::int n FROM payables p
  LEFT JOIN LATERAL (SELECT COALESCE(sum(CASE WHEN s.kind='payment' THEN s.amount
   WHEN s.kind='reversal' THEN -s.amount ELSE 0 END),0)::bigint net
   FROM payable_payments s WHERE s.payable_id=p.id AND s.actor_id=p.actor_id) x ON TRUE
  WHERE p.actor_id=$1 AND (x.net<0 OR x.net>p.amount)`},
 {code:'POSTED_JOURNAL_UNBALANCED',scope:'accounting',severity:'critical',
  label:'Diário publicado com partidas desbalanceadas ou incompletas',
  query:`SELECT count(*)::int n FROM journal_entries j
  LEFT JOIN LATERAL (SELECT count(*)::int lines,COALESCE(sum(l.debit),0)::bigint debit,
   COALESCE(sum(l.credit),0)::bigint credit FROM journal_lines l WHERE l.entry_id=j.id) x ON TRUE
  WHERE j.actor_id=$1 AND j.status='posted' AND
  (x.lines<>j.expected_count OR x.debit<>x.credit OR x.debit<=0)`},
 {code:'INVOICE_LEDGER_AMOUNT_MISMATCH',scope:'accounting',severity:'critical',
  label:'Vínculo entre faturamento e razão com valor ou titular divergente',
  query:`SELECT count(*)::int n FROM accounting_invoice_links a
  JOIN invoices i ON i.id=a.invoice_id JOIN service_orders o ON o.id=i.order_id
  LEFT JOIN journal_entries j ON j.id=a.journal_id
  WHERE o.owner_id=$1 AND (a.actor_id<>o.owner_id OR a.amount<>i.amount
   OR j.id IS NULL OR j.actor_id<>o.owner_id OR j.status<>'posted')`},
 {code:'PAYABLE_LEDGER_AMOUNT_MISMATCH',scope:'accounting',severity:'critical',
  label:'Vínculo AP→razão com valor, titular ou lançamento divergente',
  query:`SELECT count(*)::int n FROM accounting_payable_links a JOIN payables p ON p.id=a.payable_id
  LEFT JOIN journal_entries j ON j.id=a.journal_id
  WHERE p.actor_id=$1 AND (a.actor_id<>p.actor_id OR a.amount<>p.amount
   OR j.id IS NULL OR j.actor_id<>p.actor_id OR j.status<>'posted')`},
 {code:'STOCK_NEGATIVE',scope:'inventory',severity:'critical',
  label:'SKU com saldo físico negativo',
  query:`SELECT count(*)::int n FROM inventory_items i WHERE i.owner_id=$1 AND
   COALESCE((SELECT sum(m.delta) FROM inventory_movements m
    WHERE m.item_id=i.id AND m.owner_id=i.owner_id),0)<0`},
 {code:'STOCK_RESERVATION_EXCEEDS_PHYSICAL',scope:'inventory',severity:'critical',
  label:'Reservas operacionais excedem estoque físico do SKU',
  query:`SELECT count(*)::int n FROM inventory_items i WHERE i.owner_id=$1 AND
   COALESCE((SELECT sum(r.quantity-r.consumed_quantity) FROM inventory_reservations r
    WHERE r.item_id=i.id AND r.owner_id=i.owner_id AND r.status='reserved'),0)>
   COALESCE((SELECT sum(m.delta) FROM inventory_movements m
    WHERE m.item_id=i.id AND m.owner_id=i.owner_id),0)`},
 {code:'PO_RECEIPT_STOCK_DIVERGENCE',scope:'procurement',severity:'critical',
  label:'Recebimento aceito sem movimentação física correspondente',
  query:`SELECT count(*)::int n FROM procurement_receipt_lines rl
   JOIN procurement_receipts r ON r.id=rl.receipt_id
   JOIN supplier_purchase_orders po ON po.id=r.order_id AND po.owner_id=r.owner_id
   WHERE r.owner_id=$1 AND COALESCE((SELECT sum(m.delta) FROM inventory_movements m
    WHERE m.procurement_receipt_line_id=rl.id AND m.owner_id=r.owner_id
    AND m.item_id=rl.item_id),0)<>rl.accepted_quantity`},
 {code:'PO_LINE_OVERRECEIVED',scope:'procurement',severity:'critical',
  label:'Recebimentos acumulados ultrapassam a quantidade da linha de compra',
  query:`SELECT count(*)::int n FROM supplier_purchase_order_lines l
   WHERE l.owner_id=$1 AND (SELECT COALESCE(sum(rl.accepted_quantity+rl.rejected_quantity),0)
    FROM procurement_receipt_lines rl JOIN procurement_receipts r ON r.id=rl.receipt_id
    WHERE rl.order_line_id=l.id AND r.owner_id=l.owner_id)>l.quantity`},
 {code:'CLOSED_OS_OPEN_QUALITY_HOLD',scope:'operations',severity:'critical',
  label:'OS concluída com bloqueio de qualidade ainda aberto',
  query:`SELECT count(*)::int n FROM svc_quality_holds h
   JOIN svc_needs n ON n.id=h.need_id AND n.tenant_id=h.tenant_id
   JOIN service_orders o ON o.id=n.order_id
   WHERE o.owner_id=$1 AND o.status='completed'
   AND NOT EXISTS(SELECT 1 FROM svc_quality_hold_decisions d WHERE d.hold_id=h.id)`},
 {code:'UNPOSTED_INVOICE_WITH_ACTIVE_RULE',scope:'accounting',severity:'warning',
  label:'Fatura sem diário apesar da política ativa de contabilização',
  query:`SELECT count(*)::int n FROM invoices i JOIN service_orders o ON o.id=i.order_id
   WHERE o.owner_id=$1 AND EXISTS(SELECT 1 FROM accounting_posting_rules p
    WHERE p.actor_id=o.owner_id AND p.source_type='invoice_billing' AND p.active=1)
   AND NOT EXISTS(SELECT 1 FROM accounting_invoice_links a
    WHERE a.invoice_id=i.id AND a.actor_id=o.owner_id)`},
 {code:'UNPOSTED_PAYABLE_WITH_ACTIVE_RULE',scope:'accounting',severity:'warning',
  label:'Obrigação AP sem reconhecimento contábil apesar da política ativa',
  query:`SELECT count(*)::int n FROM payables p WHERE p.actor_id=$1
   AND EXISTS(SELECT 1 FROM accounting_posting_rules r
    WHERE r.actor_id=p.actor_id AND r.source_type='payable_accrual' AND r.active=1)
   AND NOT EXISTS(SELECT 1 FROM accounting_payable_links a
    WHERE a.payable_id=p.id AND a.actor_id=p.actor_id)`},
];

export async function enterpriseTransactionIntegrity(q:Query,actorId:string){
 if(!actorId||actorId.length>200)throw new ApiError(401,'AUTHENTICATION_REQUIRED','Acesso não autorizado.');
 const findings:Array<{code:string;domain:Scope;severity:Severity;title:string;affected:number}>=[];
 for(const rule of integrityRules){
  const result=await q(rule.query,[actorId]);
  const value=result.rows[0]?.n;
  const affected=Number(value);
  if(!Number.isSafeInteger(affected)||affected<0)
   throw new ApiError(503,'INTEGRITY_AUDIT_UNAVAILABLE','Falha na verificação de consistência.');
  findings.push({code:rule.code,domain:rule.scope,severity:rule.severity,title:rule.label,affected});
 }
 const critical=findings.filter(x=>x.severity==='critical'&&x.affected>0);
 const warnings=findings.filter(x=>x.severity==='warning'&&x.affected>0);
 return {status:critical.length?'CRITICAL_GAPS':warnings.length?'WARNINGS_OPEN':'NO_DETECTED_MISMATCHES',
  source:'postgres_snapshot_owner_scoped_operational_financial_integrity',
  ownerScope:'authenticated_canonical_ledger_owner',readOnly:true,
  findings,summary:{checks:findings.length,criticalRules:critical.length,warningRules:warnings.length,
   criticalRecords:critical.reduce((a,x)=>a+x.affected,0),
   warningRecords:warnings.reduce((a,x)=>a+x.affected,0)},
  caution:'Zero divergências nas regras verificadas NÃO certifica integração fiscal/SEFAZ, banco externo, alocação física por lote, operações de terceiros ou aceite humano. Consulta de auditoria, sem correção automática.'};
}
