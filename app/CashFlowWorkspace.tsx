'use client';
import {useEffect,useMemo,useState} from 'react';
import {CalendarDays,RefreshCw} from 'lucide-react';
import {moneyScaled} from '../lib/domain/orders';
import {readApiJson,ApiResponseError} from '../lib/api/client-response';
import {EnterprisePageHeader} from './components/enterprise/EnterprisePrimitives';
import EnterpriseAccessNotice from './components/enterprise/EnterpriseAccessNotice';
import CashFlowScenarioWorkbench from './CashFlowScenarioWorkbench';

type Flow={date:string;projectedIn:string;projectedOut:string;realizedIn:string;realizedOut:string;internalTransferIn:string;internalTransferOut:string;netProjected:string;netRealized:string};
type Result={from:string;to:string;openingBankBalanceScaled:string|null;latestBankStatement:{accountReference:string;periodEnd:string}|null;items:Flow[];summary:{projectedIn:string;projectedOut:string;realizedIn:string;realizedOut:string;internalTransferIn:string;internalTransferOut:string;netProjected:string;netRealized:string};warnings:string[]};
type Week={date:string;inflow:bigint;outflow:bigint;net:bigint};
const amount=(value:string|null)=>value===null?'Indisponível':value.startsWith('-')?'−'+moneyScaled(value.slice(1)):moneyScaled(value);
const validScaled=(v:unknown):v is string=>typeof v==='string'&&/^-?[0-9]+$/.test(v);
const money=(n:bigint)=>amount(n.toString());
function weekStart(iso:string){
 const d=new Date(iso+'T12:00:00Z');
 if(Number.isNaN(d.getTime()))return null;
 const day=(d.getUTCDay()+6)%7;
 d.setUTCDate(d.getUTCDate()-day);
 return d.toISOString().slice(0,10);
}
function aggregateWeeks(items:Flow[]):Week[]{
 const weeks=new Map<string,Week>();
 for(const row of items){
  const date=weekStart(row.date);
  if(!date)continue;
  const entry=weeks.get(date)??{date,inflow:0n,outflow:0n,net:0n};
  entry.inflow+=BigInt(row.projectedIn);
  entry.outflow+=BigInt(row.projectedOut);
  entry.net+=BigInt(row.netProjected);
  weeks.set(date,entry);
 }
 return [...weeks.values()].sort((a,b)=>a.date.localeCompare(b.date)).slice(0,12);
}
const shortDate=(iso:string)=>new Intl.DateTimeFormat('pt-BR',{day:'2-digit',month:'2-digit',timeZone:'UTC'}).format(new Date(iso+'T12:00:00Z'));
const longDate=(iso:string)=>new Intl.DateTimeFormat('pt-BR',{day:'2-digit',month:'2-digit',year:'numeric',timeZone:'UTC'}).format(new Date(iso+'T12:00:00Z'));

