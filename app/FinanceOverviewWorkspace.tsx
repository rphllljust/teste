'use client';
import {useEffect,useState} from 'react';
import {ArrowRight,Building2,CalendarClock,ChevronDown,Landmark,RefreshCw,TriangleAlert,Wallet} from 'lucide-react';
import {moneyScaled} from '../lib/domain/orders';
import {ApiResponseError,readApiJson} from '../lib/api/client-response';
import EnterpriseAccessNotice from './components/enterprise/EnterpriseAccessNotice';
import {verifiedPortfolioSum} from '../lib/ui/financial-portfolio-confidence';
import {verifyPayablesOverview} from '../lib/ui/finance-payables-evidence';
import {EnterprisePageHeader} from './components/enterprise/EnterprisePrimitives';
import FinancialAgingBoard from './FinancialAgingBoard';
import ControllingBudgetBoard from './ControllingBudgetBoard';
import ControllingIncomeStatement from './ControllingIncomeStatement';
import ProjectCostControlBoard from './ProjectCostControlBoard';
import EnterpriseProcureToPayPortfolio from './EnterpriseProcureToPayPortfolio';

type Drilldown={viewKey:string;filters:Record<string,string>};
type Metric={metricId:string;label:string;value:string|null;count:number;status:string;authority:string;drilldown:Drilldown};
type Snapshot={asOf:string;generatedAt:string;metrics:Metric[];warnings:string[];availableCash:{value:null;reason:string}};
type Reconciliation={summary:{withoutVerifiedPostingCount:number;missingReceivableCount:number}};
type CashAccounting={summary:{unpostedEvents:number}};
type Treasury={items:Array<{accountReference:string;unmatchedCount:number}>;pageInfo:{sourceTotal:number;hasMore:boolean}};
type Assurance={accounting:Reconciliation|null;cash:CashAccounting|null;treasury:Treasury|null};
const metricMoney=(m:Metric)=>m.status!=='available'||m.value===null?'Indisponível':
 m.metricId==='finance.period.closed'?(m.authority==='finance.persistedPeriodCloses.v1'&&
  (m.value==='1'||m.value==='0')&&m.count===Number(m.value)?(m.value==='1'?'Fechado':'Em aberto'):'Indisponível'):
 moneyScaled(m.value);
const metricCountLabel=(m:Metric)=>m.metricId==='billing.invoiced'?'fatura(s) emitida(s)':
 m.metricId==='receivables.settled'?'recebimento(s) ativo(s)':
 m.metricId==='accounting.invoices.posted'?'fatura(s) contabilizada(s)':
 m.metricId==='finance.period.closed'?'competência(s) integralmente fechada(s)':'título(s)';
const verifiedCount=(value:unknown):number|null=>
 typeof value==='number'&&Number.isSafeInteger(value)&&value>=0?value:null;
