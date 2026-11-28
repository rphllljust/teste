/** Enterprise OS reconciliation across commercial, supply, workforce, stock, finance,
 * tax-manual and bank proofs. All SQL is evaluated inside the calling
 * REPEATABLE READ / READ ONLY PostgreSQL transaction after owner authorization.
 * No joins infer document ownership from free-text references.
 */
type Row=Record<string,unknown>;
export type IntegrityState='VERIFIED'|'PENDING'|'BLOCKED'|'NOT_APPLICABLE';
export type IntegrityDimension={code:string;domain:string;label:string;state:IntegrityState;detail:string;sourceCount:number;exceptions:number};
const count=(value:unknown)=>{const n=Number(value??0);if(!Number.isSafeInteger(n)||n<0)throw Error('Invalid integrity count');return n;};
export async function reconstructOrderIntegrity(
 read:(sql:string,args?:unknown[])=>Promise<Row[]>,actorId:string,orderId:string,orderStatus:string,
){
 const rows=await read(`SELECT
  (SELECT count(*)::int FROM svc_material_plan_bindings b
   JOIN svc_needs n ON n.tenant_id=b.tenant_id AND n.id=b.need_id
   WHERE n.order_id=$1 AND b.owner_id=$2 AND
   b.plan_revision=(SELECT max(p.revision) FROM svc_plan_revisions p
    WHERE p.tenant_id=b.tenant_id AND p.need_id=b.need_id)) AS "plannedSkus",
  (SELECT count(*)::int FROM svc_material_plan_bindings b
   JOIN svc_needs n ON n.tenant_id=b.tenant_id AND n.id=b.need_id
   WHERE n.order_id=$1 AND b.owner_id=$2
    AND b.plan_revision=(SELECT max(p.revision) FROM svc_plan_revisions p
     WHERE p.tenant_id=b.tenant_id AND p.need_id=b.need_id)
    AND COALESCE((SELECT SUM(a.quantity_milli) FROM svc_supply_plan_allocations a
     WHERE a.tenant_id=b.tenant_id AND a.need_id=b.need_id AND a.plan_revision=b.plan_revision
      AND a.material_binding_id=b.id),0)<b.planned_quantity_milli) AS "purchaseGaps",
  (SELECT count(*)::int FROM inventory_reservations r
   WHERE r.owner_id=$2 AND r.source_document_type='service-order' AND r.source_document_id=$1
    AND r.status IN ('reserved','consumed')) AS "stockCommitments",
  (SELECT count(*)::int FROM inventory_consumption_events ev
   WHERE ev.order_id=$1 AND ev.owner_id=$2) AS "stockConsumptionEvents",
  (SELECT count(*)::int FROM resource_allocations a
   WHERE a.order_id=$1 AND a.owner_id=$2 AND a.status='active') AS "activeResources",
  (SELECT count(*)::int FROM resource_allocations a JOIN assets asset
   ON asset.id=a.resource_id AND asset.owner_id=a.owner_id
   WHERE a.order_id=$1 AND a.owner_id=$2 AND a.resource_type='asset'
    AND a.status='active' AND asset.status<>'active') AS "inactiveResources",
  (SELECT count(*)::int FROM svc_quality_holds h
   JOIN svc_needs n ON n.tenant_id=h.tenant_id AND n.id=h.need_id
   WHERE n.order_id=$1 AND NOT EXISTS(SELECT 1 FROM svc_quality_hold_decisions d
    WHERE d.hold_id=h.id)) AS "openQuality",
  (SELECT count(*)::int FROM svc_field_time_events t
   JOIN svc_needs n ON n.tenant_id=t.tenant_id AND n.id=t.need_id
   WHERE n.order_id=$1 AND t.kind='start'
    AND NOT EXISTS(SELECT 1 FROM svc_field_time_events stop
     WHERE stop.start_event_id=t.id)) AS "openShifts",
  (SELECT count(*)::int FROM svc_work_reports r
   JOIN svc_needs n ON n.tenant_id=r.tenant_id AND n.id=r.need_id
   WHERE n.order_id=$1 AND NOT EXISTS(SELECT 1 FROM svc_work_report_reviews v
    WHERE v.report_id=r.id AND v.decision='accepted')) AS "unacceptedReports",
  (SELECT count(*)::int FROM invoices i WHERE i.order_id=$1) AS "invoices",
  (SELECT count(*)::int FROM invoices i
   LEFT JOIN accounting_invoice_links a ON a.invoice_id=i.id AND a.actor_id=$2
   LEFT JOIN journal_entries j ON j.id=a.journal_id AND j.actor_id=$2
   WHERE i.order_id=$1 AND (a.id IS NULL OR a.amount<>i.amount OR j.id IS NULL
    OR j.status<>'posted' OR j.reversal_of IS NOT NULL
    OR EXISTS(SELECT 1 FROM journal_entries reversal WHERE reversal.reversal_of=j.id)
    OR COALESCE((SELECT sum(l.debit) FROM journal_lines l WHERE l.entry_id=j.id),0)<>i.amount
    OR COALESCE((SELECT sum(l.credit) FROM journal_lines l WHERE l.entry_id=j.id),0)<>i.amount)) AS "unverifiedInvoices",
  (SELECT count(*)::int FROM receivable_settlements s
   JOIN receivables r ON r.id=s.receivable_id JOIN invoices i ON i.id=r.invoice_id
   WHERE i.order_id=$1 AND s.actor_id=$2 AND s.kind='receipt'
    AND NOT EXISTS(SELECT 1 FROM receivable_settlements undo WHERE undo.reverses_id=s.id)
    AND NOT EXISTS(SELECT 1 FROM bank_reconciliation_events ev
      WHERE ev.receipt_id=s.id AND ev.actor_id=$2 AND ev.kind='match'
       AND NOT EXISTS(SELECT 1 FROM bank_reconciliation_events undo
        WHERE undo.reverses_id=ev.id))) AS "unmatchedReceipts",
  (SELECT count(*)::int FROM fiscal_documents f
   WHERE f.order_id=$1 AND f.actor_id=$2 AND f.status='registered'
    AND f.integration_provider='manual') AS "manualFiscal",
  (SELECT count(*)::int FROM enterprise_project_cost_allocations c
   WHERE c.service_order_id=$1 AND c.actor_id=$2 AND c.kind='allocate'
    AND NOT EXISTS(SELECT 1 FROM enterprise_project_cost_allocations undo
     WHERE undo.reverses_id=c.id)) AS "costAllocations"
 `,[orderId,actorId]);
 const f=rows[0];if(!f)throw Error('Integrity read returned no aggregate');
 const make=(code:string,domain:string,label:string,state:IntegrityState,detail:string,
  sourceCount:number,exceptions=0):IntegrityDimension=>({code,domain,label,state,detail,sourceCount,exceptions});
 const mats=count(f.plannedSkus),purchaseGaps=count(f.purchaseGaps),invoices=count(f.invoices);
 const resources=count(f.activeResources),unavailable=count(f.inactiveResources);
 const commitments=count(f.stockCommitments),consumed=count(f.stockConsumptionEvents);
 const openQuality=count(f.openQuality),openShifts=count(f.openShifts),unaccepted=count(f.unacceptedReports);
 const unverified=count(f.unverifiedInvoices),unmatched=count(f.unmatchedReceipts);
 const closed=['completed','cancelled'].includes(orderStatus);
 const dimensions=[
  make('MATERIAL_PLAN','Suprimentos','Materiais planejados com SKU',
   mats?'VERIFIED':'NOT_APPLICABLE',
   'Somente vínculos do plano na última revisão são reconhecidos.',mats),
  make('PURCHASE_COVERAGE','Compras','Compra suficiente para materiais vinculados',
   !mats?'NOT_APPLICABLE':purchaseGaps?'PENDING':'VERIFIED',
   'Cobertura documental de PO; não é comprovação de entrada física, reserva ou consumo.',mats,purchaseGaps),
  make('STOCK_COMMITMENT','Estoque','Reservas e consumo vinculados à OS',
   commitments||consumed?'VERIFIED':mats?'PENDING':'NOT_APPLICABLE',
   'Provas persistidas por OS e titular; não estimar estoque por quantidade de PO.',commitments+consumed),
  make('RESOURCE_AVAILABILITY','Recursos','Recursos alocados e disponibilidade',
   unavailable?'BLOCKED':resources?'VERIFIED':closed?'NOT_APPLICABLE':'PENDING',
   'Uma alocação ativa de equipamento indisponível bloqueia a evidência.',resources,unavailable),
  make('QUALITY_HOLDS','Qualidade','Não conformidades não resolvidas',
   openQuality?'BLOCKED':'VERIFIED',
   'Bloqueios permanecem até decisão registrada.',openQuality,openQuality),
  make('FIELD_TIME','Execução','Jornadas de campo encerradas',
   openShifts?'BLOCKED':'VERIFIED',
   'Turnos abertos não comprovam execução encerrada.',openShifts,openShifts),
  make('FIELD_ACCEPTANCE','Execução','Relatórios aceitos por controlador',
   unaccepted?'PENDING':'VERIFIED',
   'Relatórios enviados sem aceite independente permanecem pendentes.',unaccepted,unaccepted),
  make('ACCOUNTING','Contabilidade','Faturas vinculadas a diário conciliado',
   !invoices?'NOT_APPLICABLE':unverified?'BLOCKED':'VERIFIED',
   'Todo lançamento é conferido no total das faturas, independentemente da paginação do dossiê.',invoices,unverified),
  make('BANK_SETTLEMENT','Tesouraria','Recebimentos conciliados com extrato',
   unmatched?'PENDING':'VERIFIED',
   'Recebimento financeiro não equivale a confirmação bancária.',unmatched,unmatched),
  make('FISCAL_MANUAL','Fiscal','Documento fiscal manual vinculado',
   count(f.manualFiscal)?'VERIFIED':'NOT_APPLICABLE',
   'Registro fiscal manual não é autorização eletrônica pela SEFAZ ou prefeitura.',count(f.manualFiscal)),
  make('COST_ATTRIBUTION','Controladoria','Custos atribuídos documentalmente à OS',
   count(f.costAllocations)?'VERIFIED':'NOT_APPLICABLE',
   'Custos de AP atribuídos não representam margem auditada completa.',count(f.costAllocations)),
 ];
 return {source:'postgres_owner_scoped_cross_domain_repeatable_read',
  dataCompleteness:'persisted_facts_only',orderId,readOnly:true,
  goDecision:'PENDING_HUMAN_ACCEPTANCE' as const,dimensions,
  summary:{verified:dimensions.filter(d=>d.state==='VERIFIED').length,
   pending:dimensions.filter(d=>d.state==='PENDING').length,
   blocked:dimensions.filter(d=>d.state==='BLOCKED').length,
   notApplicable:dimensions.filter(d=>d.state==='NOT_APPLICABLE').length},
  caution:'Esta visão é diagnóstico documental, não autoriza automaticamente encerramento, faturamento ou GO de produção.'};
}
