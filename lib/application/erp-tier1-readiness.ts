import {ApiError} from '../api/http';
import {enterpriseTransactionIntegrity} from './enterprise-transaction-integrity';

type Query=(sql:string,params?:unknown[])=>Promise<{rows:Array<Record<string,unknown>>}>;
type Domain='commercial'|'operations'|'procurement'|'inventory'|'finance'|'treasury'|'accounting'|'fiscal';
type Probe={id:string;domain:Domain;label:string;sql:string;limitation:string};
export const erpProcessProbes:readonly Probe[]=[
 {id:'crm_leads',domain:'commercial',label:'Leads registrados',sql:'SELECT count(*)::int n FROM crm_leads WHERE owner_id=$1',limitation:'Quantidade não certifica qualificação'},
 {id:'crm_opportunities',domain:'commercial',label:'Oportunidades',sql:'SELECT count(*)::int n FROM crm_opportunities WHERE owner_id=$1',limitation:'Não garante integridade de estágio'},
 {id:'accepted_proposals',domain:'commercial',label:'Propostas aceitas',sql:"SELECT count(*)::int n FROM proposals WHERE owner_id=$1 AND status='accepted'",limitation:'Aceite não certifica PO ou contrato'},
 {id:'customer_purchase_orders',domain:'commercial',label:'Pedidos de cliente registrados',sql:"SELECT count(*)::int n FROM purchase_orders WHERE owner_id=$1 AND status='registered'",limitation:'PO não representa execução'},
 {id:'active_contracts',domain:'commercial',label:'Contratos ativos',sql:"SELECT count(*)::int n FROM contracts WHERE owner_id=$1 AND status='active'",limitation:'Contrato não comprova prestação'},
 {id:'service_orders',domain:'operations',label:'Ordens de serviço',sql:'SELECT count(*)::int n FROM service_orders WHERE owner_id=$1',limitation:'OS não comprova execução'},
 {id:'execution_reports',domain:'operations',label:'Apontamentos válidos de execução',sql:"SELECT count(*)::int n FROM execution_entries e JOIN service_orders o ON o.id=e.order_id WHERE o.owner_id=$1 AND e.kind='report' AND NOT EXISTS(SELECT 1 FROM execution_entries undo WHERE undo.reverses_id=e.id)",limitation:'Apontamento não equivale a aceite'},
 {id:'approved_measurements',domain:'operations',label:'Medições aprovadas ou faturadas',sql:"SELECT count(*)::int n FROM measurements m JOIN service_orders o ON o.id=m.order_id WHERE o.owner_id=$1 AND m.status IN ('approved','billed')",limitation:'Medição não equivale a recebimento'},
 {id:'invoices',domain:'finance',label:'Faturas geradas',sql:'SELECT count(*)::int n FROM invoices i JOIN service_orders o ON o.id=i.order_id WHERE o.owner_id=$1',limitation:'Fatura não equivale a recebimento'},
 {id:'receivables',domain:'finance',label:'Títulos a receber',sql:'SELECT count(*)::int n FROM receivables r JOIN invoices i ON i.id=r.invoice_id JOIN service_orders o ON o.id=i.order_id WHERE o.owner_id=$1',limitation:'Título não equivale a liquidação'},
 {id:'receipts',domain:'treasury',label:'Recebimentos líquidos ativos (eventos)',sql:"SELECT count(*)::int n FROM receivable_settlements s JOIN receivables r ON r.id=s.receivable_id JOIN invoices i ON i.id=r.invoice_id JOIN service_orders o ON o.id=i.order_id WHERE o.owner_id=$1 AND s.actor_id=$1 AND s.kind='receipt' AND NOT EXISTS(SELECT 1 FROM receivable_settlements rev WHERE rev.reverses_id=s.id)",limitation:'Registro interno não comprova transferência externa'},
 {id:'bank_matches',domain:'treasury',label:'Conciliações bancárias internas ativas',sql:"SELECT count(*)::int n FROM bank_reconciliation_events b "+
 "JOIN receivable_settlements s ON s.id=b.receipt_id AND s.actor_id=b.actor_id AND s.kind='receipt' "+
 "JOIN receivables r ON r.id=s.receivable_id JOIN invoices i ON i.id=r.invoice_id "+
 "JOIN service_orders o ON o.id=i.order_id AND o.owner_id=b.actor_id "+
 "JOIN bank_statement_lines line ON line.id=b.line_id AND line.amount=s.amount "+
 "JOIN bank_statements bs ON bs.id=line.statement_id AND bs.actor_id=b.actor_id "+
 "WHERE o.owner_id=$1 AND b.actor_id=$1 AND b.kind='match' "+
 "AND NOT EXISTS(SELECT 1 FROM receivable_settlements reversal WHERE reversal.actor_id=s.actor_id AND reversal.reverses_id=s.id) "+
 "AND NOT EXISTS(SELECT 1 FROM bank_reconciliation_events undo WHERE undo.actor_id=b.actor_id AND undo.reverses_id=b.id)",
  limitation:'Conciliação interna assinada no extrato, não certifica conexão bancária real'},
 {id:'posted_journals',domain:'accounting',label:'Diários publicados e não estornados',sql:"SELECT count(*)::int n FROM journal_entries j WHERE j.actor_id=$1 AND j.status='posted' AND j.reversal_of IS NULL AND NOT EXISTS(SELECT 1 FROM journal_entries undo WHERE undo.reversal_of=j.id)",limitation:'Quantidade não certifica completude do razão'},
 {id:'period_closes',domain:'accounting',label:'Períodos encerrados',sql:"SELECT count(*)::int n FROM finance_period_closes WHERE actor_id=$1 AND status='closed'",limitation:'Fechamento de período requer demonstrações e assinatura separadas'},
 {id:'supplier_purchase_orders',domain:'procurement',label:'Pedidos a fornecedores aprovados/recebidos',sql:"SELECT count(*)::int n FROM supplier_purchase_orders WHERE owner_id=$1 AND status IN ('approved','received')",limitation:'Pedido não equivale a nota/recebimento'},
 {id:'procurement_receipts',domain:'procurement',label:'Recebimentos de suprimentos',sql:"SELECT count(*)::int n FROM procurement_receipts WHERE owner_id=$1",limitation:'Recebimento físico não equivale a reconhecimento AP'},
 {id:'payables',domain:'finance',label:'Obrigações de contas a pagar',sql:'SELECT count(*)::int n FROM payables WHERE actor_id=$1',limitation:'Obrigação não certifica pagamento'},
 {id:'supplier_payments',domain:'treasury',label:'Pagamentos a fornecedores ativos',sql:"SELECT count(*)::int n FROM payable_payments p WHERE p.actor_id=$1 AND p.kind='payment' AND NOT EXISTS(SELECT 1 FROM payable_payments undo WHERE undo.reverses_id=p.id)",limitation:'Registro interno não certifica liquidação bancária externa'},
 {id:'inventory_items',domain:'inventory',label:'Itens cadastrados em estoque',sql:'SELECT count(*)::int n FROM inventory_items WHERE owner_id=$1',limitation:'Cadastro não certifica saldo físico'},
 {id:'manual_fiscal_documents',domain:'fiscal',label:'Documentos fiscais manuais registrados',sql:"SELECT count(*)::int n FROM fiscal_documents WHERE actor_id=$1 AND status='registered'",limitation:'Registro manual exige integridade documental e auditoria; emissão externa foi excluída do escopo'},

 {id:'accepted_field_reports',domain:'operations',label:'Relatórios de campo aceitos por revisor',
  sql:"SELECT count(*)::int n FROM svc_work_report_reviews r JOIN svc_needs n ON n.id=r.need_id AND n.tenant_id=r.tenant_id "+
  "JOIN service_orders o ON o.id=n.order_id WHERE o.owner_id=$1 AND r.decision='accepted'",
  limitation:'Aceite de campo não substitui medição nem fatura'},
 {id:'matched_supplier_invoices',domain:'procurement',label:'Documentos de fornecedor vinculados a pedidos e AP',
  sql:"SELECT count(*)::int n FROM procurement_supplier_invoices si "+
  "JOIN supplier_purchase_orders po ON po.id=si.order_id AND po.owner_id=si.owner_id AND po.supplier_id=si.supplier_id "+
  "JOIN payables p ON p.id=si.payable_id AND p.actor_id=si.owner_id AND p.amount=si.amount "+
  "WHERE si.owner_id=$1",
  limitation:'Matching documental com AP não comprova estoque nem pagamento; documento fiscal é manual'},
 {id:'imported_bank_statement_lines',domain:'treasury',label:'Linhas de extrato bancário persistidas',
  sql:"SELECT count(*)::int n FROM bank_statement_lines line JOIN bank_statements s ON s.id=line.statement_id "+
  "WHERE s.actor_id=$1",
  limitation:'Extrato importado internamente não certifica conexão em tempo real'},
 {id:'immutable_period_evidence',domain:'accounting',label:'Snapshots imutáveis de pré-fechamento',
  sql:"SELECT count(*)::int n FROM erp_period_close_evidence WHERE owner_id=$1",
  limitation:'Registro de observação não equivale a fechamento nem aceite de auditor externo'},

];

