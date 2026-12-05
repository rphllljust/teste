"use client";

import { useCallback, useEffect, useMemo, useState, useRef, type FormEvent } from "react";
import { CalendarDays, ChevronLeft, ChevronRight, HardHat, RefreshCw, Search, Truck, Plus, X, AlertTriangle } from "lucide-react";
import { EnterprisePageHeader, LoadingState, EmptyState } from "./components/enterprise/EnterprisePrimitives";
import {loadEveryEnterprisePage} from "../lib/api/enterprise-client-pagination";
import {indexAllocationsByResource} from "../lib/ui/allocation-resource-index";
import {readApiJson} from "../lib/api/client-response";
import {verifyAllocationPage} from "../lib/ui/allocation-page-guard";
import {verifyResourceReceipt} from "../lib/ui/enterprise-command-receipt";
import {createEnterpriseReadScope} from "../lib/api/enterprise-read-scope";

type Professional={id:string;name:string;registration:string;specialty:string;department:string;status:string};
type Asset={id:string;code:string;name:string;kind:string;location:string|null;status:string};
type Order={id:string;title:string;client:string;category:string;status:string;due_date:string|null};
type Allocation={id:string;orderId:string;resourceType:"professional"|"asset";resourceId:string;startsAt:string;endsAt:string;status:"active"|"released";rowVersion:number;orderTitle:string;orderClient:string;orderStatus:string;resourceName:string;resourceReference:string|null};
type Resources={id:string;type:"professional"|"asset";name:string;reference:string;detail:string;status:string};
type Props={onOpenOrder:(id:string)=>void;onNavigate:(module:string)=>void};
type Loadable={items?:Professional[]|Asset[];orders?:Order[];error?:string};
type AllocationResult={items:Allocation[];limited:boolean;source:string;pageInfo:{page:number;pageSize:number;total:number;hasMore:boolean}};
type Availability={ready:boolean;findings:Array<{code:string;ok:boolean;detail:string}>;conflicts:Array<{allocationId:string;orderTitle:string;startsAt:string;endsAt:string}>;caution:string};
const DAY=86400000;
const allowedOrder=new Set(["planned","authorized","executing"]);
const labelByStatus:Record<string,string>={draft:"Rascunho",prepared:"Preparada",planned:"Planejada",authorized:"Autorizada",executing:"Em execução",completed:"Concluída",cancelled:"Cancelada"};
const monday=(date:Date)=>{
 const value=new Date(Date.UTC(date.getUTCFullYear(),date.getUTCMonth(),date.getUTCDate()));
 value.setUTCDate(value.getUTCDate()-(value.getUTCDay()+6)%7);
 return value;
};
const isoDay=(date:Date)=>date.toISOString().slice(0,10);
/** Use the operator's local civil date only when selecting the current week. */
const currentWeek=()=>{
 const today=new Date();
 return monday(new Date(Date.UTC(today.getFullYear(),today.getMonth(),today.getDate())));
};
const dayLabel=(date:Date)=>new Intl.DateTimeFormat("pt-BR",{weekday:"short",day:"2-digit",month:"short",timeZone:"UTC"}).format(date);
const scheduleLabel=(date:string)=>new Intl.DateTimeFormat("pt-BR",{dateStyle:"short",timeStyle:"short"}).format(new Date(date));
const localizedDateTime=(date:Date)=>{
 const pad=(n:number)=>String(n).padStart(2,"0");
 return date.getFullYear()+"-"+pad(date.getMonth()+1)+"-"+pad(date.getDate())+"T"+pad(date.getHours())+":"+pad(date.getMinutes());
};