export default function CashFlowWorkspace({onNavigate}:{onNavigate:(module:string)=>void}){
 const [from,setFrom]=useState(''),[to,setTo]=useState('');
 const [data,setData]=useState<Result|null>(null);
 const [loading,setLoading]=useState(true),[error,setError]=useState(''),[authRequired,setAuthRequired]=useState(false);
 const [revision,setRevision]=useState(0);
 const [detailTab,setDetailTab]=useState<'daily'|'scenario'|'source'>('daily');
 useEffect(()=>{
  const controller=new AbortController();
  const params=new URLSearchParams();
  if(from)params.set('from',from);
  if(to)params.set('to',to);
  const timer=window.setTimeout(()=>{
   setLoading(true);setError('');setAuthRequired(false);setData(null);
   void (async()=>{
    try{
     const response=await fetch('/api/finance/cash-flow?'+params.toString(),
      {signal:controller.signal,cache:'no-store',credentials:'same-origin'});
     const body=await readApiJson<Result>(response,'Fluxo de caixa indisponível.');
     if(!Array.isArray(body.items)||!body.summary||!Array.isArray(body.warnings)||
       !body.items.every(row=>row&&typeof row.date==='string'&&
         validScaled(row.projectedIn)&&validScaled(row.projectedOut)&&validScaled(row.netProjected)))
       throw Error('A projeção financeira retornou registros inválidos.');
     if(!controller.signal.aborted)setData(body);
    }catch(cause){
     if(controller.signal.aborted)return;
     setData(null);
     setAuthRequired(cause instanceof ApiResponseError&&(cause.status===401||cause.status===403));
     setError(cause instanceof Error?cause.message:'Fluxo de caixa indisponível.');
    }finally{if(!controller.signal.aborted)setLoading(false);}
   })();
  },0);
  return()=>{window.clearTimeout(timer);controller.abort();};
 },[from,to,revision]);
 const weekly=useMemo(()=>aggregateWeeks(data?.items??[]),[data]);
 const chart=useMemo(()=>{
  const width=Math.max(800,weekly.length*60+100);
  const ceiling=weekly.reduce((max,row)=>row.inflow>max?row.inflow:row.outflow>max?row.outflow:max,0n);
  const height=(value:bigint)=>ceiling>0n?Number((value>0n?value:0n)*206n/ceiling):0;
  const balances=weekly.map((_,index)=>weekly.slice(0,index+1).reduce((sum,row)=>sum+row.net,0n));
  const smallest=balances.reduce((v,n)=>n<v?n:v,0n);
  const largest=balances.reduce((v,n)=>n>v?n:v,0n);
  const range=largest-smallest;
  const linePoints=balances.map((value,i)=>{
   const x=65+i*60+18;
   const y=range>0n?270-Number((value-smallest)*215n/range):165;
   return x+','+y;
  }).join(' ');
  return {width,height,linePoints};
 },[weekly]);
 const kpis=[
  {label:'Entradas projetadas',value:data?amount(data.summary.projectedIn):'—',hint:'Títulos em aberto'},
  {label:'Saídas projetadas',value:data?amount(data.summary.projectedOut):'—',hint:'Obrigações documentadas'},
  {label:'Entradas realizadas',value:data?amount(data.summary.realizedIn):'—',hint:'Recebimentos registrados'},
  {label:'Saídas realizadas',value:data?amount(data.summary.realizedOut):'—',hint:'Pagamentos registrados'},
 ];
 return <section className="cisne-cash-reference" aria-label="Fluxo de caixa empresarial" aria-busy={loading}>
  <EnterprisePageHeader eyebrow="FINANCEIRO E CONTROLADORIA · LIQUIDEZ" title="Fluxo de caixa"
   description="Entradas e saídas previstas por semana, comparadas com movimentações documentadas."
   actions={<button type="button" className="secondary" onClick={()=>onNavigate('Caixa e conciliação')}>Importar OFX / Conciliação</button>}/>
  <section id="cashflow-kpis" className="cisne-cash-kpis" aria-label="Indicadores financeiros autorizados">
   {kpis.map(kpi=><div className="cisne-cash-kpi" key={kpi.label}>
    <small>{kpi.label}</small><strong>{kpi.value}</strong>
    <span>{data?kpi.hint:'Aguardando consulta autenticada'}</span>
   </div>)}
  </section>
  <section className="cisne-cash-chart-card" aria-label="Projeção semanal documentada">
   <div className="cisne-cash-card-title"><h2>Entradas e saídas por semana</h2>
    <span>{data?'Projeção a partir de '+longDate(data.from):'Valores indisponíveis'}</span>
   </div>
   <div className="cisne-cash-legend" aria-label="Legenda da projeção">
    <span><i className="cisne-cash-legend-in"/>Entradas</span>
    <span><i className="cisne-cash-legend-out"/>Saídas</span>
    <span><i className="cisne-cash-legend-net"/>Líquido acumulado (não é saldo bancário)</span>
   </div>
   {loading?<div className="cisne-cash-chart-state" role="status">Consultando movimentações documentadas…</div>:
    error?<EnterpriseAccessNotice mode={authRequired?'authentication':'failure'}
     title={authRequired?'Acesso financeiro protegido':'Projeção não disponível'}
     description={error} onRetry={()=>setRevision(v=>v+1)}/>:
    weekly.length?<div className="cisne-cash-svg-scroll">
     <svg viewBox={'0 0 '+chart.width+' 310'} role="img" aria-label="Gráfico semanal de entradas, saídas e líquido acumulado" xmlns="http://www.w3.org/2000/svg">
      {[0,1,2,3,4].map(n=><line key={n} x1="52" x2={chart.width-22} y1={270-n*52} y2={270-n*52} className="cisne-cash-gridline"/>)}
      {weekly.map((row,i)=>{
       const x=65+i*60,hi=chart.height(row.inflow),ho=chart.height(row.outflow);
       return <g key={row.date}>
        <rect x={x} y={270-hi} width="17" height={hi} rx="2" className="cisne-cash-bar-in"><title>{'Semana de '+shortDate(row.date)+' · Entradas: '+money(row.inflow)}</title></rect>
        <rect x={x+19} y={270-ho} width="17" height={ho} rx="2" className="cisne-cash-bar-out"><title>{'Semana de '+shortDate(row.date)+' · Saídas: '+money(row.outflow)}</title></rect>
        <text x={x+18} y="294" textAnchor="middle" className="cisne-cash-axis">{shortDate(row.date)}</text>
       </g>;
      })}
      <polyline points={chart.linePoints} className="cisne-cash-net-line" fill="none"/>
     </svg>
    </div>:<div className="cisne-cash-chart-state" role="status">
     <div><p>Nenhuma movimentação registrada no período. Sem documentos autorizados, não há valores a projetar.</p><div className="cisne-cash-empty-actions"><button type="button" className="secondary" onClick={()=>onNavigate('Financeiro')}>Consultar recebíveis</button><button type="button" className="secondary" onClick={()=>onNavigate('Contas a pagar')}>Consultar obrigações</button></div></div>
    </div>}
   <footer className="cisne-cash-source-note">
    Gráfico calculado exclusivamente com lançamentos retornados pela API. A linha mostra o líquido acumulado do período, não o saldo disponível da conta.
   </footer>
  </section>
  <section className="cisne-cash-detail-card" aria-label="Consulta analítica de fluxo de caixa">
   <div className="cisne-cash-card-title"><h2>Movimentação documentada</h2><span>Filtrar, simular e auditar</span></div>
   <div className="cisne-cash-detail-tabs" role="group" aria-label="Visão financeira detalhada">
    {([{key:'daily',label:'Evolução diária'},{key:'scenario',label:'Simular atrasos'},{key:'source',label:'Fonte e premissas'}] as const).map(t=>
     <button key={t.key} type="button" className={detailTab===t.key?'on':''} aria-pressed={detailTab===t.key} onClick={()=>setDetailTab(t.key)}>{t.label}</button>)}
   </div>
   <div className="cisne-cash-date-tools">
    <label><CalendarDays size={15}/>De <input aria-label="Data inicial" type="date" value={from} onChange={e=>setFrom(e.target.value)}/></label>
    <label><CalendarDays size={15}/>Até <input aria-label="Data final" type="date" value={to} onChange={e=>setTo(e.target.value)}/></label>
    <button type="button" className="secondary" onClick={()=>setRevision(n=>n+1)} disabled={loading}><RefreshCw size={15}/>Atualizar</button>
   </div>
   {detailTab==='daily'&&(data?.items.length?<div className="cisne-cash-table-wrap" id="cashflow-table">
    <table><thead><tr><th>Data</th><th>Entradas projetadas</th><th>Saídas projetadas</th><th>Transferências recebidas</th><th>Transferências enviadas</th><th>Realizado líquido</th><th>Projetado líquido</th></tr></thead>
     <tbody>{data.items.map(row=><tr key={row.date}>
      <td>{longDate(row.date)}</td><td className="amount">{amount(row.projectedIn)}</td>
      <td className="amount">{amount(row.projectedOut)}</td><td className="amount">{amount(row.internalTransferIn)}</td>
      <td className="amount">{amount(row.internalTransferOut)}</td><td className="amount">{amount(row.netRealized)}</td>
      <td className="amount">{amount(row.netProjected)}</td>
     </tr>)}</tbody></table>
   </div>:<div className="cisne-cash-table-empty" role="status">{loading?'Carregando lançamentos…':error?'Consulta não autorizada ou indisponível.':'Nenhum lançamento no período consultado.'}</div>)}
   {detailTab==='scenario'&&<details id="cashflow-scenario-wrapper" className="finance-scenario-disclosure" open>
    <summary>Simular atraso de recebimentos · Cenários de 7, 15 e 30 dias</summary>
    {data&&data.items.length?<CashFlowScenarioWorkbench rows={data.items} to={data.to}/>:
      <div className="cisne-cash-table-empty">Simulações exigem movimentações financeiras autenticadas.</div>}
   </details>}
   {detailTab==='source'&&<details open className="finance-source-disclosure cisne-cash-disclosure" id="cashflow-source"><summary>Fonte, premissas e limitações</summary>
     <p>Último extrato documentado: <strong>{data?amount(data.openingBankBalanceScaled):'—'}</strong>{data?.latestBankStatement&&<span> · Conta {data.latestBankStatement.accountReference} · Corte {data.latestBankStatement.periodEnd}</span>}</p>
     <p>O último extrato não representa saldo consolidado nem disponibilidade em tempo real.</p>
     {data?.warnings.map(w=><p key={w}>{w}</p>)}
     <button type="button" className="secondary" onClick={()=>onNavigate('Tesouraria')}>Consultar origem bancária</button>
    </details>}
   <footer className="cisne-cash-detail-footer">
    <span>{data?data.items.length+' dias documentados':'Resultado indisponível'}</span>
    <span>Dados persistidos · BRL · sem projeção fictícia</span>
   </footer>
  </section>
 </section>;
}
