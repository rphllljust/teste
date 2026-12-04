'use client';
import {useEffect,useState} from 'react';
import {enterpriseCentsDifference,formatEnterpriseCents} from '../lib/domain/enterprise-money';
type KPIs={total:number;open:number;intake:number;preparation:number;released:number;executing:number;awaiting_review:number;completed:number;rejected:number;overdue:number};
type Finance={not_measured:number;measurements_draft:number;awaiting_invoice:number;billed:number;billed_cents:string;received_cents:string;open_receivables:number;overdue_receivables:number};
type Exception={needId:string;clientName:string;status:string;priority:string;requestedDate:string;code:string;reason:string};
type FinancialIntegrity={invoiceJournalGaps:number;receiptJournalGaps:number;bankUnmatchedReceipts:number;sampleLimited:boolean;sampleLimit:number;scope:string;note:string};
type Board={kpis:KPIs;finance:Finance;financialIntegrity:FinancialIntegrity;pendingAdditionals:number;exceptions:Exception[];generatedAt:string;note:string};
export default function ServiceNeedsControlTower({tenantId,onSelect,revision=0}:{
 tenantId:string;onSelect:(needId:string)=>void;revision?:number;
}){
 const [board,setBoard]=useState<Board|null>(null),[error,setError]=useState(''),[reload,setReload]=useState(0);
 useEffect(()=>{
  const ac=new AbortController();
  void fetch('/api/enterprise/tenants/'+encodeURIComponent(tenantId)+'/service-needs/control-tower',{
   credentials:'same-origin',cache:'no-store',signal:ac.signal,
  }).then(async r=>{
   const d=await r.json() as Board&{error?:string};
   if(!r.ok)throw Error(d.error??'Indicadores indisponíveis.');
   if(!ac.signal.aborted){setBoard(d);setError('');}
  }).catch(e=>{if(!ac.signal.aborted){setBoard(null);setError(e instanceof Error?e.message:'Consulta indisponível.');}});
  return()=>ac.abort();
 },[tenantId,reload,revision]);
 return <section className="enterprise-governance-panel" aria-label="Centro de controle operacional e financeiro">
  <div className="form-row"><h3>Centro de controle · operações e exceções</h3>
   <button type="button" onClick={()=>setReload(n=>n+1)}>Revalidar indicadores</button></div>
  <p>Estado real do banco. A execução, o aceite, a medição, a cobrança e a liquidação são etapas independentes.</p>
  {error&&<p role="alert" className="form-error">{error}</p>}
  {!board&&!error&&<p>Consultando indicadores da empresa…</p>}
  {board&&<>
   {board.kpis.total===0&&<p role="status"><strong>Nenhuma necessidade foi cadastrada nesta empresa.</strong> Os indicadores zerados são ausência de registros, não prova de execução ou integração ponta a ponta. Registre uma solicitação real para iniciar a homologação supervisionada.</p>}
   <div className="enterprise-governance-layout">
    {([
     ['Necessidades abertas',board.kpis.open],['OS em execução',board.kpis.executing],
     ['Aguardando aceite de campo',board.kpis.awaiting_review],['Atrasadas',board.kpis.overdue],
     ['Adicionais sem decisão',board.pendingAdditionals],['Concluídas sem medição',board.finance.not_measured],
     ['Faturas sem diário contábil',board.financialIntegrity.invoiceJournalGaps],
     ['Baixas sem diário íntegro',board.financialIntegrity.receiptJournalGaps],
     ['Recebimentos sem extrato conciliado',board.financialIntegrity.bankUnmatchedReceipts],
     ['Medições em aprovação',board.finance.measurements_draft],['Aprovadas não faturadas',board.finance.awaiting_invoice],['Contas a receber em aberto',board.finance.open_receivables],['Recebíveis vencidos',board.finance.overdue_receivables],
    ] as const).map(([label,value])=><div key={label} className="enterprise-governance-panel">
     <strong>{value}</strong><p>{label}</p>
    </div>)}
   </div>
   <p>{board.financialIntegrity.note}
    {board.financialIntegrity.sampleLimited&&<strong> A lista visual é limitada às {board.financialIntegrity.sampleLimit} necessidades priorizadas; os três contadores financeiros abrangem toda a empresa.</strong>}</p>
   <p><strong>Faturas geradas:</strong> {board.finance.billed} · valor faturado: {formatEnterpriseCents(board.finance.billed_cents)} · recebido: {formatEnterpriseCents(board.finance.received_cents)} · diferença nominal entre faturamento e recebimentos: {formatEnterpriseCents(enterpriseCentsDifference(board.finance.billed_cents,board.finance.received_cents))}. A diferença nominal não substitui o saldo do razão contábil conciliado.</p>
   <details open><summary>Fila de exceções (até 50 cartões) · {board.exceptions.length}</summary>
    {!board.exceptions.length&&<p>Sem exceções identificadas {board.financialIntegrity.sampleLimited?'nas 200 necessidades consultadas':'na consulta atual'}. A ausência de exceções não substitui as provas de execução.</p>}
    <div role="list" className="enterprise-governance-layout">
     {board.exceptions.map(item=><button type="button" role="listitem" className="secondary" key={item.needId}
      onClick={()=>onSelect(item.needId)}>
      <strong>{item.clientName}</strong>
      <span> · {item.reason}</span>
      <span> · {item.priority} · {item.status} · {item.requestedDate}</span>
     </button>)}
    </div>
   </details>
   <p><small>{board.note} Consultado em {board.generatedAt}.</small></p>
  </>}
 </section>;
}
