'use client';
import {useCallback,useEffect,useState,type FormEvent} from 'react';
import {enterpriseApi,useEnterpriseCommand} from './useEnterpriseCommand';
type Gate={orderId:string;state:'draft'|'released';rowVersion:number;note:string;updatedAt:string;
 packageCount:number;draftPackages:number;runningPackages:number;orderStatus:string};
type Result={items:Gate[];pageInfo:{total:number;hasMore:boolean}};
export default function OsPlanningReleasePanel({orderId,orderStatus,onChange}:{orderId:string;orderStatus:string;onChange?:()=>void}){
 const {run}=useEnterpriseCommand();const [gate,setGate]=useState<Gate|null>(null);
 const [loading,setLoading]=useState(true),[saving,setSaving]=useState(false);
 const [error,setError]=useState(''),[notice,setNotice]=useState(''),[reason,setReason]=useState('');
 const [revision,setRevision]=useState(0);
 const load=useCallback(async(signal?:AbortSignal)=>{
  const data=await enterpriseApi<Result>('/api/operation/planning-gates?'+new URLSearchParams({orderId}),{signal});
  if(!signal?.aborted)setGate(data.items.find(x=>x.orderId===orderId)??null);
 },[orderId]);
 useEffect(()=>{const c=new AbortController();queueMicrotask(()=>{if(c.signal.aborted)return;setLoading(true);setError('');
  void load(c.signal).catch(e=>{if(!c.signal.aborted)setError(e instanceof Error?e.message:'Plano indisponível.');})
   .finally(()=>{if(!c.signal.aborted)setLoading(false);});});return()=>c.abort();
 },[load,revision]);
 async function submit(e:FormEvent<HTMLFormElement>,action:'prepare'|'release'|'replan'){
  e.preventDefault();if(saving)return;
  setSaving(true);setError('');setNotice('');
  try{
   const receipt=await run<{ok?:boolean}>('/api/operation/planning-gates',{
     action,orderId,...(action!=='prepare'?{expectedVersion:gate!.rowVersion}:{}),note:reason});
    if(receipt.ok!==true)throw Error('O servidor não confirmou o registro de planejamento.');
   setReason('');setNotice('Decisão operacional registrada no PostgreSQL.');setRevision(v=>v+1);onChange?.();
  }catch(e){setError(e instanceof Error?e.message:'Ação recusada. Atualize o planejamento.');}
  finally{setSaving(false);}
 }
 const allowed=['authorized','planned'].includes(orderStatus);
 const action=!gate?'prepare':gate.state==='draft'?'release':'replan';
 return <section className="linked-info" aria-label="Governança de liberação da OS">
  <h4>Liberação formal do planejamento</h4>
  {loading?<p role="status">Consultando liberação da OS…</p>:
   <p>Estado: <strong>{gate?.state==='released'?'Liberado':gate?'Em preparação':'Sem decisão formal'}</strong>.
    {gate?' Etapas '+gate.packageCount+' · rascunhos '+gate.draftPackages+' · em execução '+gate.runningPackages+'.':''}</p>}
  {error&&<p role="alert" className="form-error">{error}</p>}
  {notice&&<p role="status">{notice}</p>}
  {allowed&&!loading&&!error&&<form onSubmit={e=>void submit(e,action)}>
   <label>Justificativa de {action==='release'?'liberação':action==='replan'?'replanejamento':'preparação'}
    <textarea required minLength={8} maxLength={1200} value={reason} onChange={e=>setReason(e.target.value)}/></label>
   <button type="submit" className="primary" disabled={saving}>{saving?'Registrando…':
    action==='prepare'?'Preparar plano':action==='release'?'Liberar execução':'Reabrir planejamento'}</button>
  </form>}
  <p className="muted">Etapas, dependências e bloqueios são validados novamente no servidor. A liberação não inicia a OS.</p>
 </section>;
}