/** Controls without an independently verified external acceptance artifact remain UNVERIFIED.
 * They are deliberately not inferred from the existence of API routes, credentials or DB rows. */
export const externalAcceptanceGates=[
 {id:'SEFAZ_EXTERNAL',domain:'fiscal',label:'Fora do escopo: documento fiscal exclusivamente manual, sem transmissão externa',status:'OUT_OF_SCOPE'},
 {id:'BANK_EXTERNAL',domain:'treasury',label:'Conectividade bancária de produção e liquidação confirmada',status:'NOT_VERIFIED'},
 {id:'NEXTCRM_BIDIRECTIONAL',domain:'commercial',label:'Sincronização bidirecional NextCRM e resolução de conflitos',status:'NOT_VERIFIED'},
 {id:'USER_SEGREGATION',domain:'security',label:'Homologação de aprovação e execução com identidades distintas',status:'NOT_VERIFIED'},
 {id:'LOAD_RECOVERY',domain:'platform',label:'Teste de carga, recuperação de desastre e continuidade',status:'NOT_VERIFIED'},
 {id:'FINANCIAL_SIGNOFF',domain:'accounting',label:'Reconciliação, fechamento e aprovação contábil independente',status:'NOT_VERIFIED'},
 {id:'BUSINESS_UAT',domain:'enterprise',label:'Aceite funcional documentado por responsáveis da operação',status:'NOT_VERIFIED'},
] as const;

