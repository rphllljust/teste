'use client';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { ArrowRight, Check, ClipboardCheck, Package, RefreshCw, Search, ShoppingCart, TriangleAlert, X } from 'lucide-react';
import { BusinessStatus, EnterprisePageHeader } from './components/enterprise/EnterprisePrimitives';

type Recommendation = {
 recommendationId: string; runId: string; materialId: string; sku: string; name: string;
 unit: string; available: number; minimum: number; netRequirement: number;
 coverageStatus: 'attention' | 'covered'; approvalStatus: 'draft' | 'approved' | 'rejected' | 'converted';
 rowVersion: number; purchaseOrderId: string | null;
};
type Run = { id: string; status: string; startedAt: string; evaluatedMaterials: number; shortages: number; recommendations: number };
type Supplier = { id: string; legalName: string };
type CurrentProjection={materialId:string;physicalMilli:number;reservedMilli:number;openOsDemandMilli:number;approvedPoForecastMilli:number;netReplenishmentMilli:number;safetyStockMilli:number};
async function api<T>(url: string, options?: RequestInit) {
 const response = await fetch(url, options);
 const body = await response.json() as T & { error?: string };
 if (!response.ok) throw new Error(body.error || 'Operação indisponível.');
 return body;
}
const quantity = (value: number) => (value / 1000).toLocaleString('pt-BR', { maximumFractionDigits: 3 });
const statusText = { draft: 'Aguardando aprovação', approved: 'Aprovada', rejected: 'Rejeitada', converted: 'Pedido criado' };

