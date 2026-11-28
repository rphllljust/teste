import {ApiError} from '../api/http';
import {memberRole,isVerifiedOwner,type Query} from './service-needs';
import {getServiceFulfillmentReadiness} from './service-fulfillment-readiness';
import {getServiceFinancialAssurance} from './service-finance-assurance';
import {commercialOriginDossier} from './service-commercial-origins';
type Context={tenantId:string;needId:string;actorId:string;correlationId:string};
type Evidence='VERIFIED'|'PENDING'|'NOT_APPLICABLE';
type Step={number:number;code:string;domain:string;label:string;state:Evidence;detail:string};
const str=(v:unknown)=>String(v??'');
const num=(v:unknown)=>Number(v??0);
/** The auditable ERP journey contains only persisted facts, not UI state.
 * It is a control worklist, not a substitute for external tax clearance,
 * banking integrations or signoff by human administrators. */
export async function getServiceEnterpriseJourney(q:Query,c:Context){
 await memberRole(q,c.tenantId,c.actorId);
 if(!await isVerifiedOwner(q,c.tenantId,c.actorId))
  throw new ApiError(403,'FORBIDDEN','Somente controladores verificados consultam prontidão integral.');
 const n=await q(`SELECT n.id,n.status,n.order_id AS "orderId",n.client_name AS "clientName",
  n.priority,n.requested_date AS "requestedDate",o.status AS "orderStatus",
  o.owner_id AS "ownerId"
  FROM svc_needs n LEFT JOIN service_orders o ON o.id=n.order_id
  WHERE n.tenant_id=$1 AND n.id=$2`,[c.tenantId,c.needId]);
 if(!n.rows.length)throw new ApiError(404,'NOT_FOUND','Necessidade indisponível.');
 const base=n.rows[0],orderId=str(base.orderId),owner=str(base.ownerId);
 const operational=await getServiceFulfillmentReadiness(q,c);
 const finance=await getServiceFinancialAssurance(q,c);
 const commercial=await commercialOriginDossier(q,c);
 const x=await q(`SELECT
  (SELECT count(*)::int FROM svc_need_events e
   WHERE e.tenant_id=$1 AND e.need_id=$2 AND e.event='approved') AS approvals,
  (SELECT count(*)::int FROM svc_commercial_terms_versions t
   WHERE t.tenant_id=$1 AND t.need_id=$2 AND t.pricing_mode IN ('global','itemized')) AS terms,
  (SELECT count(*)::int FROM svc_plan_revisions p
   WHERE p.tenant_id=$1 AND p.need_id=$2) AS revisions,
  (SELECT count(*)::int FROM svc_material_plan_bindings b
   WHERE b.tenant_id=$1 AND b.need_id=$2 AND b.plan_revision=
    (SELECT max(revision) FROM svc_plan_revisions WHERE tenant_id=$1 AND need_id=$2)) AS sku_links,
  (SELECT count(*)::int FROM svc_material_plan_bindings b
   WHERE b.tenant_id=$1 AND b.need_id=$2 AND b.plan_revision=
    (SELECT max(revision) FROM svc_plan_revisions WHERE tenant_id=$1 AND need_id=$2)
   AND b.planned_quantity_milli<=COALESCE((SELECT sum(a.quantity_milli)
    FROM svc_supply_plan_allocations a WHERE a.tenant_id=b.tenant_id
     AND a.need_id=b.need_id AND a.plan_revision=b.plan_revision
     AND a.material_binding_id=b.id),0)) AS supply_links,
  (SELECT count(*)::int FROM svc_executions s WHERE s.tenant_id=$1 AND s.need_id=$2) AS executions,
  (SELECT count(*)::int FROM svc_quality_holds h WHERE h.tenant_id=$1 AND h.need_id=$2 AND
   NOT EXISTS(SELECT 1 FROM svc_quality_hold_decisions d WHERE d.hold_id=h.id)) AS open_quality,
  (SELECT count(*)::int FROM svc_field_time_events t WHERE t.tenant_id=$1 AND t.need_id=$2
   AND t.kind='start' AND NOT EXISTS(SELECT 1 FROM svc_field_time_events ended
    WHERE ended.start_event_id=t.id)) AS open_shifts,
  (SELECT count(*)::int FROM svc_field_time_events t WHERE t.tenant_id=$1 AND t.need_id=$2 AND
   t.kind='stop' AND EXISTS(SELECT 1 FROM svc_field_time_reviews r
    WHERE r.stop_event_id=t.id AND r.decision='accepted')) AS accepted_shifts,
  (SELECT count(*)::int FROM svc_field_time_events t WHERE t.tenant_id=$1 AND t.need_id=$2 AND
   t.kind='stop' AND NOT EXISTS(SELECT 1 FROM svc_field_time_reviews r WHERE r.stop_event_id=t.id)) AS pending_shifts,
  (SELECT count(*)::int FROM svc_work_report_reviews r WHERE r.tenant_id=$1 AND r.need_id=$2 AND r.decision='accepted') AS accepted_reports,
  (SELECT count(*)::int FROM svc_material_plan_bindings b WHERE b.tenant_id=$1 AND b.need_id=$2
   AND b.plan_revision=(SELECT max(revision) FROM svc_plan_revisions WHERE tenant_id=$1 AND need_id=$2)) AS materials,
  (SELECT count(*)::int FROM enterprise_project_cost_allocations a
   WHERE a.actor_id=$3 AND a.service_order_id=$4 AND a.kind='allocate') AS cost_attributions,
  (SELECT count(*)::int FROM fiscal_documents f
   WHERE f.actor_id=$3 AND f.order_id=$4 AND f.status='registered' AND f.integration_provider='manual') AS fiscal_manual,
  (SELECT count(*)::int FROM inventory_consumption_events e
   WHERE e.owner_id=$3 AND e.order_id=$4) AS material_consume`,
 [c.tenantId,c.needId,owner,orderId]);
 const f=x.rows[0]??{};
 const op=new Map(operational.findings.map(p=>[p.code,p.ok]));
 const gl=new Map(finance.steps.map(p=>[p.code,p.done]));
 const steps:Step[]=[];
 function check(domain:string,code:string,label:string,ok:boolean,detail:string,necessary=true){
  steps.push({number:steps.length+1,code,domain,label,state:!necessary?'NOT_APPLICABLE':ok?'VERIFIED':'PENDING',detail});
 }
 check('Comercial','NEED_REGISTERED','Necessidade e canal de entrada',
  !!base.id,'Necessidade de origem registrada com cliente, canal e responsável');
 check('Comercial','OWNER_DECISION','Aprovação administrativa',
  num(f.approvals)>0,'Evento de aprovação registrado por controlador verificado');
 check('Comercial','PRICING_TERMS','Condições comerciais precificadas',
  num(f.terms)>0,'Preço comercial autorizado, não apenas uma descrição de escopo');
 check('Comercial','NATIVE_SOURCE','Origem comercial canônica',
  commercial.sources.length>0&&commercial.sources.every(p=>p.verified),
  'Proposta, contrato ou pedido do cliente ativo, do mesmo cliente e titular');
 check('Operações','ORDER_CONVERTED','OS canônica criada',
  !!orderId,'Necessidade convertida em ordem persistida');
 check('Operações','ORDER_AUTHORIZED','Autorização do workflow da OS',
  !!op.get('CANONICAL_OS_APPROVED'),'Estado autorizado pelo fluxo operacional');
 check('Planejamento','PLAN_REVISED','Planejamento versionado',
  num(f.revisions)>0,'Revisões imutáveis de recursos, quantidades e unidades');
 check('Suprimentos','SKUS_MAPPED','Materiais vinculados a SKU',
  operational.materialLines.length>0&&operational.materialLines.every(x=>x.skuLinked),
  'Correspondência exata ao cadastro físico e à revisão de planejamento',num(f.materials)>0);
 check('Suprimentos','PO_ALLOCATIONS','PO alocada à demanda',
  num(f.supply_links)>=num(f.materials),'Linhas aprovadas de compras distribuídas sem dupla alocação',num(f.materials)>0);
 check('Estoque','STOCK_RESERVED','Materiais efetivamente reservados',
  !!op.get('PLAN_MATERIAL_COVERAGE'),'Reserva de estoque da mesma OS; PO não conta como entrega',num(f.materials)>0);
 check('Recursos','CAPACITY_ALLOCATED','Capacidade de equipe e frota',
  !!op.get('PLAN_RESOURCE_COVERAGE'),'Alocações ativas e válidas conforme o plano');
 check('Campo','EMPLOYEE_RECEIVED','Recebimento pelo empregado',
  !!op.get('EMPLOYEE_RECEIPT'),'Usuário individual visualizou e recebeu a tarefa');
 check('Campo','EXECUTION_STARTED','Execução iniciada',
  num(f.executions)>0,'Registro de início pelo executor atribuído');
 check('Campo','TIMESHEETS_REVIEWED','Jornadas conferidas',
  num(f.accepted_shifts)>0&&num(f.pending_shifts)===0&&num(f.open_shifts)===0,
  'Início e fim reais de jornada, com aceite distinto do empregado');
 check('Qualidade','QUALITY_CLEARED','Não conformidades resolvidas',
  num(f.open_quality)===0,'Nenhum desvio de segurança, material ou qualidade aguardando decisão');
 check('Campo','WORK_REPORT_ACCEPTED','Relatório de execução aceito',
  num(f.accepted_reports)>0,'Conferência operacional preservada com identidade e data');
 check('Operações','CANONICAL_OS_COMPLETED','OS e necessidade concluídas',
  base.status==='completed'&&base.orderStatus==='completed','Ambos os estados concluídos sem CRUD direto');
 check('Medição','MEASUREMENT_VERIFIED','Medição e aprovação independente',
  !!gl.get('MEASUREMENT_LINKED')&&!!gl.get('FOUR_EYES_MEASUREMENT'),
  'Medição ligada ao relatório e aprovada pelo segundo controlador');
 check('Faturamento','INVOICE_RECEIVABLE','Faturamento e contas a receber',
  !!gl.get('INVOICE_PERSISTED')&&!!gl.get('RECEIVABLE_VERIFIED'),'Fatura vinculada e título com valor exato');
 check('Fiscal','MANUAL_FISCAL_REFERENCE','Documento fiscal no ERP',
  num(f.fiscal_manual)>0,'Documento fiscal manual de mesma OS. NÃO representa autorização SEFAZ');
 check('Contabilidade','REVENUE_GL','Receita escriturada no razão',
  !!gl.get('INVOICE_GL_VERIFIED'),'Diário publicado e balanceado; não presume transmissão externa');
 check('Tesouraria','RECEIPTS_POSTED','Recebimentos e estornos contabilizados',
  !!gl.get('RECEIPTS_GL_VERIFIED'),'Baixas com eventos e diários preservados');
 check('Bancos','BANK_MATCH','Conciliação bancária documentada',
  !!gl.get('BANK_RECONCILED'),'Extrato importado com correspondência ainda ativa');
 check('Financeiro','RECEIVABLE_SETTLED','Recebível integralmente quitado',
  !!gl.get('RECEIVABLE_PAID'),'Saldo líquido de estornos igual ao título');
 check('Controladoria','COST_ALLOCATION','Custo de fornecedor atribuído à OS',
  num(f.cost_attributions)>0,'Obrigações vinculadas por atribuição financeira imutável',num(f.material_consume)>0);
 check('Governança','REAL_UAT_SIGNOFF','Aceite humano das 16 jornadas',
  false,'Aceite final exige sessões de identidades reais e assinatura dos responsáveis; nunca inferido de CI');
 const required=steps.filter(x=>x.state!=='NOT_APPLICABLE'),verified=required.filter(x=>x.state==='VERIFIED');
 return {status:verified.length===required.length?'TECHNICAL_EVIDENCE_COMPLETE':'GAPS_OPEN',
  needId:c.needId,orderId:orderId||null,clientName:base.clientName,
  checkedAt:new Date().toISOString(),steps,
  summary:{total:steps.length,required:required.length,verified:verified.length,
   pending:required.length-verified.length,notApplicable:steps.length-required.length,
   criticalOpen:num(f.open_quality),openShifts:num(f.open_shifts)},
  origin:{operational:operational.status,financial:finance.status,commercial:commercial.status},
  source:'postgres_tenant_owner_scoped_26_stage_live_journey',
  readOnly:true,goDecision:'PENDING_HUMAN_ACCEPTANCE',
  caution:'Matriz factual de 26 verificações. Não substitui homologação UAT, prova de NFe autorizada, integração bancária externa, aprovação fiscal ou promoção automática à produção.'};
}