export default function ResourcePlanningBoard({onOpenOrder,onNavigate}:Props){
 const [people,setPeople]=useState<Professional[]>([]);
 const [assets,setAssets]=useState<Asset[]>([]);
 const [orders,setOrders]=useState<Order[]>([]);
 const [allocations,setAllocations]=useState<Allocation[]>([]);
 const [resourceQuery,setResourceQuery]=useState("");
 const [typeFilter,setTypeFilter]=useState<"all"|"professional"|"asset">("all");
 const [week,setWeek]=useState(currentWeek);
 const [loading,setLoading]=useState(true);
 const [readSucceeded,setReadSucceeded]=useState(false);
 const [saving,setSaving]=useState(false);
 const [error,setError]=useState("");
 const [notice,setNotice]=useState("");
 const [limited,setLimited]=useState(false);
 const [allocationPage,setAllocationPage]=useState(1);
 const [allocationInfo,setAllocationInfo]=useState({page:1,pageSize:500,total:0,hasMore:false});
 const [creating,setCreating]=useState(false);
 const [checking,setChecking]=useState(false);
 const [availability,setAvailability]=useState<Availability|null>(null);
 const readScope=useRef(createEnterpriseReadScope());
 const allocationAttempt=useRef<{signature:string;id:string}|null>(null);
 const releaseAttempt=useRef(new Map<string,string>());
 useEffect(()=>()=>readScope.current.cancel(),[]);
 const [resourceId,setResourceId]=useState("");
 const [orderId,setOrderId]=useState("");
 const [startTime,setStartTime]=useState(()=>localizedDateTime(new Date()));
 const [endTime,setEndTime]=useState(()=>localizedDateTime(new Date(Date.now()+60*60*1000)));
 const days=useMemo(()=>Array.from({length:7},(_,n)=>new Date(week.valueOf()+DAY*n)),[week]);
 const from=isoDay(week);
 const to=isoDay(new Date(week.valueOf()+DAY*7));
 const load=useCallback(async(signal?:AbortSignal)=>{
  const controller=readScope.current.begin();
  if(signal?.aborted)controller.abort();
  else signal?.addEventListener('abort',()=>controller.abort(),{once:true});
  if(controller.signal.aborted)return;
  setLoading(true);setReadSucceeded(false);setError("");setAllocations([]);setLimited(false);
  setPeople([]);setAssets([]);setOrders([]);
  try{
   const range=new URLSearchParams({from,to,resourceType:"all",status:"active",page:String(allocationPage)});
   const [professionals,equipment,allOrders,allocationsResponse]=await Promise.all([
    loadEveryEnterprisePage<Professional>('/api/professionals',controller.signal),
    loadEveryEnterprisePage<Asset>('/api/assets',controller.signal),
    loadEveryEnterprisePage<Order>('/api/orders?sort=dueDate.asc&view=Todas%20as%20ordens',controller.signal),
    fetch('/api/resources/allocations?'+range,{signal:controller.signal,credentials:'same-origin'}),
   ]);
   const allocationsData=await readApiJson<AllocationResult>(allocationsResponse,'Alocações indisponíveis.');
   verifyAllocationPage(allocationsData,allocationPage);
   if(readScope.current.isCurrent(controller)){
    setPeople(professionals);setAssets(equipment);setOrders(allOrders);
    setAllocations(allocationsData.items);setAllocationInfo(allocationsData.pageInfo);
    setLimited(allocationsData.pageInfo.hasMore||allocationPage>1);
    setReadSucceeded(true);
   }
  }catch(cause){if(readScope.current.isCurrent(controller)){
   setPeople([]);setAssets([]);setOrders([]);setAllocations([]);
   setAllocationInfo({page:allocationPage,pageSize:500,total:0,hasMore:false});
   setReadSucceeded(false);
   setError(cause instanceof Error?cause.message:"Planejamento indisponível.");
  }}
  finally{if(readScope.current.isCurrent(controller))setLoading(false);}
 },[from,to,allocationPage]);
 useEffect(()=>{const abort=new AbortController();const timer=setTimeout(()=>void load(abort.signal),0);return()=>{clearTimeout(timer);abort.abort();};},[load]);
 const resources=useMemo<Resources[]>(()=>[
  ...people.map(p=>({id:p.id,type:"professional" as const,name:p.name,reference:p.registration,detail:p.specialty+" · "+p.department,status:p.status})),
  ...assets.map(a=>({id:a.id,type:"asset" as const,name:a.name,reference:a.code,detail:a.kind+(a.location?" · "+a.location:""),status:a.status})),
 ],[people,assets]);
 const visible=useMemo(()=>resources.filter(r=>(typeFilter==="all"||r.type===typeFilter)&&
   (r.name+" "+r.reference+" "+r.detail).toLocaleLowerCase("pt-BR").includes(resourceQuery.trim().toLocaleLowerCase("pt-BR"))),[resources,typeFilter,resourceQuery]);
 const openOrders=useMemo(()=>orders.filter(o=>allowedOrder.has(o.status.toLowerCase())),[orders]);
 const allocatedResources=new Set(allocations.map(a=>a.resourceType+":"+a.resourceId));
 const mapped=useMemo(()=>indexAllocationsByResource(allocations),[allocations]);
 const activeResources=resources.filter(r=>r.status==="active");
 const eligibleResources=activeResources.filter(r=>r.type+":"+r.id===resourceId);
 const selectedResource=eligibleResources[0];
 // Empty arrays are authoritative only after every protected API returned successfully.
 const consultationReady=!loading&&readSucceeded;
 const countLabel=(count:number)=>consultationReady?count.toLocaleString("pt-BR"):"—";
 async function checkAvailability(){
  if(!selectedResource||!openOrders.some(order=>order.id===orderId))
   throw new Error("Selecione recurso ativo e OS elegível.");
  const start=new Date(startTime),end=new Date(endTime);
  if(!Number.isFinite(start.valueOf())||!Number.isFinite(end.valueOf())||end<=start)
   throw new Error("Informe uma janela válida.");
  const candidate={orderId,resourceType:selectedResource.type,resourceId:selectedResource.id,
   startsAt:start.toISOString(),endsAt:end.toISOString()};
  const r=await fetch("/api/resources/allocations/preflight",{method:"POST",credentials:"same-origin",
   headers:{"content-type":"application/json"},body:JSON.stringify(candidate)});
  const detail=await readApiJson<Availability>(r,'Consulta de disponibilidade recusada.');
  if(typeof detail.ready!=='boolean'||!Array.isArray(detail.findings)||
   !Array.isArray(detail.conflicts))throw Error('Pré-validação incompleta.');
  setAvailability(detail);
  return {candidate,detail};
 }
 async function previewAvailability(){
  if(checking||saving)return;
  setChecking(true);setError("");setAvailability(null);
  try{await checkAvailability();}
  catch(cause){setError(cause instanceof Error?cause.message:"Falha de consulta.");}
  finally{setChecking(false);}
 }
 async function commit(event:FormEvent<HTMLFormElement>){
  event.preventDefault();
  if(saving||checking)return;
  setSaving(true);setError("");setNotice("");
  try{
   const {candidate,detail}=await checkAvailability();
   if(!detail.ready)throw new Error(detail.findings.filter(x=>!x.ok).map(x=>x.detail).join(" "));
   const signature=JSON.stringify(candidate);
   if(allocationAttempt.current?.signature!==signature)
    allocationAttempt.current={signature,id:crypto.randomUUID()};
   const attemptId=allocationAttempt.current.id;
   const r=await fetch("/api/resources/allocations",{method:"POST",credentials:"same-origin",
    headers:{"content-type":"application/json"},
    body:JSON.stringify({id:attemptId,...candidate}),
   });
   const payload=await readApiJson<unknown>(r,'Alocação não confirmada.');
   verifyResourceReceipt(payload,attemptId);
   allocationAttempt.current=null;
   setNotice("Recurso alocado e confirmado pelo servidor. A agenda foi atualizada.");
   setCreating(false);
   setAvailability(null);
   await load();
  }catch(cause){setError(cause instanceof Error?cause.message:"Não foi possível alocar o recurso.");}
  finally{setSaving(false);}
 }
 async function release(a:Allocation){
  if(saving||!window.confirm("Liberar esta alocação? A alteração ficará registrada no histórico empresarial."))return;
  setSaving(true);setError("");setNotice("");
  try{
   const identity=a.id+':'+a.rowVersion;
   if(!releaseAttempt.current.has(identity))releaseAttempt.current.set(identity,crypto.randomUUID());
   const r=await fetch("/api/resources/allocations/"+encodeURIComponent(a.id)+"/commands",{
    method:"POST",credentials:"same-origin",headers:{"content-type":"application/json"},
    body:JSON.stringify({key:releaseAttempt.current.get(identity),version:a.rowVersion,command:"release"}),
   });
   const data=await readApiJson<unknown>(r,'Liberação não confirmada.');
   verifyResourceReceipt(data,a.id);
   releaseAttempt.current.delete(identity);
   setNotice("Alocação liberada por comando confirmado. Agenda atualizada.");
   await load();
  }catch(cause){setError(cause instanceof Error?cause.message:"Comando indisponível.");}
  finally{setSaving(false);}
 }
 return <section className="erp-experience-page planning-board enterprise-scheduling-workspace" aria-label="Planejamento empresarial de recursos">
  <EnterprisePageHeader eyebrow="OPERAÇÕES · RECURSOS E CAPACIDADE" breadcrumb="Recursos e logística / Planejamento"
   title="Planejamento de recursos" description="Agenda semanal de alocações persistidas, recursos cadastrados e OS autorizadas. Alterações validadas no servidor."
   actions={<>
    <button type="button" className="secondary" onClick={()=>void load()} disabled={loading||saving}><RefreshCw size={16}/> Atualizar</button>
    <button type="button" className="primary" onClick={()=>{setCreating(true);setError("");}} disabled={loading||saving||activeResources.length===0||openOrders.length===0}>
      <Plus size={16}/> Nova alocação
    </button>
   </>}/>
  <section className="planning-summary" aria-label="Indicadores de capacidade cadastrada" aria-busy={loading}>
   <div><small>Recursos cadastrados</small><strong aria-label={consultationReady?undefined:"Consulta não concluída"}>{countLabel(resources.length)}</strong><span>{consultationReady?"Profissionais e ativos autorizados":"Consulta não concluída"}</span></div>
   <div><small>Recursos ativos</small><strong aria-label={consultationReady?undefined:"Consulta não concluída"}>{countLabel(activeResources.length)}</strong><span>{consultationReady?"Sem inferir turnos disponíveis":"Consulta não concluída"}</span></div>
   <div><small>Com alocação</small><strong aria-label={consultationReady?undefined:"Consulta não concluída"}>{countLabel(allocatedResources.size)}</strong><span>{consultationReady?"Vínculos na página consultada":"Consulta não concluída"}</span></div>
   <div><small>OS elegíveis</small><strong aria-label={consultationReady?undefined:"Consulta não concluída"}>{countLabel(openOrders.length)}</strong><span>{consultationReady?"Estados permitidos pelo servidor":"Consulta não concluída"}</span></div>
  </section>
  <nav className="planning-reference-tabs" aria-label="Seções do planejamento">
   <a href="#planning-calendar">Agenda semanal</a>{consultationReady&&<><a href="#planning-allocations">Alocações confirmadas</a><a href="#planning-orders">Ordens elegíveis</a></>}
  </nav>
  <div className="planning-ledger-note" role="note">
   <CalendarDays size={17}/><span>Alocações exibidas são registros reais do PostgreSQL. Um recurso sem agendamento não representa disponibilidade contratual confirmada.</span>
  </div>
  {consultationReady && (activeResources.length===0 || openOrders.length===0) && <section className="planning-preflight" role="note">
    <div><strong>{activeResources.length===0?"Cadastre capacidade antes de programar":"Cadastre ou autorize uma OS para alocar"}</strong>
      <p>{activeResources.length===0?"Não existem profissionais ou ativos ativos nesta consulta. As alocações só podem ser registradas para recursos autorizados.":"As alocações exigem uma OS planejada, autorizada ou em execução. Consulte a fila de ordens antes de programar."}</p>
    </div>
    <div className="planning-preflight-actions">
      {activeResources.length===0&&<>
        <button type="button" className="secondary" onClick={()=>onNavigate("Profissionais")}>Abrir profissionais</button>
        <button type="button" className="secondary" onClick={()=>onNavigate("Frota e ativos")}>Abrir frota e ativos</button>
      </>}
      {openOrders.length===0&&<button type="button" className="secondary" onClick={()=>onNavigate("Ordens de serviço")}>Abrir ordens de serviço</button>}
    </div>
  </section>}
  {error&&<section className="planning-access-notice" role="alert" aria-label={consultationReady?"Comando não concluído":"Consulta de recursos não concluída"}><div><span className="planning-access-label">{consultationReady?"OPERAÇÃO NÃO CONCLUÍDA":"CONSULTA AUTORIZADA"}</span><strong>{consultationReady?"Comando não concluído":"Não foi possível consultar a capacidade"}</strong><p>{error}</p></div>{!consultationReady&&<button type="button" className="secondary" onClick={()=>void load()} disabled={loading}>Tentar novamente</button>}</section>}
  {notice&&<p className="planning-notice" role="status">{notice}</p>}
  
  <section id="planning-calendar" className="planning-calendar-panel" aria-label="Agenda semanal de alocações">
   <header className="planning-calendar-head">
    <div><span className="eyebrow">AGENDA / ALOCAÇÃO PERSISTIDA</span><h2>Programação semanal</h2>
     <p>{dayLabel(days[0])} a {dayLabel(days[6])} · visão da organização autenticada</p></div>
    <div className="planning-week-actions">
     <button type="button" className="secondary" onClick={()=>{setAllocationPage(1);setWeek(w=>new Date(w.valueOf()-DAY*7));}} aria-label="Semana anterior"><ChevronLeft size={17}/></button>
     <button type="button" className="secondary" onClick={()=>{setAllocationPage(1);setWeek(currentWeek());}}>Semana atual</button>
     <button type="button" className="secondary" onClick={()=>{setAllocationPage(1);setWeek(w=>new Date(w.valueOf()+DAY*7));}} aria-label="Próxima semana"><ChevronRight size={17}/></button>
    </div>
   </header>
   <div className="planning-filters">
    <label><Search size={16}/><input value={resourceQuery} onChange={event=>setResourceQuery(event.target.value)}
      aria-label="Buscar recurso na agenda" placeholder="Profissional, ativo, registro ou especialidade"/></label>
    <select value={typeFilter} onChange={event=>setTypeFilter(event.target.value as typeof typeFilter)} aria-label="Tipo de recurso na agenda">
     <option value="all">Todos os recursos</option><option value="professional">Profissionais</option><option value="asset">Frota e ativos</option>
    </select>
    <span role="status">{consultationReady?visible.length.toLocaleString("pt-BR"):"—"} recurso(s)</span>
   </div>
   {limited&&<p className="planning-limited" role="alert"><AlertTriangle size={16}/> Agenda parcial: página {allocationPage} de {Math.max(1,Math.ceil(allocationInfo.total/500))} na semana. Não presuma disponibilidade sem consultar o servidor.</p>}
   {loading?<LoadingState label="Lendo alocações e recursos reais…"/>:!consultationReady?<div className="planning-calendar-unavailable" role="status">A agenda depende de uma consulta autenticada. Nenhum recurso foi considerado disponível.</div>:visible.length===0?<EmptyState
     title="Nenhum recurso encontrado" description="Cadastre profissionais ou ativos no contexto autenticado para habilitar alocações. A agenda não cria capacidade fictícia."/>:
    <div className="planning-timeline-scroll" role="region" tabIndex={0} aria-label="Grade semanal por recurso">
     <div className="planning-timeline" role="table" aria-label="Agenda de alocações confirmadas">
      <div role="row" className="planning-timeline-row planning-timeline-header">
       <div role="columnheader" className="planning-resource-head">Recurso / Situação</div>
       {days.map(d=><div role="columnheader" key={isoDay(d)}>{dayLabel(d)}</div>)}
      </div>
      {visible.map(resource=><div role="row" key={resource.type+":"+resource.id} className="planning-timeline-row">
       <div role="rowheader" className="planning-resource-title">
        {resource.type==="professional"?<HardHat size={16}/>:<Truck size={16}/>}
        <div><strong>{resource.name}</strong><small>{resource.reference} · {resource.status==="active"?"Ativo":resource.status==="maintenance"?"Em manutenção":"Inativo"}</small>
        <small>{resource.detail}</small></div>
       </div>
       {days.map(d=>{
        const start=d.valueOf(),end=start+DAY;
        const matched=(mapped.get(resource.type+":"+resource.id)??[]).filter(a=>Date.parse(a.startsAt)<end&&Date.parse(a.endsAt)>start);
        return <div role="cell" className="planning-day-cell" key={isoDay(d)}>
         {matched.map(a=><button type="button" key={a.id} className="planning-booking"
           title={a.orderTitle+" · "+scheduleLabel(a.startsAt)+" a "+scheduleLabel(a.endsAt)}
           aria-label={"Abrir OS "+a.orderTitle+" alocada ao recurso "+resource.name}
           onClick={()=>onOpenOrder(a.orderId)}>
           <span>{a.orderTitle}</span><small>{new Date(a.startsAt).toLocaleTimeString("pt-BR",{hour:"2-digit",minute:"2-digit"})}</small>
          </button>)}
        </div>;
       })}
      </div>)}
     </div>
    </div>}
  </section>
  {consultationReady&&<section className="planning-transactions-grid" aria-label="Comandos e alocações da agenda">
   <div id="planning-allocations" className="planning-transactions-panel">
    <header><h2>Alocações confirmadas · página {allocationPage}</h2><small>{allocations.length} nesta página de {allocationInfo.total} no período · fonte PostgreSQL</small></header>
    <nav className="pagination" aria-label="Páginas de alocações da semana">
     <button type="button" className="secondary" disabled={loading||saving||allocationPage<=1}
      onClick={()=>setAllocationPage(p=>Math.max(1,p-1))}>Alocações anteriores</button>
     <span role="status">Página {allocationPage} · {allocationInfo.total} registros na semana</span>
     <button type="button" className="secondary" disabled={loading||saving||!allocationInfo.hasMore}
      onClick={()=>setAllocationPage(p=>p+1)}>Próximas alocações</button>
    </nav>
    {allocations.length===0?<EmptyState title={allocationInfo.total===0?"Sem alocações registradas nesta semana":"Nenhuma alocação na página atual"} description="Consulte outras páginas ou programe uma OS elegível."/>:
    <div className="planning-allocations-list">{allocations.map(a=><div className="planning-allocation-item" key={a.id}>
      <div><strong>{a.resourceName}</strong><small>{a.orderTitle} · {scheduleLabel(a.startsAt)} — {scheduleLabel(a.endsAt)}</small></div>
      <div className="planning-allocation-actions">
       <button type="button" className="secondary" onClick={()=>onOpenOrder(a.orderId)}>Abrir OS</button>
       <button type="button" className="secondary" disabled={saving} onClick={()=>void release(a)}>Liberar</button>
      </div>
     </div>)}</div>}
   </div>
   <aside id="planning-orders" className="planning-transactions-panel" aria-label="Ordens que podem receber alocação">
    <header><h2>Ordens elegíveis à alocação</h2><small>{openOrders.length} OS consultadas</small></header>
    {openOrders.length>10&&<p className="enterprise-muted">Exibindo as primeiras 10 de {openOrders.length} OS elegíveis; o seletor do formulário permite consultar as demais.</p>}
    {openOrders.length?openOrders.slice(0,10).map(order=><button type="button" className="planning-order-card" key={order.id} onClick={()=>onOpenOrder(order.id)}>
      <span><strong>{order.title}</strong><small>{order.client}</small></span>
      <span><small>{labelByStatus[order.status.toLowerCase()]??order.status}</small></span>
     </button>):<EmptyState title="Nenhuma OS elegível" description="Apenas OS planejadas, autorizadas ou em execução admitem alocação."/>}
   </aside>
  </section>}
  {creating&&<div className="overlay planning-modal-overlay" onClick={()=>setCreating(false)}>
   <section role="dialog" aria-modal="true" aria-label="Nova alocação de recurso" className="planning-allocation-dialog" onClick={event=>event.stopPropagation()}>
    <header><h2>Registrar alocação de recurso</h2><button className="icon-button" type="button" onClick={()=>setCreating(false)} aria-label="Fechar formulário"><X size={20}/></button></header>
    <p>Verifique o período antes de confirmar. A reserva só ocorre após validação transacional final no PostgreSQL. Conflitos retornam HTTP 409, sem criar reserva.</p>
    <form onSubmit={event=>void commit(event)}>
     <label>Recurso ativo<select required value={resourceId} disabled={saving||checking} onChange={event=>{setResourceId(event.target.value);setAvailability(null);}}>
       <option value="">Selecione</option>{activeResources.map(r=><option key={r.type+":"+r.id} value={r.type+":"+r.id}>{r.name} · {r.type==="professional"?"Profissional":"Ativo"} · {r.reference}</option>)}
      </select></label>
     <label>OS com transição autorizada<select required value={orderId} disabled={saving||checking} onChange={event=>{setOrderId(event.target.value);setAvailability(null);}}>
       <option value="">Selecione a OS</option>{openOrders.map(o=><option key={o.id} value={o.id}>{o.title} · {o.client}</option>)}
      </select></label>
     <div className="planning-time-fields">
      <label>Início<input required type="datetime-local" value={startTime} disabled={saving||checking} onChange={event=>{setStartTime(event.target.value);setAvailability(null);}}/></label>
      <label>Fim<input required type="datetime-local" min={startTime} value={endTime} disabled={saving||checking} onChange={event=>{setEndTime(event.target.value);setAvailability(null);}}/></label>
     </div>
     {availability&&<div className="planning-preflight" role={availability.ready?"status":"alert"}>
      <strong>{availability.ready?"Janela livre na consulta":"Alocação bloqueada"}</strong>
      {availability.findings.filter(x=>!x.ok).map(x=><p key={x.code}>{x.detail}</p>)}
      {availability.conflicts.map(x=><p key={x.allocationId}>{x.orderTitle} · {scheduleLabel(x.startsAt)} a {scheduleLabel(x.endsAt)}</p>)}
      <small>{availability.caution}</small>
     </div>}
     <div className="planning-dialog-actions"><button type="button" className="secondary" onClick={()=>setCreating(false)}>Cancelar</button>
      <button type="button" className="secondary" disabled={saving||checking} onClick={()=>void previewAvailability()}>{checking?"Verificando…":"Verificar disponibilidade"}</button>
      <button type="submit" className="primary" disabled={saving||checking}>{saving?"Registrando…":"Confirmar alocação"}</button></div>
    </form>
   </section>
  </div>}
 </section>;
}
