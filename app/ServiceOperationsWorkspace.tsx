'use client';

import {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {Activity, ArrowRight, CalendarDays, CheckCircle2, ClipboardList, Clock3, Plus, RefreshCw, Search, TriangleAlert} from 'lucide-react';
import { EnterprisePageHeader } from './components/enterprise/EnterprisePrimitives';
import { readApiJson } from '../lib/api/client-response';
import { formatCivilDatePTBR } from '../lib/ui/civil-date';


type Order={id:string;title:string;client:string;category:string;description:string;status:string;due_date:string|null;created_at:string;availableCommands?:{id:string;label:string;primary?:boolean}[];relations?:{measurements:number;invoices:number;receivables:number}};

const statusLabel:Record<string,string>={DRAFT:'Rascunho',PREPARED:'Preparada',IN_PROGRESS:'Em execução',COMPLETED:'Concluída',CANCELLED:'Cancelada'};

/** Keep the selected OS only while it belongs to the new server-authorized page. */
export function retainServiceOrderSelection(current:string,authorized:ReadonlyArray<{id:string}>):string{
 return current&&authorized.some(order=>order.id===current)?current:(authorized[0]?.id??'');
}
function ServiceOperationsWorkspaceView({onCreate,onOpen}:{onCreate:()=>void;onOpen:(id:string)=>void}){
 const [orders,setOrders]=useState<Order[]>([]),[selectedId,setSelectedId]=useState(''),[query,setQuery]=useState(''),[view,setView]=useState('Todas as ordens'),[category,setCategory]=useState('Todas as atividades'),[sort,setSort]=useState('createdAt.desc'),[loading,setLoading]=useState(true),[error,setError]=useState('');
 const [page,setPage]=useState(1),[pageInfo,setPageInfo]=useState<{page:number;limit:number;total:number;hasMore:boolean}|null>(null);
 const listRequest=useRef<AbortController|null>(null);
 const load=useCallback(async()=>{
  listRequest.current?.abort();
  const controller=new AbortController();
  listRequest.current=controller;
  setLoading(true);setError('');setOrders([]);setPageInfo(null);
  try{
   const r=await fetch('/api/orders?'+new URLSearchParams({
    q:query,page:String(page),pageSize:'50',sort,view,category,
   }),{cache:'no-store',signal:controller.signal});
   const d=await readApiJson<{orders?:Order[];pageInfo?:{page:number;limit:number;total:number;hasMore:boolean}}>(r,'Ordens indisponíveis.');
   if(controller.signal.aborted)return;
   if(!Array.isArray(d.orders)||!d.pageInfo||typeof d.pageInfo.hasMore!=='boolean'||
    !Number.isSafeInteger(d.pageInfo.total)||d.pageInfo.total<0)throw Error('Consulta de OS devolveu página inválida.');
   setOrders(d.orders);setPageInfo(d.pageInfo);
   setSelectedId(current=>retainServiceOrderSelection(current,d.orders!));
  }catch(e){if(!controller.signal.aborted){setError(e instanceof Error?e.message:'Ordens indisponíveis.');setOrders([]);setSelectedId('');setPageInfo(null);}}
  finally{if(!controller.signal.aborted)setLoading(false);}
 },[query,view,category,sort,page]);
 useEffect(()=>{const t=setTimeout(()=>void load(),160);return()=>{clearTimeout(t);listRequest.current?.abort();};},[load]);
 const selected=useMemo(()=>orders.find(o=>o.id===selectedId)??null,[orders,selectedId]);
 const groups=useMemo(()=>({priority:orders.filter(o=>o.status==='IN_PROGRESS'),attention:orders.filter(o=>['DRAFT','PREPARED'].includes(o.status)),closed:orders.filter(o=>['COMPLETED','CANCELLED'].includes(o.status))}),[orders]);
 const upcoming=useMemo(()=>orders.filter(o=>o.due_date&&!['COMPLETED','CANCELLED'].includes(o.status)).sort((a,b)=>a.due_date!.localeCompare(b.due_date!)).slice(0,5),[orders]);
 const formatDueDate=(value:string)=>formatCivilDatePTBR(value,{day:'2-digit',month:'short'});
 return <section className="service-operations" aria-label="Centro de operações de serviços">
  <EnterprisePageHeader eyebrow="OPERAÇÃO · ORDENS DE SERVIÇO" title="Centro de operações" description="Priorize execução, exceções e continuidade comercial a partir de uma única fila." actions={<div className="service-operations-actions"><button className="secondary" onClick={()=>void load()} disabled={loading}><RefreshCw size={16}/>Atualizar</button><button className="primary" onClick={onCreate}><Plus size={17}/>Nova ordem</button></div>} />
  <div className="service-operations-toolbar"><label className="search-input"><Search size={16}/><input aria-label="Buscar ordens de serviço" placeholder="Buscar por ordem, cliente ou atividade" value={query} onChange={e=>{setQuery(e.target.value);setPage(1);}}/></label><select aria-label="Visão operacional" value={view} onChange={e=>{setView(e.target.value);setPage(1);}}><option>Todas as ordens</option><option>Rascunhos</option><option>Em execução</option><option>Com data prevista</option><option>Concluídas sem medição</option></select><select aria-label="Categoria" value={category} onChange={e=>{setCategory(e.target.value);setPage(1);}}><option>Todas as atividades</option><option>Locação</option><option>Serviços</option><option>Transporte</option><option>Obra</option></select><select aria-label="Ordenação" value={sort} onChange={e=>{setSort(e.target.value);setPage(1);}}><option value="createdAt.desc">Mais recentes</option><option value="dueDate.asc">Próximo prazo</option><option value="title.asc">Título</option></select><span className="toolbar-count">{error?'Consulta indisponível':loading?'Consultando…':`${pageInfo?.total??0} ordens no filtro · ${orders.length} nesta página`}</span></div>
  <nav aria-label="Paginação das ordens de serviço" className="pagination">
   <button type="button" className="secondary" disabled={loading||!!error||page<=1} onClick={()=>setPage(p=>Math.max(1,p-1))}>OS anteriores</button>
   <span role="status">{error?'Resultado indisponível':loading?'Consultando página…':`Página ${page} de ${Math.max(1,Math.ceil((pageInfo?.total??0)/(pageInfo?.limit??50)))} · ${pageInfo?.total??0} ordens no filtro`}</span>
   <button type="button" className="secondary" disabled={loading||!!error||!pageInfo?.hasMore} onClick={()=>setPage(p=>p+1)}>Próximas OS</button>
  </nav>
  {error?<div className="empty" role="alert"><TriangleAlert size={22}/><h3>Fila indisponível</h3><p>{error}</p><button className="secondary" onClick={()=>void load()}>Tentar novamente</button></div>:loading?<div className="empty" role="status">Consultando ordens desta página…</div>:<><section className="service-agenda" aria-label="Agenda operacional"><div className="agenda-heading"><div><span className="section-label">AGENDA OPERACIONAL</span><h3>Próximos compromissos</h3><p>Datas previstas das ordens nesta página. Navegue por todas as páginas para consultar o conjunto completo.</p></div><button className="text-button" onClick={()=>{setView('Com data prevista');setPage(1);}}>Ver todas <ArrowRight size={14}/></button></div>{upcoming.length?<div className="agenda-list">{upcoming.map(order=><button className="agenda-item" key={order.id} onClick={()=>setSelectedId(order.id)}><time dateTime={order.due_date!}>{formatDueDate(order.due_date!)}</time><span><strong>{order.title}</strong><small>{order.client} · {statusLabel[order.status]??order.status}</small></span><ArrowRight size={15}/></button>)}</div>:<p className="queue-empty">Nenhuma ordem com data prevista no contexto atual.</p>}</section><div className="service-operations-grid">
   <aside className="service-queue" aria-label="Fila operacional"><div className="queue-heading"><span>FILA DE TRABALHO</span><small>{orders.length} nesta página · {pageInfo?.total??0} no filtro</small></div><section><h3><Activity size={15}/>Prioridade operacional</h3>{groups.priority.length?groups.priority.map(o=><button className={'queue-item '+(o.id===selectedId?'active':'')} key={o.id} onClick={()=>setSelectedId(o.id)}><span><strong>{o.title}</strong><small>{o.client}</small></span><em>{statusLabel[o.status]??o.status}</em></button>):<p className="queue-empty">Nenhuma ordem em execução.</p>}</section><section><h3><Clock3 size={15}/>Aguardando próxima ação</h3>{groups.attention.length?groups.attention.map(o=><button className={'queue-item '+(o.id===selectedId?'active':'')} key={o.id} onClick={()=>setSelectedId(o.id)}><span><strong>{o.title}</strong><small>{o.client}</small></span><em>{statusLabel[o.status]??o.status}</em></button>):<p className="queue-empty">Nenhuma pendência nesta fila.</p>}</section><section className="queue-muted"><h3><CheckCircle2 size={15}/>Histórico recente</h3><p>{groups.closed.length} ordens concluídas ou encerradas.</p></section></aside>
   <div className="service-object">{selected?<><header className="service-object-header"><div><span className="eyebrow">OBJETO DE NEGÓCIO · {selected.id.slice(0,8).toUpperCase()}</span><h3>{selected.title}</h3><p>{selected.client} · {selected.category}</p></div><span className={'status-pill status-'+selected.status.toLowerCase()}>{statusLabel[selected.status]??selected.status}</span></header><div className="service-progress" aria-label="Documentos vinculados informados pelo servidor"><span className="progress-step">Situação: {statusLabel[selected.status]??selected.status}</span><span className="progress-step">Medições: {selected.relations?.measurements??'—'}</span><span className="progress-step">Faturas: {selected.relations?.invoices??'—'}</span><span className="progress-step">Recebíveis: {selected.relations?.receivables??'—'}</span></div><div className="service-object-body"><article><span className="section-label">CONTEXTO DA ORDEM</span><p className="service-description">{selected.description||'Sem descrição operacional informada.'}</p><div className="object-facts"><div><small>Cliente</small><strong>{selected.client}</strong></div><div><small>Data prevista</small><strong>{selected.due_date?formatCivilDatePTBR(selected.due_date):'Não definida'}</strong></div><div><small>Registros vinculados</small><strong>{selected.relations?selected.relations.measurements+selected.relations.invoices+selected.relations.receivables:'—'}</strong></div></div></article><aside className="object-next"><span className="section-label">PRÓXIMA AÇÃO</span><h4>{selected.availableCommands?.[0]?.label??(selected.status==='COMPLETED'?'Revisar histórico':'Consultar continuidade')}</h4><p>A ação permanece condicionada ao estado real e às permissões do registro.</p><button className="primary" onClick={()=>onOpen(selected.id)}><ClipboardList size={16}/>Abrir objeto completo<ArrowRight size={16}/></button></aside></div><footer className="service-object-footer"><span><CalendarDays size={15}/>Criada em {new Intl.DateTimeFormat('pt-BR').format(new Date(selected.created_at))}</span><button className="text-button" onClick={()=>onOpen(selected.id)}>Ver histórico e vínculos</button></footer></>:<div className="empty"><ClipboardList size={28}/><h3>Selecione uma ordem</h3><p>A fila operacional mostra o contexto de cada trabalho.</p></div>}</div>
   <aside className="service-inspector"><span className="section-label">INSPEÇÃO CONTEXTUAL</span><h3>Continuidade empresarial</h3><p>Da ordem de serviço aos documentos financeiros, o contexto permanece conectado.</p><div className="inspector-item"><strong>Materiais e estoque</strong><small>Disponibilidade consultada no módulo de estoque.</small></div><div className="inspector-item"><strong>Compras relacionadas</strong><small>Pedidos de compra e recebimentos vinculados.</small></div><div className="inspector-item"><strong>Medições e faturamento</strong><small>{selected?.relations?.measurements??'—'} medições · {selected?.relations?.invoices??'—'} faturas.</small></div><div className="inspector-note"><TriangleAlert size={16}/><span>Exceções aparecem aqui quando o backend registrar uma pendência.</span></div></aside>
  </div></>}
 </section>;
}
export default function ServiceOperationsWorkspace(props:{onCreate:()=>void;onOpen:(id:string)=>void}){return <ServiceOperationsWorkspaceView {...props}/>;}
