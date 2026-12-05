'use client';

import {useEffect,useState} from 'react';
import {ArrowRight,RefreshCw,Search,Plus,ShieldAlert,CheckCircle2,CalendarDays,ChevronDown} from 'lucide-react';
import {moneyScaled} from '../lib/domain/orders';

type Queue='all'|'overdue'|'unmeasured'|'authorized';
type Order={
 id:string;title:string;client:string;category:string;status:string;dueDate:string|null;
 overdue:boolean;unmeasured:boolean;
 evidence:{measurements:number;invoices:number;executions:number};
};
type OperationsResponse={
 items:Order[];
 summary:{total:number;draft:number;executing:number;overdue:number;unmeasured:number;authorized:number};
 pageInfo:{page:number;pageSize:number;total:number;hasMore:boolean};
 source:'postgres_owner_scoped_operations';
 generatedAt:string;
};
type Finding={id:string;title:string;module:string;orderId:string|null;code:string;category:string;severity:'warning'|'critical'};
type ExceptionsResponse={
 items:Finding[];summary:{allOpen:number};pageInfo:{hasMore:boolean};
};
type FinanceMetric={metricId:string;value:string|null;count:number;status:string;authority:string};
type FinanceSnapshot={generatedAt:string;metrics:FinanceMetric[]};
type Props={
 navigate:(name:string,orderId?:string)=>void;
 onCreate:()=>void;
 onOpenOrder:(id:string)=>void;
 onShowAdvanced:()=>void;
};

const statuses:Record<string,string>={
 draft:'Rascunho',prepared:'Preparada',planned:'Planejada',authorized:'Autorizada',
 executing:'Em execução',in_progress:'Em execução',completed:'Concluída',cancelled:'Cancelada',
};
const fmt=new Intl.NumberFormat('pt-BR');
const counter=(value:number|undefined)=>value===undefined?'—':fmt.format(value);
const due=(value:string|null)=>{
 if(!value)return 'Sem prazo';
 const d=new Date(value+'T12:00:00Z');
 return Number.isNaN(d.getTime())?'Data não informada':
  new Intl.DateTimeFormat('pt-BR',{day:'2-digit',month:'2-digit',year:'numeric',timeZone:'UTC'}).format(d);
};

const stages=[
 {label:'OS autorizadas',key:'authorized'},
 {label:'Medições',key:'unmeasured'},
 {label:'Faturamento',key:null},
 {label:'Recebíveis',key:'receivables'},
 {label:'Baixas',key:null},
 {label:'Contabilizado',key:null},

] as const;
const categories: {label:string;key:Queue;count:'total'|'overdue'|'unmeasured'|'authorized'}[]=[
 {label:'Todas',key:'all',count:'total'},
 {label:'Em atraso',key:'overdue',count:'overdue'},
 {label:'Aguardando medição',key:'unmeasured',count:'unmeasured'},
 {label:'Autorizadas',key:'authorized',count:'authorized'},
];