export async function getErpTier1Readiness(q:Query,actorId:string){
 const audit=await enterpriseTransactionIntegrity(q,actorId);
 const probes:Array<{id:string;domain:Domain;label:string;count:number;observed:boolean;limitation:string;source:string}>=[];
 for(const p of erpProcessProbes){
  const result=await q(p.sql,[actorId]),count=Number(result.rows[0]?.n);
  if(!Number.isSafeInteger(count)||count<0)throw new ApiError(503,'EVIDENCE_QUERY_UNAVAILABLE','Falha ao conferir evidência canônica.');
  probes.push({id:p.id,domain:p.domain,label:p.label,count,observed:count>0,limitation:p.limitation,source:'canonical_postgresql'});
 }
 const history=await q('SELECT id::text,rule_code AS "ruleCode",action,assigned_actor_id AS "assignedActorId",due_date::text AS "dueDate",reason,evidence_reference AS "evidenceReference",actor_id AS "actorId",created_at AS "createdAt" FROM erp_readiness_actions WHERE owner_id=$1 ORDER BY created_at DESC,id DESC LIMIT 120',[actorId]);
 // The 120-event timeline is DISPLAY ONLY. A rule last acted on before the
 // latest 120 events must not lose its owner/action or show false inaction.
 // DISTINCT ON guarantees one latest event per rule across the full ledger.
 const latest=await q('SELECT DISTINCT ON (rule_code) rule_code AS "ruleCode",id::text,action,assigned_actor_id AS "assignedActorId",due_date::text AS "dueDate",reason,evidence_reference AS "evidenceReference",actor_id AS "actorId",created_at AS "createdAt" FROM erp_readiness_actions WHERE owner_id=$1 ORDER BY rule_code,created_at DESC,id DESC',[actorId]);
 const last=new Map<string,Record<string,unknown>>();
 for(const ev of latest.rows)last.set(String(ev.ruleCode),ev);
 const rules=audit.findings.map(f=>({...f,lastAction:last.get(f.code)??null}));
 const internalCritical=audit.summary.criticalRecords,internalWarnings=audit.summary.warningRecords;
 const openProbes=probes.filter(p=>!p.observed).length;
 return {
  status:'NOT_APPROVED_TIER1',
  canIssueProductionGo:false,
  internalStatus:internalCritical>0?'CRITICAL_DIVERGENCES':internalWarnings>0?'OPEN_WARNINGS':'CHECKED_RULES_ONLY',
  audit:{...audit,findings:rules},
  processEvidence:probes,externalAcceptance:externalAcceptanceGates,
  fiscalPolicy:{mode:'MANUAL_ONLY',externalIntegration:'OUT_OF_SCOPE',internalOperatorUat:'NOT_VERIFIED'},
  remediationEvents:history.rows,
  summary:{integrityRules:audit.summary.checks,criticalFindings:internalCritical,warningFindings:internalWarnings,
    processSteps:probes.length,stepsWithRecords:probes.length-openProbes,stepsWithoutRecords:openProbes,
    externalProofsMissing:externalAcceptanceGates.filter(g=>g.status==='NOT_VERIFIED').length,
    externalProofsOutOfScope:externalAcceptanceGates.filter(g=>g.status==='OUT_OF_SCOPE').length},
  segregationMode:process.env.RAILWAY_ENVIRONMENT_NAME==='staging'?
    process.env.CISNE_STAGING_AUTH_MODE==='individual'?'individual_mode_configured_not_homologated':'shared_no_personal_approval':
    'not_assessed',
  caution:'Registros presentes são evidência documental, NÃO certificação. A ausência de divergências não comprova a operação fiscal manual autenticada, banco real, NextCRM, segregação individual, escala ou aceite humano. Integração fiscal externa é FORA DO ESCOPO por decisão do proprietário. O registro de ações corretivas jamais altera as constatações do PostgreSQL.',
 };
}
