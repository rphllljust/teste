import {ApiError,fingerprint} from '../api/http';
import {memberRole,isVerifiedOwner,type Query} from './service-needs';

type Ctx={tenantId:string;needId:string;actorId:string;correlationId:string};
const denied=()=>new ApiError(404,'NOT_FOUND','Processo não encontrado neste contexto empresarial.');
type MaterialPlan={resourceRef:string;unit:string;quantityMilli:string};
type Binding={id:string;resourceRef:string;unit:string;itemId:string;sku:string;name:string;
 plannedQuantityMilli:string;createdAt:string;actorId:string};
async function scoped(q:Query,c:Ctx,lock=false){
 await memberRole(q,c.tenantId,c.actorId);
 if(!await isVerifiedOwner(q,c.tenantId,c.actorId))
  throw new ApiError(403,'FORBIDDEN','Somente controladores verificados acessam o planejamento de materiais.');
 const r=await q(`SELECT n.id,n.status,n.order_id AS "orderId",
  o.owner_id AS "ownerId",o.status AS "orderStatus",
  COALESCE((SELECT max(p.revision) FROM svc_plan_revisions p
    WHERE p.tenant_id=n.tenant_id AND p.need_id=n.id),0)::int AS revision
  FROM svc_needs n LEFT JOIN service_orders o ON o.id=n.order_id
  WHERE n.tenant_id=$1 AND n.id=$2`+(lock?' FOR UPDATE OF n':''),
  [c.tenantId,c.needId]);
 if(!r.rows.length)throw denied();
 return r.rows[0];
}
async function facts(q:Query,c:Ctx,order:{ownerId?:string;orderId?:string;revision?:number}){
 const planned=await q(`SELECT resource_ref AS "resourceRef",unit,sum(quantity_milli)::text AS "quantityMilli"
   FROM svc_plan_lines WHERE tenant_id=$1 AND need_id=$2 AND kind='material'
   GROUP BY resource_ref,unit ORDER BY resource_ref,unit`,[c.tenantId,c.needId]);
 const bindings=order.revision?await q(`SELECT b.id,b.resource_ref AS "resourceRef",b.unit,b.item_id AS "itemId",
   b.planned_quantity_milli::text AS "plannedQuantityMilli",i.sku,i.name,
   b.created_at AS "createdAt",b.actor_id AS "actorId"
   FROM svc_material_plan_bindings b
   JOIN inventory_items i ON i.id=b.item_id AND i.owner_id=b.owner_id
   WHERE b.tenant_id=$1 AND b.need_id=$2 AND b.plan_revision=$3 AND b.owner_id=$4
   ORDER BY b.resource_ref,b.unit`,
 [c.tenantId,c.needId,order.revision,order.ownerId??'']):{rows:[]};
 const lines=planned.rows as MaterialPlan[],mapped=bindings.rows as Binding[];
 const results=lines.map(p=>{
  const bound=mapped.find(b=>b.resourceRef===p.resourceRef&&b.unit===p.unit);
  return {...p,linked:!!bound&&bound.plannedQuantityMilli===p.quantityMilli,
    sku:bound?.sku??null,itemId:bound?.itemId??null,
    boundQuantityMilli:bound?.plannedQuantityMilli??null,linkedAt:bound?.createdAt??null};
 });
 const unmatched=results.filter(x=>!x.linked);
 return {planRevision:Number(order.revision??0),orderId:order.orderId??null,
  ownerCanBind:order.ownerId===c.actorId,materials:results,
  summary:{total:results.length,linked:results.length-unmatched.length,unmapped:unmatched.length},
  state:unmatched.length?'UNVERIFIED':'CATALOG_LINKED',
  source:'postgres_tenant_versioned_material_plan_catalog',
  caution:'Vínculo com SKU e unidade não é reserva, recebimento de compras ou evidência de entrega; essas etapas permanecem independentes.'};
}
export async function materialPlanDossier(q:Query,c:Ctx){
 const order=await scoped(q,c);
 return facts(q,c,order);
}
export async function bindPlannedMaterial(q:Query,c:Ctx,input:{
 commandKey:string;resourceRef:string;unit:string;itemId:string;
}){
 const order=await scoped(q,c,true);
 if(order.ownerId!==c.actorId)
  throw new ApiError(403,'FORBIDDEN','Somente o titular da OS pode vincular seu próprio cadastro de estoque.');
 if(!['converted','released'].includes(String(order.status)))
  throw new ApiError(409,'INVALID_STATE','Material só pode ser vinculado antes da execução.');
 if(!Number(order.revision))
  throw new ApiError(409,'PLAN_REQUIRED','Registre o planejamento auditável antes de vincular material.');
 const requestHash=await fingerprint({scope:'service.material.binding',tenantId:c.tenantId,
  needId:c.needId,actorId:c.actorId,body:input});
 const prior=await q(`SELECT need_id,actor_id,request_hash FROM svc_material_plan_bindings
  WHERE tenant_id=$1 AND command_key=$2`,[c.tenantId,input.commandKey]);
 if(prior.rows.length){
  const p=prior.rows[0];
  if(p.need_id!==c.needId||p.actor_id!==c.actorId||p.request_hash!==requestHash)
   throw new ApiError(409,'IDEMPOTENCY_CONFLICT','Chave de vinculação já utilizada para outra ação.');
  return {...await facts(q,c,order),replayed:true};
 }
 const plan=await q(`SELECT sum(quantity_milli)::text AS qty FROM svc_plan_lines
  WHERE tenant_id=$1 AND need_id=$2 AND kind='material'
   AND resource_ref=$3 AND unit=$4`,
  [c.tenantId,c.needId,input.resourceRef,input.unit]);
 if(!plan.rows[0]?.qty)
  throw new ApiError(409,'PLAN_LINE_MISSING','Linha material não encontrada na versão atual do planejamento.');
 const inventory=await q(`SELECT id,unit FROM inventory_items
  WHERE id=$1 AND owner_id=$2 FOR SHARE`,[input.itemId,c.actorId]);
 if(!inventory.rows.length)throw denied();
 if(inventory.rows[0].unit!==input.unit)
  throw new ApiError(409,'UNIT_MISMATCH','Unidade planejada não corresponde à unidade do SKU. Não há conversão implícita.');
 const existing=await q(`SELECT id FROM svc_material_plan_bindings
  WHERE tenant_id=$1 AND need_id=$2 AND plan_revision=$3 AND resource_ref=$4 AND unit=$5`,
 [c.tenantId,c.needId,order.revision,input.resourceRef,input.unit]);
 if(existing.rows.length)throw new ApiError(409,'BINDING_IMMUTABLE','Linha já vinculada nesta revisão; revise o plano para substituir.');
 await q(`INSERT INTO svc_material_plan_bindings
  (id,tenant_id,need_id,plan_revision,resource_ref,unit,item_id,owner_id,planned_quantity_milli,
   actor_id,command_key,request_hash,correlation_id)
  VALUES(gen_random_uuid(),$1,$2,$3,$4,$5,$6,$7,$8,$7,$9,$10,$11)`,
 [c.tenantId,c.needId,order.revision,input.resourceRef,input.unit,input.itemId,c.actorId,
  plan.rows[0].qty,input.commandKey,requestHash,c.correlationId]);
 return {...await facts(q,c,order),replayed:false};
}