export default function CisneReferenceHome({navigate,onCreate,onOpenOrder,onShowAdvanced}:Props){
 const [queue,setQueue]=useState<Queue>('all');
 const [term,setTerm]=useState('');
 const [query,setQuery]=useState('');
 const [page,setPage]=useState(1);
 const [revision,setRevision]=useState(0);
 const [data,setData]=useState<OperationsResponse|null>(null);
 const [loading,setLoading]=useState(true);
 const [error,setError]=useState('');
 const [exceptions,setExceptions]=useState<ExceptionsResponse|null>(null);
 const [exceptionsError,setExceptionsError]=useState('');
 const [exceptionsLoading,setExceptionsLoading]=useState(true);
 const [governanceOpen,setGovernanceOpen]=useState(false);
 const [finance,setFinance]=useState<FinanceSnapshot|null>(null);
 const [financeError,setFinanceError]=useState('');
 const [financeLoading,setFinanceLoading]=useState(true);
 useEffect(()=>{
  const controller=new AbortController();
  const timer=window.setTimeout(()=>{
   setFinanceLoading(true);setFinanceError('');
   void (async()=>{
    try{
     const response=await fetch('/api/finance/workspace',{credentials:'same-origin',cache:'no-store',signal:controller.signal});
     if(!response.ok)throw new Error('Saldos financeiros não puderam ser consultados neste contexto.');
     const payload=await response.json() as FinanceSnapshot;
     if(!Array.isArray(payload.metrics)||!payload.metrics.every(metric=>typeof metric.metricId==='string'))
      throw new Error('A posição financeira autorizada não pôde ser validada.');
     if(!controller.signal.aborted)setFinance(payload);
    }catch(cause){
     if(!controller.signal.aborted){
      setFinance(null);setFinanceError(cause instanceof Error?cause.message:'Posição financeira indisponível.');
     }
    }finally{if(!controller.signal.aborted)setFinanceLoading(false);}
   })();
  },0);
  return()=>{window.clearTimeout(timer);controller.abort();};
 },[revision]);
 const verifiedFinance=(id:string):FinanceMetric|null=>{
  const metric=finance?.metrics.find(item=>item.metricId===id);
  return metric?.status==='available'&&typeof metric.value==='string'&&/^\d+$/.test(metric.value)?metric:null;
 };
 const outstandingReceivables=verifiedFinance('receivables.outstanding');
 const overdueReceivables=verifiedFinance('receivables.overdue');
 const financialValue=(metric:FinanceMetric|null)=>metric?moneyScaled(metric.value):'—';
 const currentPeriod=new Intl.DateTimeFormat('pt-BR',{month:'short',year:'numeric'}).format(new Date());


 useEffect(()=>{
  const timer=window.setTimeout(()=>{setPage(1);setQuery(term.trim());},250);
  return()=>window.clearTimeout(timer);
 },[term]);
 useEffect(()=>{
  const abort=new AbortController();
  const timer=window.setTimeout(()=>{
   setLoading(true);setError('');
   void (async()=>{
   try{
    const params=new URLSearchParams({
     q:query,queue,category:'all',sort:'recent',page:String(page),pageSize:'8'
    });
    const response=await fetch('/api/enterprise/operations?'+params,{
     credentials:'same-origin',cache:'no-store',signal:abort.signal,
    });
    if(!response.ok)throw new Error('Não foi possível consultar a fila de ordens autorizadas.');
    const body=await response.json() as OperationsResponse;
    if(body.source!=='postgres_owner_scoped_operations'||!body.summary||!Array.isArray(body.items))
     throw new Error('A fonte operacional autenticada não foi confirmada.');
    if(!abort.signal.aborted)setData(body);
   }catch(cause){
    if(!abort.signal.aborted){setData(null);setError(cause instanceof Error?cause.message:'Consulta indisponível.');}
   }finally{if(!abort.signal.aborted)setLoading(false);}
   })();
  },0);
  return()=>{window.clearTimeout(timer);abort.abort();};
 },[query,queue,page,revision]);
 useEffect(()=>{
  if(!governanceOpen)return;
  const abort=new AbortController();
  const timer=window.setTimeout(()=>{
   setExceptionsLoading(true);setExceptionsError('');
   void (async()=>{
   try{
    const response=await fetch('/api/enterprise/exceptions?'+new URLSearchParams({category:'all',page:'1'}),{
     credentials:'same-origin',cache:'no-store',signal:abort.signal,
    });
    if(!response.ok)throw new Error('Pendências empresariais indisponíveis.');
    const body=await response.json() as ExceptionsResponse;
    if(!body.summary||!Array.isArray(body.items))throw new Error('Não foi possível validar a origem das pendências.');
    if(!abort.signal.aborted)setExceptions(body);
   }catch(cause){
    if(!abort.signal.aborted){setExceptions(null);setExceptionsError(cause instanceof Error?cause.message:'Consulta indisponível.');}
   }finally{if(!abort.signal.aborted)setExceptionsLoading(false);}
   })();
  },0);
  return()=>{window.clearTimeout(timer);abort.abort();};
 },[revision,governanceOpen]);

 const s=data?.summary;
 const kpis=[
  {label:'Carteira em execução',value:s?.executing===undefined?'—':counter(s.executing),detail:s?'Ordens em execução no contexto autenticado':'Aguardando consulta operacional',action:()=>navigate('Execução')},
  {label:'Aguardando medição',value:s?.unmeasured===undefined?'—':counter(s.unmeasured),detail:'Ordens concluídas com medição pendente',action:()=>{setQueue('unmeasured');setPage(1);}},
  {label:'Recebíveis vencidos',value:financialValue(overdueReceivables),detail:overdueReceivables?counter(overdueReceivables.count)+' títulos vencidos':financeLoading?'Consultando valores autorizados':financeError?'Posição financeira indisponível':'Sem saldo financeiro certificado',action:()=>navigate('Visão financeira')},
  {label:'Fechamento de '+currentPeriod,value:'—',detail:'Estado de fechamento não consolidado nesta tela',action:()=>navigate('Fechamentos')},

 ];

 return <section id="cisne-reference-home" aria-label="Visão operacional CISNE">
  <div className="page">
   <header className="hd">
    <div><h1>Visão operacional</h1>
     <p>Da ordem de serviço à contabilização: onde o dinheiro está parado e o que depende de você hoje.</p>
    </div>
    <div className="acts">
     <button type="button" className="btn cisne-period-command" onClick={()=>navigate('Fechamentos')} title="Abrir competências e fechamentos">
      <CalendarDays size={16}/> {currentPeriod}
     </button>
     <button type="button" className="btn p" onClick={onCreate}><Plus size={16}/>Nova ordem de serviço</button>
     <details className="cisne-overview-more">
      <summary className="btn" aria-label="Mais ações da visão operacional"><ChevronDown size={16}/> Mais ações</summary>
      <div className="cisne-overview-more-content">
       <button type="button" onClick={()=>{setRevision(value=>value+1);}}><RefreshCw size={15}/> Atualizar dados</button>
       <button type="button" aria-expanded={governanceOpen} aria-controls="cisne-reference-governance" onClick={()=>setGovernanceOpen(value=>!value)}>
        <ShieldAlert size={15}/>{governanceOpen?"Ocultar governança":"Exibir governança"}
       </button>
       <button type="button" onClick={onShowAdvanced}>Painéis empresariais <ArrowRight size={15}/></button>
      </div>
     </details>
    </div>
   </header>

   <section className="flow" aria-label="Ciclo da receita">
    <div className="flow-h"><h2>Ciclo da receita</h2>
     <span>{data?.generatedAt&&!error?'Consulta operacional · '+new Date(data.generatedAt).toLocaleString('pt-BR'):'Consulta operacional pendente'}</span>
    </div>
    <div className="stages">
     {stages.map(stage=><div className="st" key={stage.label}>
      <small>{stage.label}</small>
      <strong>{stage.key==='authorized'?counter(s?.authorized):
       stage.key==='unmeasured'?counter(s?.unmeasured):
       stage.key==='receivables'?financialValue(outstandingReceivables):'—'}</strong>
      <div className="bar" aria-hidden="true"><i style={{width:stage.key==='authorized'&&s&&s.total>0?Math.min(100,100*s.authorized/s.total)+'%':stage.key==='unmeasured'&&s&&s.total>0?Math.min(100,100*s.unmeasured/s.total)+'%':'0%'}}/></div>
      <em>{stage.key==='authorized'?(s?'Ordens autorizadas':'Aguardando consulta'):
       stage.key==='unmeasured'?(s?'Ordens com medição pendente':'Aguardando consulta'):
       stage.key==='receivables'?(outstandingReceivables?counter(outstandingReceivables.count)+' recebíveis em aberto':financeLoading?'Consultando recebíveis…':'Sem agregado financeiro disponível'):
       'Sem agregado financeiro disponível'}</em>
     </div>)}
    </div>
   </section>

   <section className="kpis" aria-label="Indicadores operacionais reais">
    {kpis.map(item=><button type="button" className="kpi" key={item.label} onClick={item.action}>
     <small>{item.label}</small><strong>{counter(item.value)}</strong><span>{item.detail}</span>
     <span className="kpi-foot" aria-label="Série histórica não consolidada nesta consulta">Sem série histórica verificada</span>
    </button>)}
   </section>

   <div className={"grid cisne-reference-grid"+(governanceOpen?" is-governance-open":"")}>
    <section className="card" aria-label="Lista de ordens de serviço">
     <h2>Ordens em andamento <span>{loading?'Consultando…':error?'Indisponível':data?counter(data.pageInfo.total)+' registros filtrados':''}</span></h2>
     <div className="tabs" role="tablist" aria-label="Situação das ordens">
      {categories.map(cat=><button role="tab" type="button" key={cat.key}
       aria-selected={queue===cat.key} className={queue===cat.key?'on':''}
       onClick={()=>{setQueue(cat.key);setPage(1);}}>
       {cat.label} <b>{counter(s?.[cat.count])}</b>
      </button>)}
     </div>
     <div className="tools">
      <label><Search size={16} aria-hidden="true"/>
       <input value={term} onChange={e=>setTerm(e.target.value)} type="search"
        placeholder="Filtrar por cliente, OS ou objeto" aria-label="Filtrar ordens por cliente, OS ou objeto"/>
      </label>
     </div>
     {error?<div className="empty" role="alert"><h3>Consulta não concluída</h3><p>{error}</p>
       <button type="button" className="btn" onClick={()=>setRevision(value=>value+1)}>Tentar novamente</button>
      </div>:
     <div className="tw"><table>
      <thead><tr>
       <th>Ordem</th><th>Cliente e objeto</th><th>Etapa</th>
       <th>Responsável</th><th>Prazo</th><th className="r">Valor</th><th>Situação</th>
      </tr></thead>
      <tbody>
       {!loading&&data?.items.map(o=><tr key={o.id} tabIndex={0} role="button"
        aria-label={'Abrir ordem '+o.title}
        onClick={()=>onOpenOrder(o.id)}
        onKeyDown={e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();onOpenOrder(o.id);}}}>
        <td><b>{o.id.slice(0,8).toUpperCase()}</b></td>
        <td>{o.client}<small>{o.title}</small></td>
        <td>{statuses[o.status]??o.status}</td>
        <td>—</td>
        <td>{due(o.dueDate)}</td>
        <td className="r">—</td>
        <td><span className={'pill '+(o.overdue?'er':o.unmeasured?'wa':o.status==='completed'?'ok':'in')}>
         {o.overdue?'Atrasada':o.unmeasured?'Medição pendente':statuses[o.status]??o.status}
        </span></td>
       </tr>)}
      </tbody>
     </table>
     {!loading&&data?.items.length===0&&<div className="empty">
      <h3>Nenhuma ordem encontrada</h3><p>Não há documentos para os filtros selecionados no contexto autenticado.</p>
     </div>}
     {loading&&<div className="empty" role="status">Consultando ordens autorizadas…</div>}
     </div>}
     <footer className="tf">
      <span>{data&&!error?'Exibindo '+data.items.length+' de '+data.pageInfo.total+' registros filtrados':'Dados vinculados ao usuário autenticado'}</span>
      <div className="cisne-reference-pagination">
       <button type="button" disabled={page===1||loading} onClick={()=>setPage(value=>Math.max(1,value-1))}>Anterior</button>
       <span>Página {page}</span>
       <button type="button" disabled={!data?.pageInfo.hasMore||loading} onClick={()=>setPage(value=>value+1)}>Próxima</button>
      </div>
     </footer>
    </section>
    {governanceOpen&&<aside id="cisne-reference-governance" className="card" aria-label="Fila de governança">
     <h2>Fila de governança <span>{exceptionsLoading?'Consultando…':exceptionsError?'Indisponível':exceptions?counter(exceptions.summary.allOpen)+' itens':'—'}</span></h2>
     {exceptionsError?<div className="q" role="alert"><ShieldAlert size={18}/><div>
      <b>Pendências não consultadas</b><small>{exceptionsError}</small></div></div>:
      exceptionsLoading?<div className="q" role="status"><RefreshCw size={18}/><div><small>Consultando pendências documentais…</small></div></div>:
      exceptions?.items.length?exceptions.items.slice(0,3).map(issue=><div className={'q'+(issue.severity==='critical'?' e':'')} key={issue.category+issue.code+issue.id}>
       <ShieldAlert size={18}/><div><b>{issue.title}</b>
        <small>{issue.module}</small>
        <button type="button" className="btn" onClick={()=>issue.orderId?onOpenOrder(issue.orderId):navigate(issue.module)}>
         Abrir documento <ArrowRight size={13}/>
        </button></div></div>):<div className="q"><CheckCircle2 size={18}/><div>
         <b>Nenhuma ocorrência documentada</b><small>No contexto consultado.</small></div></div>}
     <h2 className="audit-title">Trilha de auditoria <span>Documentos</span></h2>
     <div className="tl"><p>Consulte o histórico auditável no dossiê do documento.</p>
      <button className="btn" type="button" onClick={()=>navigate('Dossiês empresariais')}>Abrir dossiês <ArrowRight size={13}/></button>
     </div>
    </aside>}
   </div>
  </div>
 </section>;
}
