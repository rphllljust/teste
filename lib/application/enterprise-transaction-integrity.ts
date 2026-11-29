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


 // Additional cross-domain invariants. These detect partial links that can
 // coexist with a healthy-looking worklist row; always scope by ledger owner.
 {code:'INVOICE_MULTIPLE_RECEIVABLES',scope:'finance',severity:'critical',
  label:'Uma fatura vinculada a mais de um título a receber',
  query:"SELECT count(*)::int n FROM (SELECT i.id FROM invoices i "+
  "JOIN service_orders o ON o.id=i.order_id JOIN receivables r ON r.invoice_id=i.id "+
  "WHERE o.owner_id=$1 GROUP BY i.id HAVING count(*)>1) duplicates"},
 {code:'PO_RECEIPT_LINE_ORIGIN_MISMATCH',scope:'procurement',severity:'critical',
  label:'Linha recebida pertence a outro pedido, SKU ou titular',
  query:"SELECT count(*)::int n FROM procurement_receipt_lines rl "+
  "JOIN procurement_receipts r ON r.id=rl.receipt_id "+
  "LEFT JOIN supplier_purchase_order_lines l ON l.id=rl.order_line_id "+
  "WHERE r.owner_id=$1 AND (l.id IS NULL OR l.owner_id<>r.owner_id "+
  "OR l.order_id<>r.order_id OR l.item_id<>rl.item_id)"},
 {code:'STOCK_RECEIPT_MOVEMENT_ORIGIN_MISMATCH',scope:'inventory',severity:'critical',
  label:'Movimentação física afirma origem de recebimento de outro pedido, SKU ou titular',
  query:"SELECT count(*)::int n FROM inventory_movements m "+
  "LEFT JOIN procurement_receipt_lines rl ON rl.id=m.procurement_receipt_line_id "+
  "LEFT JOIN procurement_receipts r ON r.id=rl.receipt_id "+
  "WHERE m.owner_id=$1 AND m.procurement_receipt_line_id IS NOT NULL "+
  "AND (rl.id IS NULL OR r.id IS NULL OR r.owner_id<>m.owner_id "+
  "OR rl.item_id IS DISTINCT FROM m.item_id OR r.order_id IS DISTINCT FROM m.procurement_order_id)"},
 {code:'SUPPLIER_DOCUMENT_ORDER_OWNER_MISMATCH',scope:'procurement',severity:'critical',
  label:'Documento de fornecedor vinculado a pedido de outro titular ou fornecedor',
  query:"SELECT count(*)::int n FROM procurement_supplier_invoices si "+
  "LEFT JOIN supplier_purchase_orders po ON po.id=si.order_id "+
  "WHERE si.owner_id=$1 AND (po.id IS NULL OR po.owner_id<>si.owner_id "+
  "OR po.supplier_id<>si.supplier_id)"},

 {code:'CRM_WON_WITHOUT_EXECUTABLE_COMMITMENT',scope:'commercial',severity:'critical',
  label:'Oportunidade declarada ganha sem contrato ou execução efetivamente comprovados',
  query:"SELECT count(*)::int n FROM crm_opportunities o WHERE o.owner_id=$1 "+
  "AND o.stage='won' AND crm_verified_document_stage(o.owner_id,o.id) IS DISTINCT FROM 'won'"},
 {code:'PROJECT_COST_CROSS_OWNER_LINK',scope:'finance',severity:'critical',
  label:'Custo de projeto atribuído a OS ou obrigação de outro titular',
  query:"SELECT count(*)::int n FROM enterprise_project_cost_allocations a "+
  "LEFT JOIN service_orders o ON o.id=a.service_order_id "+
  "LEFT JOIN payables p ON p.id=a.payable_id "+
  "WHERE a.actor_id=$1 AND (o.id IS NULL OR o.owner_id<>a.actor_id "+
  "OR p.id IS NULL OR p.actor_id<>a.actor_id)"},

 // Superlote 9: active owner/line-level proofs that a mere linked ID misses.
 {code:'AR_SETTLEMENT_CROSS_OWNER',scope:'treasury',severity:'critical',
  label:'Baixa de recebível realizada por ator de outra empresa',
  query:"SELECT count(*)::int n FROM receivable_settlements s "+
   "JOIN receivables r ON r.id=s.receivable_id JOIN invoices i ON i.id=r.invoice_id "+
   "JOIN service_orders o ON o.id=i.order_id WHERE o.owner_id=$1 AND s.actor_id IS DISTINCT FROM o.owner_id"},
 {code:'AP_PAYMENT_CROSS_OWNER',scope:'treasury',severity:'critical',
  label:'Pagamento de obrigação realizado por ator de outro titular',
  query:"SELECT count(*)::int n FROM payable_payments s JOIN payables p ON p.id=s.payable_id "+
   "WHERE p.actor_id=$1 AND s.actor_id IS DISTINCT FROM p.actor_id"},
 {code:'AR_REVERSAL_ORIGIN_MISMATCH',scope:'finance',severity:'critical',
  label:'Estorno de recebimento aponta evento de outro titular, título ou valor',
  query:"SELECT count(*)::int n FROM receivable_settlements s JOIN receivables r ON r.id=s.receivable_id "+
   "JOIN invoices i ON i.id=r.invoice_id JOIN service_orders o ON o.id=i.order_id "+
   "LEFT JOIN receivable_settlements source ON source.id=s.reverses_id "+
   "WHERE o.owner_id=$1 AND s.kind='reversal' AND (source.id IS NULL OR source.kind<>'receipt' "+
   "OR source.actor_id IS DISTINCT FROM o.owner_id OR source.receivable_id IS DISTINCT FROM s.receivable_id "+
   "OR source.amount IS DISTINCT FROM s.amount)"},
 {code:'AP_REVERSAL_ORIGIN_MISMATCH',scope:'finance',severity:'critical',
  label:'Estorno de pagamento aponta outra obrigação, ator ou montante',
  query:"SELECT count(*)::int n FROM payable_payments s JOIN payables p ON p.id=s.payable_id "+
   "LEFT JOIN payable_payments source ON source.id=s.reverses_id WHERE p.actor_id=$1 "+
   "AND s.kind='reversal' AND (source.id IS NULL OR source.kind<>'payment' "+
   "OR source.actor_id IS DISTINCT FROM p.actor_id OR source.payable_id IS DISTINCT FROM p.id "+
   "OR source.amount IS DISTINCT FROM s.amount)"},
 {code:'PROJECT_COST_EXCEEDS_PAYABLE',scope:'finance',severity:'critical',
  label:'Custo líquido atribuído a projeto é negativo ou supera obrigação de origem',
  query:"SELECT count(*)::int n FROM payables p LEFT JOIN LATERAL ("+
   "SELECT COALESCE(SUM(CASE WHEN a.kind='allocate' THEN a.amount ELSE -a.amount END),0)::bigint net "+
   "FROM enterprise_project_cost_allocations a WHERE a.payable_id=p.id AND a.actor_id=p.actor_id) costs ON TRUE "+
   "WHERE p.actor_id=$1 AND (costs.net<0 OR costs.net>p.amount)"},
 {code:'SUPPLIER_INVOICE_LINE_WRONG_ORDER',scope:'procurement',severity:'critical',
  label:'Linha do documento de fornecedor pertence a pedido ou titular diferente',
  query:"SELECT count(*)::int n FROM procurement_supplier_invoice_lines il "+
   "JOIN procurement_supplier_invoices si ON si.id=il.supplier_invoice_id "+
   "LEFT JOIN supplier_purchase_order_lines pl ON pl.id=il.order_line_id "+
   "WHERE si.owner_id=$1 AND (pl.id IS NULL OR pl.order_id IS DISTINCT FROM si.order_id "+
   "OR pl.owner_id IS DISTINCT FROM si.owner_id)"},
 {code:'SUPPLIER_INVOICE_RECEIPT_WRONG_ORDER',scope:'procurement',severity:'critical',
  label:'Documento de fornecedor utiliza recebimento de outro pedido ou valor',
  query:"SELECT count(*)::int n FROM procurement_supplier_invoice_receipts link "+
   "JOIN procurement_supplier_invoices si ON si.id=link.supplier_invoice_id "+
   "LEFT JOIN procurement_receipt_lines rl ON rl.id=link.receipt_line_id "+
   "LEFT JOIN procurement_receipts pr ON pr.id=rl.receipt_id "+
   "WHERE si.owner_id=$1 AND (rl.id IS NULL OR pr.id IS NULL "+
   "OR pr.owner_id IS DISTINCT FROM si.owner_id OR pr.order_id IS DISTINCT FROM si.order_id "+
   "OR link.accepted_quantity IS DISTINCT FROM rl.accepted_quantity)"},
 {code:'FISCAL_DOCUMENT_CROSS_OWNER_ORIGIN',scope:'finance',severity:'critical',
  label:'Documento fiscal manual aponta origem financeira ou operacional de outro titular',
  query:"SELECT count(*)::int n FROM fiscal_documents f WHERE f.actor_id=$1 AND ("+
   "(f.customer_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM clients c WHERE c.id=f.customer_id AND c.owner_id=f.actor_id)) OR "+
   "(f.contract_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM contracts c WHERE c.id=f.contract_id AND c.owner_id=f.actor_id)) OR "+
   "(f.order_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM service_orders o WHERE o.id=f.order_id AND o.owner_id=f.actor_id)) OR "+
   "(f.payable_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM payables p WHERE p.id=f.payable_id AND p.actor_id=f.actor_id)) OR "+
   "(f.billing_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM invoices i JOIN service_orders o ON o.id=i.order_id WHERE i.id=f.billing_id AND o.owner_id=f.actor_id)) OR "+
   "(f.receivable_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM receivables r JOIN invoices i ON i.id=r.invoice_id JOIN service_orders o ON o.id=i.order_id WHERE r.id=f.receivable_id AND o.owner_id=f.actor_id)))"},

 {code:'CRM_DOCUMENT_STAGE_DIVERGENCE',scope:'commercial',severity:'critical',
  label:'Estágio comercial incompatível com contrato, PO ou proposta confirmada',
  query:"SELECT count(*)::int n FROM crm_opportunities o WHERE o.owner_id=$1 AND "+
  "((crm_verified_document_stage(o.owner_id,o.id)='won' AND o.stage<>'won') OR "+
  "(crm_verified_document_stage(o.owner_id,o.id)='negotiation' AND o.stage IN ('discovery','proposal','lost')))"},
 {code:'CRM_LOST_WITH_COMMITMENT',scope:'commercial',severity:'critical',
  label:'Oportunidade perdida com compromisso comercial posterior',
  query:"SELECT count(*)::int n FROM crm_opportunities o WHERE o.owner_id=$1 AND o.stage='lost' "+
  "AND crm_verified_document_stage(o.owner_id,o.id) IS NOT NULL"},
 {code:'CONTRACT_ACTIVE_PROPOSAL_NOT_ACCEPTED',scope:'commercial',severity:'critical',
  label:'Contrato ativo cuja proposta vinculada não foi aceita',
  query:"SELECT count(*)::int n FROM contracts c LEFT JOIN proposals p ON p.id=c.proposal_id "+
  "AND p.owner_id=c.owner_id WHERE c.owner_id=$1 AND c.status='active' "+
  "AND (p.id IS NULL OR p.status<>'accepted')"},
 {code:'SERVICE_ORDER_ON_CANCELLED_CONTRACT',scope:'operations',severity:'critical',
  label:'OS em execução ou concluída vinculada a contrato cancelado',
  query:"SELECT count(*)::int n FROM service_orders o JOIN contracts c ON c.id=o.contract_id "+
  "WHERE o.owner_id=$1 AND o.status IN ('authorized','executing','completed') "+
  "AND (c.owner_id<>o.owner_id OR c.status='cancelled')"},
 {code:'BILLED_MEASUREMENT_WITHOUT_INVOICE',scope:'finance',severity:'critical',
  label:'Medição marcada faturada sem documento de faturamento',
  query:"SELECT count(*)::int n FROM measurements m JOIN service_orders o ON o.id=m.order_id "+
  "WHERE o.owner_id=$1 AND m.status='billed' AND NOT EXISTS(SELECT 1 FROM invoices i WHERE i.measurement_id=m.id AND i.order_id=m.order_id)"},
 {code:'SERVICE_MEASUREMENT_APPROVAL_MISSING',scope:'operations',severity:'critical',
  label:'Medição de serviço empresarial aprovada sem aceite segregado',
  query:"SELECT count(*)::int n FROM svc_measurement_links link "+
  "JOIN measurements m ON m.id=link.measurement_id JOIN service_orders o ON o.id=m.order_id "+
  "WHERE o.owner_id=$1 AND m.status IN ('approved','billed') "+
  "AND NOT EXISTS(SELECT 1 FROM svc_measurement_approvals a WHERE a.measurement_id=m.id AND a.tenant_id=link.tenant_id AND a.need_id=link.need_id)"},
 {code:'SERVICE_MEASUREMENT_SELF_APPROVAL',scope:'operations',severity:'critical',
  label:'Preparação e aprovação de medição realizadas pela mesma identidade',
  query:"SELECT count(*)::int n FROM svc_measurement_links link "+
  "JOIN svc_measurement_approvals a ON a.measurement_id=link.measurement_id "+
  "JOIN measurements m ON m.id=link.measurement_id JOIN service_orders o ON o.id=m.order_id "+
  "WHERE o.owner_id=$1 AND a.approved_by_actor_id=link.created_by_actor_id"},
 {code:'SERVICE_ASSIGNMENT_INACTIVE_MEMBER',scope:'operations',severity:'warning',
  label:'Atribuição de OS a usuário sem vínculo empresarial ativo',
  query:"SELECT count(*)::int n FROM svc_assignments a "+
  "JOIN svc_needs n ON n.id=a.need_id AND n.tenant_id=a.tenant_id "+
  "JOIN service_orders o ON o.id=n.order_id "+
  "LEFT JOIN enterprise_tenant_memberships m ON m.tenant_id=a.tenant_id AND m.actor_id=a.employee_actor_id "+
  "WHERE o.owner_id=$1 AND (m.actor_id IS NULL OR m.status<>'active')"},
 {code:'SERVICE_RESPONSE_SLA_OVERDUE',scope:'operations',severity:'warning',
  label:'Solicitação recebida ultrapassou prazo de resposta configurado',
  query:"SELECT count(*)::int n FROM svc_needs n JOIN enterprise_tenant_memberships em "+
  "ON em.tenant_id=n.tenant_id AND em.actor_id=$1 AND em.status='active' AND em.role='owner' "+
  "LEFT JOIN LATERAL (SELECT response_hours FROM svc_dispatch_sla_policies p "+
  "WHERE p.tenant_id=n.tenant_id AND p.priority=n.priority ORDER BY p.revision DESC LIMIT 1) sla ON TRUE "+
  "WHERE n.status='received' AND sla.response_hours IS NOT NULL "+
  "AND n.created_at+make_interval(hours=>sla.response_hours)<now()"},
 {code:'INVOICE_LINKED_TO_REVERSED_JOURNAL',scope:'accounting',severity:'critical',
  label:'Fatura apontada para diário contábil estornado',
  query:"SELECT count(*)::int n FROM accounting_invoice_links l "+
  "JOIN invoices i ON i.id=l.invoice_id JOIN service_orders o ON o.id=i.order_id "+
  "JOIN journal_entries j ON j.id=l.journal_id AND j.actor_id=l.actor_id "+
  "WHERE o.owner_id=$1 AND (j.reversal_of IS NOT NULL OR "+
  "EXISTS(SELECT 1 FROM journal_entries rev WHERE rev.reversal_of=j.id))"},
 {code:'SETTLEMENT_LINKED_TO_REVERSED_JOURNAL',scope:'accounting',severity:'critical',
  label:'Recebimento vinculado a diário estornado ou não publicado',
  query:"SELECT count(*)::int n FROM accounting_settlement_links l "+
  "JOIN receivable_settlements s ON s.id=l.settlement_id "+
  "JOIN receivables r ON r.id=s.receivable_id JOIN invoices i ON i.id=r.invoice_id "+
  "JOIN service_orders o ON o.id=i.order_id "+
  "LEFT JOIN journal_entries j ON j.id=l.journal_id AND j.actor_id=l.actor_id "+
  "WHERE o.owner_id=$1 AND (j.id IS NULL OR j.status<>'posted' "+
  "OR (s.kind='receipt' AND (j.reversal_of IS NOT NULL OR "+
  "EXISTS(SELECT 1 FROM journal_entries undo WHERE undo.reversal_of=j.id))))"},
 {code:'RECEIPT_WITHOUT_ACTIVE_BANK_MATCH',scope:'treasury',severity:'warning',
  label:'Recebimento registrado sem conciliação bancária ativa',
  query:"SELECT count(*)::int n FROM receivable_settlements s "+
  "JOIN receivables r ON r.id=s.receivable_id JOIN invoices i ON i.id=r.invoice_id "+
  "JOIN service_orders o ON o.id=i.order_id "+
  "WHERE o.owner_id=$1 AND s.kind='receipt' "+
  "AND NOT EXISTS(SELECT 1 FROM receivable_settlements undo WHERE undo.reverses_id=s.id) "+
  "AND NOT EXISTS(SELECT 1 FROM bank_reconciliation_events b WHERE b.actor_id=o.owner_id AND b.kind='match' "+
  "AND b.receipt_id=s.id AND EXISTS(SELECT 1 FROM bank_statement_lines line "+
  "JOIN bank_statements bs ON bs.id=line.statement_id AND bs.actor_id=o.owner_id "+
  "WHERE line.id=b.line_id AND line.amount=s.amount) "+
  "AND NOT EXISTS(SELECT 1 FROM bank_reconciliation_events unmatch "+
  "WHERE unmatch.reverses_id=b.id AND unmatch.actor_id=o.owner_id))"},
 {code:'BANK_MATCH_ON_REVERSED_RECEIPT',scope:'treasury',severity:'critical',
  label:'Conciliação ativa de recebimento posteriormente estornado',
  query:"SELECT count(*)::int n FROM bank_reconciliation_events b "+
  "JOIN receivable_settlements s ON s.id=b.receipt_id "+
  "WHERE b.actor_id=$1 AND b.kind='match' "+
  "AND EXISTS(SELECT 1 FROM receivable_settlements undo WHERE undo.reverses_id=s.id) "+
  "AND NOT EXISTS(SELECT 1 FROM bank_reconciliation_events unmatch WHERE unmatch.reverses_id=b.id)"},
 {code:'CRM_LEAD_SLA_OVERDUE',scope:'commercial',severity:'warning',
  label:'Lead com prazo explícito de atendimento vencido',
  query:"SELECT count(*)::int n FROM crm_lead_profiles p "+
  "JOIN crm_leads l ON l.id=p.lead_id AND l.owner_id=p.owner_id "+
  "WHERE p.owner_id=$1 AND l.status NOT IN ('converted','disqualified') "+
  "AND p.sla_due_at IS NOT NULL AND p.sla_due_at<now()"},


 {code:'BANK_MATCH_ON_REVERSED_PAYMENT',scope:'treasury',severity:'critical',
  label:'Conciliação ativa associada a pagamento estornado',
  query:"SELECT count(*)::int n FROM bank_reconciliation_events b "+
  "JOIN payable_payments p ON p.id=b.payment_id "+
  "WHERE b.actor_id=$1 AND p.actor_id=$1 AND b.kind='match' "+
  "AND EXISTS(SELECT 1 FROM payable_payments reversal WHERE reversal.reverses_id=p.id) "+
  "AND NOT EXISTS(SELECT 1 FROM bank_reconciliation_events undo WHERE undo.reverses_id=b.id)"},
 {code:'BANK_MATCH_RECEIPT_VALUE_MISMATCH',scope:'treasury',severity:'critical',
  label:'Conciliação de recebimento sem correspondência exata de valor e titular',
  query:"SELECT count(*)::int n FROM bank_reconciliation_events b "+
  "JOIN receivable_settlements s ON s.id=b.receipt_id "+
  "LEFT JOIN bank_statement_lines line ON line.id=b.line_id "+
  "LEFT JOIN bank_statements statement ON statement.id=line.statement_id "+
  "WHERE b.actor_id=$1 AND b.kind='match' "+
  "AND NOT EXISTS(SELECT 1 FROM bank_reconciliation_events undo WHERE undo.reverses_id=b.id) "+
  "AND (s.actor_id<>$1 OR s.kind<>'receipt' OR line.id IS NULL OR "+
  "statement.actor_id<>$1 OR line.amount<>s.amount)"},
 {code:'BANK_MATCH_PAYMENT_VALUE_MISMATCH',scope:'treasury',severity:'critical',
  label:'Conciliação de pagamento sem correspondência exata de sinal, valor e titular',
  query:"SELECT count(*)::int n FROM bank_reconciliation_events b "+
  "JOIN payable_payments p ON p.id=b.payment_id "+
  "LEFT JOIN bank_statement_lines line ON line.id=b.line_id "+
  "LEFT JOIN bank_statements statement ON statement.id=line.statement_id "+
  "WHERE b.actor_id=$1 AND b.kind='match' "+
  "AND NOT EXISTS(SELECT 1 FROM bank_reconciliation_events undo WHERE undo.reverses_id=b.id) "+
  "AND (p.actor_id<>$1 OR p.kind<>'payment' OR line.id IS NULL OR "+
  "statement.actor_id<>$1 OR line.amount<>-p.amount)"},
 {code:'BANK_LINE_MULTIPLE_ACTIVE_MATCHES',scope:'treasury',severity:'critical',
  label:'Linha de extrato utilizada em mais de uma conciliação ativa',
  query:"SELECT count(*)::int n FROM (SELECT b.line_id FROM bank_reconciliation_events b "+
  "JOIN bank_statement_lines line ON line.id=b.line_id "+
  "JOIN bank_statements s ON s.id=line.statement_id "+
  "WHERE s.actor_id=$1 AND b.actor_id=$1 AND b.kind='match' "+
  "AND NOT EXISTS(SELECT 1 FROM bank_reconciliation_events undo WHERE undo.reverses_id=b.id) "+
  "GROUP BY b.line_id HAVING count(*)>1) invalid"},
 {code:'PAYMENT_WITHOUT_ACTIVE_BANK_MATCH',scope:'treasury',severity:'warning',
  label:'Pagamento de fornecedor ativo sem conciliação interna válida',
  query:"SELECT count(*)::int n FROM payable_payments p WHERE p.actor_id=$1 AND p.kind='payment' "+
  "AND NOT EXISTS(SELECT 1 FROM payable_payments reversal WHERE reversal.reverses_id=p.id) "+
  "AND NOT EXISTS(SELECT 1 FROM bank_reconciliation_events b "+
  "JOIN bank_statement_lines line ON line.id=b.line_id AND line.amount=-p.amount "+
  "JOIN bank_statements s ON s.id=line.statement_id AND s.actor_id=$1 "+
  "WHERE b.payment_id=p.id AND b.actor_id=$1 AND b.kind='match' "+
  "AND NOT EXISTS(SELECT 1 FROM bank_reconciliation_events undo WHERE undo.reverses_id=b.id))"},
 {code:'SUPPLIER_INVOICE_PAYABLE_MISMATCH',scope:'procurement',severity:'critical',
  label:'Documento de fornecedor divergente de obrigação ou titular do financeiro',
  query:"SELECT count(*)::int n FROM procurement_supplier_invoices i "+
  "LEFT JOIN payables p ON p.id=i.payable_id "+
  "WHERE i.owner_id=$1 AND (p.id IS NULL OR p.actor_id<>i.owner_id OR p.amount<>i.amount)"},
 {code:'SUPPLIER_INVOICE_RECEIPT_MISMATCH',scope:'procurement',severity:'critical',
  label:'Documento de fornecedor vincula recebimento físico de quantidade ou pedido inconsistente',
  query:"SELECT count(*)::int n FROM procurement_supplier_invoice_receipts ir "+
  "JOIN procurement_supplier_invoices i ON i.id=ir.supplier_invoice_id "+
  "LEFT JOIN procurement_receipt_lines rl ON rl.id=ir.receipt_line_id "+
  "LEFT JOIN procurement_receipts r ON r.id=rl.receipt_id "+
  "WHERE i.owner_id=$1 AND (rl.id IS NULL OR rl.accepted_quantity<>ir.accepted_quantity "+
  "OR r.order_id<>i.order_id OR r.owner_id<>i.owner_id)"},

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