export function confirmedMrpDecision(value:unknown,recommendationId:string,previousVersion:number,command:'approve'|'reject'):boolean {
 const data=value as {recommendationId?:unknown;approvalStatus?:unknown;rowVersion?:unknown};
 return data?.recommendationId===recommendationId&&data.approvalStatus===(command==='approve'?'approved':'rejected')&&
  data.rowVersion===previousVersion+1;
}
export function confirmedMrpConversion(value:unknown,recommendationId:string,purchaseOrderId:string):boolean {
 const data=value as {recommendationId?:unknown;purchaseOrderId?:unknown;ok?:unknown};
 return data?.recommendationId===recommendationId&&data.purchaseOrderId===purchaseOrderId&&data.ok===true;
}
/** Fail closed if the source of material forecasts is incomplete or inconsistent. */
export function validateMrpSnapshot(value:unknown):value is {
 recommendations:Recommendation[];runs:Run[];currentProjection:CurrentProjection[]
} {
 const data=value as {recommendations?:unknown;runs?:unknown;currentProjection?:unknown}|null;
 if(!data||!Array.isArray(data.recommendations)||!Array.isArray(data.runs)||
  !Array.isArray(data.currentProjection))return false;
 if(!data.recommendations.every((item:unknown)=>{
  const row=item as Partial<Recommendation>|null;
  return !!row&&typeof row.recommendationId==='string'&&!!row.recommendationId&&
   typeof row.runId==='string'&&!!row.runId&&typeof row.materialId==='string'&&!!row.materialId&&
   ['draft','approved','rejected','converted'].includes(row.approvalStatus??'')&&
   typeof row.rowVersion==='number'&&Number.isSafeInteger(row.rowVersion)&&row.rowVersion>=1&&
   typeof row.available==='number'&&Number.isFinite(row.available)&&
   typeof row.minimum==='number'&&Number.isFinite(row.minimum)&&
   typeof row.netRequirement==='number'&&Number.isFinite(row.netRequirement);
 }))return false;
 if(!data.runs.every((item:unknown)=>{
  const run=item as Partial<Run>|null;
  return !!run&&typeof run.id==='string'&&!!run.id&&
   typeof run.evaluatedMaterials==='number'&&Number.isSafeInteger(run.evaluatedMaterials);
 }))return false;
 return data.currentProjection.every((item:unknown)=>{
  const row=item as Partial<CurrentProjection>|null;
  return !!row&&typeof row.materialId==='string'&&!!row.materialId&&
   ['physicalMilli','reservedMilli','openOsDemandMilli','approvedPoForecastMilli',
    'netReplenishmentMilli','safetyStockMilli'].every(key=>{
     const amount=(row as unknown as Record<string,unknown>)[key];
     return typeof amount==='number'&&Number.isSafeInteger(amount);
    });
 });
}
export default function MRPWorkspace({
 onMaterial, onPurchaseOrder,
}: { onMaterial: (id: string) => void; onPurchaseOrder?: (id: string) => void }) {
 const [items, setItems] = useState<Recommendation[]>([]);
 const [runs, setRuns] = useState<Run[]>([]);
 const [projection,setProjection]=useState<CurrentProjection[]>([]);
 const [suppliers, setSuppliers] = useState<Supplier[]>([]);
 const [converting, setConverting] = useState<Recommendation | null>(null);
 const [revoking, setRevoking] = useState<Recommendation | null>(null);
 const [revokeReason,setRevokeReason] = useState('');
 const [query, setQuery] = useState('');
 const [approvalFilter, setApprovalFilter] = useState<'all' | Recommendation['approvalStatus']>('all');
 const [loading, setLoading] = useState(true);
 const [busy, setBusy] = useState(false);
 const [error, setError] = useState('');
 const [readError,setReadError]=useState(false);
 const [notice, setNotice] = useState('');
 const retry = useRef<{ signature: string; orderId: string; lineId: string } | null>(null);
 const listRequest=useRef<AbortController|null>(null);

 async function load() {
  listRequest.current?.abort();const controller=new AbortController();listRequest.current=controller;
  setLoading(true);
  try {
   const data = await api<{ recommendations: Recommendation[]; runs: Run[];currentProjection:CurrentProjection[] }>('/api/mrp',{signal:controller.signal,cache:'no-store'});
   if(controller.signal.aborted)return;
   if(!validateMrpSnapshot(data))
    throw Error('Carteira MRP retornou dados inválidos; não é possível presumir estoque vazio.');
   setItems(data.recommendations);
   setRuns(data.runs);
   setProjection(data.currentProjection);
   setReadError(false);setError('');
  } catch (cause) {
   if(!controller.signal.aborted){setItems([]);setRuns([]);setProjection([]);setReadError(true);
    setError(cause instanceof Error ? cause.message : 'Planejamento indisponível.');}
  } finally { if(!controller.signal.aborted)setLoading(false); }
 }
 useEffect(() => { void load(); return()=>listRequest.current?.abort(); }, []);

 async function runPlanning() {
  if (busy) return;
  setBusy(true); setError(''); setNotice('');
  try {
   const data = await api<{ runId: string; shortages: number; recommendations: number }>('/api/mrp', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ horizonDays: 30 }),
   });
   if(!/^[0-9a-f]{8}-[0-9a-f-]{27,}$/i.test(data.runId)||
     !Number.isSafeInteger(data.shortages)||data.shortages<0||
     !Number.isSafeInteger(data.recommendations)||data.recommendations<0)
    throw Error('A rodada do MRP não foi confirmada com identidade e contagens válidas.');
   setNotice(`MRP integrado registrado: ${data.shortages} materiais com demanda/segurança não cobertas, ${data.recommendations} novas recomendações.`);
   await load();
  } catch (cause) { setError(cause instanceof Error ? cause.message : 'Não foi possível planejar.'); }
  finally { setBusy(false); }
 }
 async function decide(rec: Recommendation, command: 'approve' | 'reject') {
  if (busy) return;
  setBusy(true); setError(''); setNotice('');
  try {
   const receipt=await api<unknown>('/api/mrp/commands', { method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ command, recommendationId: rec.recommendationId, expectedVersion: rec.rowVersion }),
   });
   if(!confirmedMrpDecision(receipt,rec.recommendationId,rec.rowVersion,command))
    throw Error('Decisão MRP sem confirmação do estado e da versão da recomendação.');
   setNotice(command === 'approve' ? 'Recomendação aprovada. A compra exige uma decisão separada.' : 'Recomendação rejeitada.');
   await load();
  } catch (cause) { setError(cause instanceof Error ? cause.message : 'Não foi possível decidir.'); }
  finally { setBusy(false); }
 }
 async function revokeApproval(event: FormEvent<HTMLFormElement>){
  event.preventDefault();
  if(!revoking||busy||revokeReason.trim().length<8)return;
  setBusy(true);setError('');setNotice('');
  try{
   const receipt=await api<unknown>('/api/mrp/commands',{method:'POST',headers:{'Content-Type':'application/json'},
    body:JSON.stringify({command:'reject',recommendationId:revoking.recommendationId,
     expectedVersion:revoking.rowVersion,reason:revokeReason.trim()})});
   if(!confirmedMrpDecision(receipt,revoking.recommendationId,revoking.rowVersion,'reject'))
    throw Error('Revogação MRP sem recibo de estado e versão.');
   setNotice('Aprovação revogada com justificativa. Execute novo MRP para recalcular a demanda.');
   setRevoking(null);setRevokeReason('');
   await load();
  }catch(cause){setError(cause instanceof Error?cause.message:'Revogação indisponível.');}
  finally{setBusy(false);}
 }
 async function openConversion(rec: Recommendation) {
  setError(''); retry.current = null;
  try {
   const data = await api<{ suppliers: Supplier[] }>('/api/procurement');
   setSuppliers(data.suppliers ?? []);
   setConverting(rec);
  } catch (cause) { setError(cause instanceof Error ? cause.message : 'Fornecedores indisponíveis.'); }
 }
 async function convert(event: FormEvent<HTMLFormElement>) {
  event.preventDefault();
  if (busy || !converting) return;
  const fields = Object.fromEntries(new FormData(event.currentTarget));
  const signature = JSON.stringify({ recommendationId: converting.recommendationId,
   expectedVersion: converting.rowVersion, supplierId: fields.supplierId,
   reference: fields.reference, expectedOn: fields.expectedOn, unitPrice: fields.unitPrice });
  if (retry.current?.signature !== signature)
   retry.current = { signature, orderId: crypto.randomUUID(), lineId: crypto.randomUUID() };
  setBusy(true); setError(''); setNotice('');
  try {
   const result = await api<{ purchaseOrderId: string }>('/api/mrp/commands', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
     command: 'convert', recommendationId: converting.recommendationId,
     expectedVersion: converting.rowVersion,
     purchaseOrderId: retry.current.orderId, lineId: retry.current.lineId,
     supplierId: fields.supplierId, reference: fields.reference,
     expectedOn: fields.expectedOn, unitPrice: fields.unitPrice,
    }),
   });
   if(!confirmedMrpConversion(result,converting.recommendationId,retry.current.orderId))
    throw Error('Conversão MRP não confirmou a recomendação e o pedido de compra.');
   setConverting(null);
   retry.current = null;
   setNotice('Pedido de compra em rascunho criado. A aprovação do pedido continua no Centro de Compras.');
   await load();
   onPurchaseOrder?.(result.purchaseOrderId);
  } catch (cause) { setError(cause instanceof Error ? cause.message : 'Não foi possível criar o pedido.'); }
  finally { setBusy(false); }
 }

 const pending = items.filter(item => item.approvalStatus === 'draft').length;
 const visibleItems = items.filter(item => (approvalFilter === 'all' || item.approvalStatus === approvalFilter) && (!query || `${item.sku} ${item.name}`.toLocaleLowerCase().includes(query.toLocaleLowerCase())));
 const approved = items.filter(item => item.approvalStatus === 'approved').length;
 const converted = items.filter(item => item.approvalStatus === 'converted').length;
 const attention = items.filter(item => item.coverageStatus === 'attention').length;
 return <section className="mrp-workspace" aria-label="Planejamento de materiais">
  <EnterprisePageHeader breadcrumb="Suprimentos / Planejamento de materiais" eyebrow="WORKLIST · SUPRIMENTOS"
   title="Planejamento de materiais" description="Planejamento integrado: OS, reservas de estoque, recebimentos e compras aprovadas. Previsão não libera estoque físico."
   actions={<div className="mrp-actions">
    <button className="secondary" onClick={() => void load()} disabled={busy || loading}><RefreshCw size={15}/> Atualizar</button>
    <button className="primary" onClick={() => void runPlanning()} disabled={busy || loading}><ClipboardCheck size={15}/> Executar planejamento</button>
   </div>}/>
  <section className="cisne-mrp-reference-kpis" aria-label="Indicadores reais do planejamento">
   {([{label:'Recomendações',value:items.length,hint:'Registros consultados'},
     {label:'Aguardando decisão',value:pending,hint:'Pendentes de aprovação'},
     {label:'Materiais em atenção',value:attention,hint:'Cobertura insuficiente'},
     {label:'Convertidas em pedido',value:converted,hint:'Compras autorizadas'}] as const).map(metric=>
    <div key={metric.label}><small>{metric.label}</small>
      <strong>{loading||readError?'—':metric.value.toLocaleString('pt-BR')}</strong>
      <span>{loading||readError?'Consulta ainda não concluída':metric.hint}</span></div>)}
  </section>
  {!loading&&!readError&&runs[0]&&<div className="cisne-mrp-last-run">Última rodada: {new Date(runs[0].startedAt).toLocaleString('pt-BR')} · {runs[0].evaluatedMaterials} materiais avaliados · {approved} recomendações aprovadas</div>}
  <nav className="cisne-mrp-reference-tabs" aria-label="Situação das recomendações">
   {([{value:'all',label:'Todas'},{value:'draft',label:'Pendentes'},{value:'approved',label:'Aprovadas'},
      {value:'converted',label:'Convertidas'},{value:'rejected',label:'Rejeitadas'}] as const).map(tab=>
    <button type="button" key={tab.value} className={approvalFilter===tab.value?'on':''}
     aria-pressed={approvalFilter===tab.value} onClick={()=>setApprovalFilter(tab.value)}>{tab.label}</button>)}
  </nav>
  {!loading&&!readError&&projection.length>0&&<section className="mrp-summary" aria-label="Projeção transacional de materiais"><strong>Previsão transacional</strong><span>{projection.length} SKUs · {projection.filter(x=>x.netReplenishmentMilli>0).length} exigem reposição considerando as OS</span><div>{projection.filter(x=>x.netReplenishmentMilli>0).slice(0,8).map(x=><p key={x.materialId}><button className="text-button" onClick={()=>onMaterial(x.materialId)}>{items.find(r=>r.materialId===x.materialId)?.sku??x.materialId.slice(0,8)}</button> · Demanda OS {quantity(x.openOsDemandMilli)} · Reservado {quantity(x.reservedMilli)} · PO prevista {quantity(x.approvedPoForecastMilli)} · Repor {quantity(x.netReplenishmentMilli)}</p>)}</div><small>Valores em unidades físicas; compras apenas previstas não liberam ATP.</small></section>}
  {notice && <div className="notice"><Check size={15}/><span>{notice}</span><button aria-label="Fechar aviso" onClick={() => setNotice('')}><X size={14}/></button></div>}
  {error && <div className="form-error" role="alert"><TriangleAlert size={16}/> {error}</div>}
  {!loading && items.length > 0 && <div className="mrp-filter-bar"><label><Search size={15}/><span className="sr-only">Buscar material</span><input value={query} onChange={event => setQuery(event.target.value)} placeholder="Buscar material por código ou descrição" /></label><select aria-label="Filtrar situação da recomendação" value={approvalFilter} onChange={event => setApprovalFilter(event.target.value as typeof approvalFilter)}><option value="all">Todas as decisões</option><option value="draft">Aguardando aprovação</option><option value="approved">Aprovadas</option><option value="rejected">Rejeitadas</option><option value="converted">Pedido criado</option></select><span>{visibleItems.length} de {items.length} recomendações</span></div>}
  {loading ? <div className="mrp-empty">Consultando planejamento persistido…</div>
   : readError ? <div className="mrp-empty" role="alert">A carteira MRP não pôde ser confirmada. Não é possível declarar estoque ou recomendações vazios.</div>
   : !items.length ? <div className="mrp-empty"><Package size={22}/><span>Não há recomendações. Execute o planejamento para avaliar o estoque.</span></div>
   : <div className="mrp-list">
     <div className="mrp-list-head"><span>Material</span><span>Disponível</span><span>Mínimo</span><span>Reposição</span><span>Decisão e ações</span></div>
     {visibleItems.map(rec => <div className="mrp-list-row" key={rec.recommendationId}>
      <div className="mrp-material-name"><button className="text-button" onClick={() => onMaterial(rec.materialId)}>
       <Package size={16}/><span><strong>{rec.sku}</strong><small>{rec.name}</small></span></button></div>
      <span>{quantity(rec.available)} {rec.unit}</span>
      <span>{quantity(rec.minimum)} {rec.unit}</span>
      <strong>{quantity(rec.netRequirement)} {rec.unit}</strong>
      <div className="mrp-row-actions">
       <BusinessStatus status={rec.approvalStatus==='draft'?'draft':rec.approvalStatus==='approved'?'approved':rec.approvalStatus==='converted'?'completed':'cancelled'} label={statusText[rec.approvalStatus]} />
       {rec.approvalStatus === 'draft' && <>
        <button className="secondary" disabled={busy} onClick={() => void decide(rec, 'approve')}>Aprovar</button>
        <button className="text-button" disabled={busy} onClick={() => void decide(rec, 'reject')}>Rejeitar</button>
       </>}
       {rec.approvalStatus === 'approved' && <>
        <button className="primary" disabled={busy} onClick={() => void openConversion(rec)}><ShoppingCart size={14}/> Criar pedido</button>
        <button className="secondary" disabled={busy} onClick={()=>{setRevoking(rec);setRevokeReason('');}}>Revogar aprovação</button>
       </>}
       {rec.approvalStatus === 'converted' && rec.purchaseOrderId && <button className="text-button" onClick={() => onPurchaseOrder?.(rec.purchaseOrderId!)}>Abrir compra <ArrowRight size={14}/></button>}
      </div>
     </div>)}
     </div>}
  {!loading && items.length > 0 && !visibleItems.length && <div className="mrp-empty"><Package size={22}/><span>Nenhuma recomendação corresponde ao filtro atual.</span></div>}
  {revoking&&<form className="mrp-conversion" onSubmit={event=>void revokeApproval(event)}>
   <h3>Revogar aprovação do material {revoking.sku}</h3>
   <p>Esta decisão é registrada no histórico. A recomendação não poderá gerar compra e uma nova rodada MRP poderá recalcular o saldo.</p>
   <label>Justificativa obrigatória
    <textarea required minLength={8} maxLength={1000} value={revokeReason}
     onChange={event=>setRevokeReason(event.target.value)} placeholder="Ex.: demanda da OS atualizada após nova entrada física"/>
   </label>
   <div className="mrp-actions">
    <button type="button" className="secondary" disabled={busy} onClick={()=>setRevoking(null)}>Cancelar</button>
    <button type="submit" className="primary" disabled={busy||revokeReason.trim().length<8}>Revogar aprovação e permitir replanejamento</button>
   </div>
  </form>}
  {converting && <form className="mrp-conversion" onSubmit={e => void convert(e)}>
   <div><span className="eyebrow">CONVERSÃO AUTORIZADA · COMPRAS</span>
    <h3>Novo pedido: {converting.sku}</h3>
    <p>Quantidade: {quantity(converting.netRequirement)} {converting.unit}. O pedido será registrado como rascunho para aprovação em Compras.</p></div>
   <label>Fornecedor ativo
    <select name="supplierId" required defaultValue="">
     <option value="" disabled>Selecione um fornecedor</option>
     {suppliers.map(s => <option value={s.id} key={s.id}>{s.legalName}</option>)}
    </select></label>
   <label>Referência do pedido
    <input name="reference" minLength={3} maxLength={80} required defaultValue={`MRP-${converting.recommendationId.slice(0,8).toUpperCase()}`}/></label>
   <label>Data prevista de entrega
    <input name="expectedOn" type="date" required/></label>
   <label>Preço unitário (R$)
    <input name="unitPrice" type="text" inputMode="decimal" placeholder="0,00" required/></label>
   {!suppliers.length && <p role="alert">Cadastre um fornecedor ativo no Centro de Compras antes de continuar.</p>}
   <div className="mrp-actions">
    <button className="secondary" type="button" disabled={busy} onClick={() => setConverting(null)}>Cancelar</button>
    <button className="primary" type="submit" disabled={busy || !suppliers.length}>Registrar pedido em rascunho</button>
   </div>
  </form>}
 </section>;
}
