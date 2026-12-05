'use client';
import {useCallback,useEffect,useState} from 'react';
import {enterpriseApi} from './useEnterpriseCommand';
type Chain={id:string;title:string;status:string;contractId:string|null;planningGate:string|null;
 workPackages:number;executionEntries:number;rentals:number;rentalInspections:number;transports:number;
 transportOccurrences:number;requisitions:number;measurements:number;invoices:number;allocatedOperationalCostScaled:string};
type Result={items:Chain[];pageInfo:{total:number}};
export default function OperationalChainCard({orderId,onOpenOrder}:{orderId:string;onOpenOrder?:(id:string)=>void}){
 const [data,setData]=useState<Chain|null>(null),[loading,setLoading]=useState(true),[error,setError]=useState(''),[revision,setRevision]=useState(0);
 const fetchChain=useCallback(async(signal?:AbortSignal)=>{
  const result=await enterpriseApi<Result>('/api/enterprise/operational-chain?orderId='+encodeURIComponent(orderId),{signal});
  if(!signal?.aborted)setData(result.items.find(i=>i.id===orderId)??null);
 },[orderId]);
 useEffect(()=>{const c=new AbortController();queueMicrotask(()=>{if(c.signal.aborted)return;setLoading(true);setError('');
  void fetchChain(c.signal).catch(e=>{if(!c.signal.aborted)setError(e instanceof Error?e.message:'Dossiê operacional indisponível.');})
  .finally(()=>{if(!c.signal.aborted)setLoading(false);});});return()=>c.abort();
 },[fetchChain,revision]);
 return <details className="linked-info" aria-label="Rastreabilidade empresarial da OS">
  <summary>Continuidade empresarial · execução, materiais e faturamento</summary>
  <div className="worklist-tools"><button type="button" className="secondary" disabled={loading} onClick={()=>setRevision(n=>n+1)}>Atualizar dossiê</button>
   {onOpenOrder&&<button type="button" className="secondary" onClick={()=>onOpenOrder(orderId)}>Abrir OS completa</button>}</div>
  {loading&&<p role="status">Consultando relações persistidas…</p>}
  {error&&<p role="alert" className="form-error">{error}</p>}
  {data&&<><p><strong>{data.title}</strong> · {data.status} · planejamento {data.planningGate??'sem liberação formal'}</p>
   <dl className="cisne-crm-object-grid">
    <div><dt>Contrato de origem</dt><dd>{data.contractId?.slice(0,8)??'Não vinculado'}</dd></div>
    <div><dt>Etapas operacionais</dt><dd>{data.workPackages}</dd></div>
    <div><dt>Apontamentos</dt><dd>{data.executionEntries}</dd></div>
    <div><dt>Locações</dt><dd>{data.rentals} · {data.rentalInspections} vistorias</dd></div>
    <div><dt>Transportes</dt><dd>{data.transports} · {data.transportOccurrences} ocorrências</dd></div>
    <div><dt>Requisições</dt><dd>{data.requisitions}</dd></div>
    <div><dt>Medições</dt><dd>{data.measurements}</dd></div>
    <div><dt>Faturas</dt><dd>{data.invoices}</dd></div>
    <div><dt>Custo operacional apropriado</dt><dd>{new Intl.NumberFormat('pt-BR',{style:'currency',currency:'BRL'}).format(Number(data.allocatedOperationalCostScaled)/10000)}</dd></div>
   </dl>
   <p className="muted">Relações consultadas diretamente da mesma OS, sem gerar faturas, custos ou baixas automáticas.</p></>}
 </details>;
}