async function get<T>(url:string,signal:AbortSignal):Promise<T>{
 const response=await fetch(url,{signal,credentials:'same-origin',cache:'no-store'});
 return readApiJson<T>(response,'Consulta financeira protegida indisponível.');
}
type Action={label:string;module:string;description:string;count:number|null;critical:boolean};
export default function FinanceOverviewWorkspace({onDrilldown,onNavigate,onLedgerAccount,onProjectOrder,onProcurementOrder,onProcurementPayable}:{
 onDrilldown:(d:Drilldown)=>void;onNavigate:(module:string)=>void;
 onLedgerAccount:(id:string,from:string,to:string)=>void;
 onProjectOrder:(id:string)=>void;
 onProcurementOrder:(id:string)=>void;
 onProcurementPayable:(id:string)=>void;
}){
 const [activeArea,setActiveArea]=useState<'tasks'|'budget'|'aging'|'income'|'projects'|'procurement'>('tasks');
 const [asOf,setAsOf]=useState('');
 const [snapshot,setSnapshot]=useState<Snapshot|null>(null);
 const [assurance,setAssurance]=useState<Assurance>({accounting:null,cash:null,treasury:null});
 const [payableEvidence,setPayableEvidence]=useState<unknown>(null);
 const [loading,setLoading]=useState(true),[error,setError]=useState(''),[revision,setRevision]=useState(0);
 const [authRequired,setAuthRequired]=useState(false);
 useEffect(()=>{
  const controller=new AbortController();
  const timer=window.setTimeout(async()=>{
   setLoading(true);setError('');setSnapshot(null);setPayableEvidence(null);
   setAssurance({accounting:null,cash:null,treasury:null});
   const params=asOf?'?'+new URLSearchParams({asOf}):'';
   const [financial,accounting,cash,treasury,payables]=await Promise.allSettled([
    get<Snapshot>('/api/finance/workspace'+params,controller.signal),
    get<Reconciliation>('/api/accounting/reconciliation',controller.signal),
    get<CashAccounting>('/api/accounting/receipt-reconciliation',controller.signal),
    get<Treasury>('/api/treasury?page=1',controller.signal),
    get<unknown>('/api/payables?state=outstanding&page=1&pageSize=25&sort=dueDate.asc',controller.signal),
   ]);
   if(controller.signal.aborted)return;
   if(financial.status==='fulfilled'&&Array.isArray(financial.value.metrics)){
    setSnapshot(financial.value);setAuthRequired(false);
   }else {
    setSnapshot(null);
    const cause=financial.status==='rejected'?financial.reason:null;
    setAuthRequired(cause instanceof ApiResponseError&&(cause.status===401||cause.status===403));
    setError('Não foi possível consultar os saldos financeiros autorizados.');
   }
   setAssurance({
    accounting:accounting.status==='fulfilled'?accounting.value:null,
    cash:cash.status==='fulfilled'?cash.value:null,
    treasury:treasury.status==='fulfilled'?treasury.value:null,
   });
   setPayableEvidence(payables.status==='fulfilled'?payables.value:null);
   setLoading(false);
  },0);
  return()=>{window.clearTimeout(timer);controller.abort();};
 },[asOf,revision]);
 const invoice=verifiedCount(assurance.accounting?.summary?.withoutVerifiedPostingCount);
 const cash=verifiedCount(assurance.cash?.summary?.unpostedEvents);
 const bank=verifiedCount(assurance.treasury?.pageInfo?.sourceTotal);
 const pendingBank=verifiedPortfolioSum(assurance.treasury,a=>verifiedCount(a.unmatchedCount));
 const actions:Action[]=[
  {label:'Faturas sem diário comprovado',module:'Contabilidade',
   description:'Conferir os documentos e os lançamentos de origem, sem presumir escrituração',
   count:invoice,critical:true},
  {label:'Baixas sem diário vinculado',module:'Caixa e conciliação',
   description:'Conferir eventos financeiros e correspondências contábeis',
   count:cash,critical:true},
  {label:'Linhas bancárias pendentes',module:'Caixa e conciliação',
   description:assurance.treasury?.pageInfo.hasMore?
    'Total indisponível: o backend retornou apenas parte das contas bancárias':
    'Quantidade conferida nas contas retornadas; consultar o extrato para verificar eventos',
   count:pendingBank,critical:false},
  {label:'Referências bancárias informadas',module:'Tesouraria',
   description:'Extratos documentados; não representam conexão bancária em tempo real',
   count:bank,critical:false},
 ];
 // Unknown or failed subsidiary queries are not evidence of zero pending work.
 const knownIssues=actions.slice(0,3).some(action=>action.count===null)?
  null:actions.slice(0,3).filter(action=>action.count!==null&&action.count>0).length;
 const payablesMetric=snapshot?.metrics.find(m=>m.metricId==='payables.outstanding');
 const payablesAudit=verifyPayablesOverview(payablesMetric,payableEvidence);
 // Default date comes from the authenticated server response, not the browser timezone.
 const effectiveDueDate=asOf||snapshot?.asOf||'';
 return <section className="enterprise-module finance-enterprise finance-tier1-control-tower">
  <EnterprisePageHeader eyebrow="FINANCEIRO E CONTROLADORIA" title="Visão financeira"
   description="Posição, exceções e decisões com base nos registros autorizados."
   actions={<div className="finance-compact-toolbar-actions">
    <label title="A data selecionada classifica vencimentos e verifica o fechamento da competência; não recalcula os saldos atuais.">Vencimentos / competência
     <input type="date" aria-label="Referência para vencimentos e fechamento" value={effectiveDueDate}
      onChange={e=>setAsOf(e.target.value)}/></label>
    <button type="button" className="secondary" disabled={loading} onClick={()=>setRevision(n=>n+1)}><RefreshCw size={15}/> Atualizar</button>
   </div>}/>
  <section className="worklist" aria-busy={loading}>
   <div className="finance-compact-toolbar finance-reference-section-heading">
    <div className="finance-compact-toolbar-label"><strong>Posição atual</strong><span>Saldos e faturamento acumulados na consulta. A data selecionada muda apenas vencimentos e fechamento; não é posição histórica.</span></div>
   </div>
   {error&&<EnterpriseAccessNotice mode={authRequired?'authentication':'failure'}
     title={authRequired?'Acesso financeiro não autorizado':'Posição financeira indisponível'}
     description={error} onRetry={()=>setRevision(n=>n+1)}/>}
   {loading?<div className="finance-tier1-loading" role="status">Consolidando títulos, lançamentos e extratos…</div>:
    <section className="finance-tier1-metric-grid" aria-label="Indicadores financeiros autoritativos">
     {!snapshot?.metrics.length&&['Caixa documentado','A receber','A pagar','Posição conciliada'].map(label=>
       <div className="cisne-finance-unavailable-metric" key={label}>
         <span>{label}</span><strong>—</strong>
         <small>{error?'Consulta indisponível':'Sem saldo autorizado para exibição'}</small>
       </div>)}
     {snapshot?.metrics.map((m,i)=><button type="button" key={m.metricId} disabled={m.status!=='available'}
       onClick={()=>onDrilldown(m.drilldown)} title={'Origem: '+m.authority}>
       <span>{i===0||i===1?<Wallet size={16}/>:<CalendarClock size={16}/>}
        {m.label}</span>
       <strong>{metricMoney(m)}</strong>
       <small>{m.count} {metricCountLabel(m)} · consultar origem <ArrowRight size={12}/></small>
      </button>)}
    </section>}
   <div className="finance-compact-commands" aria-label="Atalhos financeiros">
    <button type="button" onClick={()=>onNavigate('Contas a pagar')}>Contas a pagar <ArrowRight size={13}/></button>
    <button type="button" onClick={()=>onNavigate('Caixa e conciliação')}>Conciliação bancária <ArrowRight size={13}/></button>
    <details className="finance-compact-more"><summary>Outras operações <ChevronDown size={14}/></summary>
     <div className="finance-compact-more-menu" role="group" aria-label="Outras operações financeiras">
      <button type="button" onClick={()=>setActiveArea('budget')}>Orçamento e aprovação</button>
      <button type="button" onClick={()=>setActiveArea('income')}>DRE gerencial e resultados</button>
      <button type="button" onClick={()=>setActiveArea('projects')}>Custos por operação e contribuição</button>
      <button type="button" onClick={()=>setActiveArea('procurement')}>Compras até pagamento · carteira documental</button>
      <button type="button" onClick={()=>onNavigate('Lotes de pagamentos')}>Lotes de pagamentos</button>
      <button type="button" onClick={()=>onNavigate('Cobrança e inadimplência')}>Cobrança e inadimplência</button>
      <button type="button" onClick={()=>onNavigate('Fluxo de caixa')}>Fluxo de caixa</button>
      <button type="button" onClick={()=>onNavigate('Fechamentos')}>Fechamentos</button>
      <button type="button" onClick={()=>onNavigate('Razão contábil')}>Razão contábil</button>
     </div>
    </details>
   </div>
   {!loading&&payablesMetric?.status==='available'&&payablesMetric.count>0&&
    <details className="finance-payables-audit">
     <summary>Conferir contas a pagar · {payablesMetric.count} título(s) · {metricMoney(payablesMetric)}
      <span className="finance-payables-audit-state" data-state={payablesAudit.status}>
       {payablesAudit.status==='consistent'?'Soma conferida':
        payablesAudit.status==='divergent'?'Revisar diferença':
        payablesAudit.status==='partial'?'Lista parcial':'Consulta indisponível'}
      </span>
     </summary>
     <p>{payablesAudit.reason} Consulta somente leitura, limitada à empresa autenticada.</p>
     {payablesAudit.rows.length>0&&<div className="finance-payables-audit-table">
      <table><thead><tr><th>Fornecedor</th><th>Origem</th><th>Vencimento</th><th>Saldo</th><th>Detalhe</th></tr></thead>
       <tbody>{payablesAudit.rows.map(row=><tr key={row.id}>
        <td>{row.supplier}</td><td title={row.description}>{row.sourceReference||'Sem referência informada'}</td>
        <td>{row.dueDate.slice(8,10)+'/'+row.dueDate.slice(5,7)+'/'+row.dueDate.slice(0,4)}</td>
        <td>{moneyScaled(row.outstandingScaled)}</td>
        <td><button type="button" onClick={()=>onDrilldown({viewKey:'payables.worklist',filters:{q:row.id,state:'outstanding',sort:'dueDate.asc'}})}>
         Examinar título <ArrowRight size={12}/></button></td>
       </tr>)}</tbody>
      </table>
     </div>}
     <button type="button" onClick={()=>onDrilldown({viewKey:'payables.worklist',filters:{state:'outstanding',sort:'dueDate.asc'}})}>
      Abrir carteira completa <ArrowRight size={12}/></button>
    </details>}
   <nav className="finance-decision-tabs" aria-label="Área de gestão financeira">
    <button type="button" aria-pressed={activeArea==='tasks'} className={activeArea==='tasks'?'is-selected':''}
     onClick={()=>setActiveArea('tasks')}>Pendências <span>{knownIssues===null?'Verificações incompletas':knownIssues+' de 3 verificações com ocorrência'}</span></button>
    <button type="button" aria-pressed={activeArea==='budget'} className={activeArea==='budget'?'is-selected':''}
     onClick={()=>setActiveArea('budget')}>Orçamento <span>Orçado × realizado</span></button>
    <button type="button" aria-pressed={activeArea==='aging'} className={activeArea==='aging'?'is-selected':''}
     onClick={()=>setActiveArea('aging')}>Carteira e liquidez <span>Vencimento e cobertura</span></button>
    <button type="button" aria-pressed={activeArea==='income'} className={activeArea==='income'?'is-selected':''}
     onClick={()=>setActiveArea('income')}>Resultado gerencial <span>DRE comparativa</span></button>
    <button type="button" aria-pressed={activeArea==='projects'} className={activeArea==='projects'?'is-selected':''}
     onClick={()=>setActiveArea('projects')}>Custos por OS <span>Contribuição parcial</span></button>
    <button type="button" aria-pressed={activeArea==='procurement'} className={activeArea==='procurement'?'is-selected':''}
     onClick={()=>setActiveArea('procurement')}>Compras a pagar <span>Rastreabilidade documental</span></button>
   </nav>
   {activeArea==='projects'&&<ProjectCostControlBoard onOrder={onProjectOrder} onNavigate={onNavigate}/>}
   {activeArea==='procurement'&&<EnterpriseProcureToPayPortfolio onOpenOrder={onProcurementOrder} onOpenPayable={onProcurementPayable} onNavigate={onNavigate}/>}
   {activeArea==='income'&&<ControllingIncomeStatement onLedgerAccount={onLedgerAccount} onNavigate={onNavigate}/>}
   {activeArea==='budget'&&<ControllingBudgetBoard onLedger={()=>onNavigate('Razão contábil')}/>}
   {activeArea==='aging'&&<FinancialAgingBoard asOf={asOf||snapshot?.asOf||''} onDrilldown={onDrilldown} onNavigate={onNavigate}/>}
   {activeArea==='tasks'&&<div className="finance-tier1-grid finance-compact-exceptions">
    <section className="finance-tier1-worklist" aria-label="Filas de exceção e encaminhamento">
     <header><div><h3>Fila de pendências</h3>
      <p>Verificações: faturas sem diário, baixas sem diário e linhas bancárias pendentes. Referências bancárias informadas não são exceções.</p></div>
      <span>{knownIssues===null?'Apuração incompleta':knownIssues+' de 3 categorias com ocorrência confirmada'}</span>
     </header>
     <div className="finance-tier1-task-list">
      {actions.map(task=><button key={task.label} type="button"
       onClick={()=>onNavigate(task.module)} className={task.critical&&task.count!==null&&task.count>0?'has-exceptions':''}>
       <span className="finance-tier1-task-icon">
        {task.critical?<TriangleAlert size={17}/>:task.module==='Tesouraria'?<Landmark size={17}/>:<Building2 size={17}/>}
       </span>
       <span className="finance-tier1-task-copy"><strong>{task.label}</strong><small>{task.description}</small></span>
       <span className="finance-tier1-task-number">
        {task.count===null?'Indisponível':String(task.count)}</span>
       <ArrowRight size={15}/>
      </button>)}
     </div>
     {bank===0&&<div className="finance-tier1-no-bank" role="note">
      <TriangleAlert size={15}/> Nenhum extrato informado. As entradas e saídas previstas não constituem saldo bancário disponível.
      <button type="button" onClick={()=>onNavigate('Caixa e conciliação')}>Importar extrato <ArrowRight size={13}/></button>
     </div>}
    </section>

   </div>}
   <footer className="finance-compact-provenance">
    <span>{!loading&&snapshot&&!error?'Atualizado em '+new Date(snapshot.generatedAt).toLocaleString('pt-BR',{timeZone:'America/Porto_Velho'}):'Consulta financeira indisponível'}</span>
    <span>Vencimentos e competência: {snapshot?.asOf??'não disponível'} · Saldos acumulados atuais · PostgreSQL · BRL · Sem disponibilidade bancária presumida</span>
   </footer>
  </section>
 </section>;
}
