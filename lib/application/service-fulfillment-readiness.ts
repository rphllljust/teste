import {ApiError} from '../api/http';
import {memberRole,isVerifiedOwner,type Query} from './service-needs';

type Ctx={tenantId:string;needId:string;actorId:string};
type Finding={code:string;ok:boolean;phase:string;detail:string;recorded:number;required:number};
const num=(v:unknown)=>Number(v??0);
/** Cross-domain readiness is an evidence-backed non-mutating gate.
 * Old free-text plans are explicitly NOT automatically certified against SKUs
 * or workforce rosters. Canonical order ownership never changes here. */
export async function getServiceFulfillmentReadiness(q:Query,c:Ctx){
 await memberRole(q,c.tenantId,c.actorId);
 if(!await isVerifiedOwner(q,c.tenantId,c.actorId))
  throw new ApiError(403,'FORBIDDEN','Prontidão empresarial disponível apenas para controladores verificados.');
 const need=await q(`SELECT n.id,n.status,n.order_id AS "orderId",o.status AS "orderStatus",
  o.owner_id AS "ownerId" FROM svc_needs n
  LEFT JOIN service_orders o ON o.id=n.order_id
  WHERE n.tenant_id=$1 AND n.id=$2`,[c.tenantId,c.needId]);
 if(!need.rows.length)throw new ApiError(404,'NOT_FOUND','Processo não encontrado nesta empresa.');
 const n=need.rows[0],orderId=String(n.orderId??''),ownerId=String(n.ownerId??'');
 const counts=await q(`SELECT
  (SELECT count(*)::int FROM svc_plan_lines p WHERE p.tenant_id=$1 AND p.need_id=$2) AS plan,
  (SELECT count(*)::int FROM svc_plan_lines p WHERE p.tenant_id=$1 AND p.need_id=$2 AND p.kind='material') AS material,
  (SELECT count(*)::int FROM svc_plan_lines p WHERE p.tenant_id=$1 AND p.need_id=$2 AND p.kind IN ('team','equipment','vehicle')) AS resources,
  (SELECT count(*)::int FROM svc_commercial_terms_versions v WHERE v.tenant_id=$1 AND v.need_id=$2) AS terms,
  (SELECT count(*)::int FROM svc_commercial_documents d WHERE d.tenant_id=$1 AND d.need_id=$2) AS commercial_documents,
  (SELECT count(*)::int FROM svc_assignments a WHERE a.tenant_id=$1 AND a.need_id=$2) AS assignments,
  (SELECT count(*)::int FROM svc_assignments a
     WHERE a.tenant_id=$1 AND a.need_id=$2
     AND EXISTS(SELECT 1 FROM svc_inbox_events e WHERE e.assignment_id=a.id AND e.event='received')) AS received,
  (SELECT count(*)::int FROM svc_work_report_reviews r WHERE r.tenant_id=$1 AND r.need_id=$2 AND r.decision='accepted') AS accepted_reports`,[c.tenantId,c.needId]);
 const cts=counts.rows[0]??{},mat=num(cts.material),resources=num(cts.resources);
 const material=orderId&&ownerId?await q(`SELECT p.resource_ref,p.unit,
   sum(p.quantity_milli)::text AS planned_milli,
   EXISTS(SELECT 1 FROM svc_material_plan_bindings link
    WHERE link.tenant_id=$1 AND link.need_id=$2 AND link.owner_id=$3
     AND link.plan_revision=(SELECT max(revision) FROM svc_plan_revisions
      WHERE tenant_id=$1 AND need_id=$2)
     AND link.resource_ref=p.resource_ref AND link.unit=p.unit

   ) AS sku_linked,
   COALESCE((
    SELECT sum(r.quantity)::text FROM svc_material_plan_bindings b
    JOIN inventory_reservations r ON r.item_id=b.item_id AND r.owner_id=b.owner_id
    WHERE b.tenant_id=$1 AND b.need_id=$2 AND b.owner_id=$3
     AND b.plan_revision=(SELECT max(revision) FROM svc_plan_revisions
      WHERE tenant_id=$1 AND need_id=$2)
     AND b.resource_ref=p.resource_ref AND b.unit=p.unit
     AND r.source_document_type='service-order'
     AND r.source_document_id=$4 AND r.status IN ('reserved','consumed')
   ),'0') AS reserved_milli
  FROM svc_plan_lines p WHERE p.tenant_id=$1 AND p.need_id=$2 AND p.kind='material'
  GROUP BY p.resource_ref,p.unit,p.tenant_id,p.need_id`,[c.tenantId,c.needId,ownerId,orderId]):{rows:[]};
 const materialLines=material.rows.map(x=>({
  resourceRef:String(x.resource_ref),unit:String(x.unit),
  plannedMilli:String(x.planned_milli),reservedMilli:String(x.reserved_milli),
  skuLinked:x.sku_linked===true,
  ok:x.sku_linked===true&&BigInt(String(x.reserved_milli))>=BigInt(String(x.planned_milli)),
 }));
 const allMaterials=materialLines.length===mat&&materialLines.every(x=>x.ok);
 const capacity=orderId&&ownerId?await q(`SELECT p.kind,p.resource_ref,
  EXISTS(SELECT 1 FROM resource_allocations a
    LEFT JOIN professionals pro ON a.resource_type='professional'
      AND pro.id=a.resource_id AND pro.owner_id=a.owner_id
    LEFT JOIN assets asset ON a.resource_type='asset'
      AND asset.id=a.resource_id AND asset.owner_id=a.owner_id
    WHERE a.owner_id=$3 AND a.order_id=$4 AND a.status='active'
    AND ((p.kind='team' AND a.resource_type='professional'
      AND (pro.registration=p.resource_ref OR pro.name=p.resource_ref))
    OR (p.kind IN ('vehicle','equipment') AND a.resource_type='asset'
      AND (asset.code=p.resource_ref OR asset.name=p.resource_ref)))
  ) AS matched
  FROM svc_plan_lines p WHERE p.tenant_id=$1 AND p.need_id=$2
   AND p.kind IN ('team','vehicle','equipment')`,
 [c.tenantId,c.needId,ownerId,orderId]):{rows:[]};
 const resourceLines=capacity.rows.map(x=>({
  kind:String(x.kind),resourceRef:String(x.resource_ref),ok:x.matched===true,
 }));
 const matchedResources=resourceLines.filter(x=>x.ok).length;
 const findings:Finding[]=[
  {code:'COMMERCIAL_AUTHORIZATION',phase:'commercial',ok:num(cts.terms)>0&&num(cts.commercial_documents)>0,
   recorded:num(cts.commercial_documents),required:1,
   detail:'Versão comercial e documentação de origem devem existir. Comprovação jurídica externa é verificação independente.'},
  {code:'CANONICAL_OS_APPROVED',phase:'operations',ok:!!orderId&&['authorized','executing','completed'].includes(String(n.orderStatus)),
   recorded:orderId?1:0,required:1,detail:'OS canônica foi autorizada pelo workflow antes da mobilização.'},
  {code:'PLAN_VERSIONED',phase:'operations',ok:num(cts.plan)>0,
   recorded:num(cts.plan),required:1,detail:'Plano operacional de recursos e materiais com revisão auditável.'},
  {code:'PLAN_MATERIAL_COVERAGE',phase:'supply',ok:mat===0||allMaterials,
   recorded:materialLines.filter(x=>x.ok).length,required:mat,
   detail:'Cada referência e unidade do plano exige vínculo imutável à revisão/SKU e reserva equivalente. Texto livre e reservas genéricas não certificam cobertura.'},
  {code:'PLAN_RESOURCE_COVERAGE',phase:'capacity',ok:resources===0||matchedResources===resources,
   recorded:matchedResources,required:resources,
   detail:'Cada linha de equipe/equipamento/veículo exige alocação ativa de recurso identificado por nome/código cadastral.'},
  {code:'EMPLOYEE_RECEIPT',phase:'field',ok:num(cts.assignments)>0&&num(cts.received)>0,
   recorded:num(cts.received),required:1,
   detail:'Empregado atribuído deve ter confirmado a OS no seu próprio inbox autenticado.'},
 ];
 const ready=findings.every(f=>f.ok);
 return {status:ready?'OPERATIONALLY_READY':'GAPS_OPEN',
  needStatus:String(n.status),orderId:orderId||null,orderStatus:n.orderStatus??null,
  findings,materialLines,resourceLines,
  operational:{plannedMaterials:mat,mappedMaterials:materialLines.filter(x=>x.ok).length,
   plannedResources:resources,matchedResources,
   assignments:num(cts.assignments),acknowledgements:num(cts.received),acceptedReports:num(cts.accepted_reports)},
  source:'postgres_tenant_owned_work_order_supply_capacity_and_workforce_evidence',readOnly:true,
  caution:'Prontidão de evidência, não autorização automática de produção. Correspondência é nominal e explícita, não inferida de qualquer ativo/reserva; o responsável deve comprovar licenças, segurança e aceite humano.',
  checkedAt:new Date().toISOString()};
}
