'use client';
import {useEffect,useState} from 'react';
type Hold={id:string;kind:string;severity:string;description:string;reporter:string;
 decision:string|null;reason:string|null;openedAt:string};
type D={needStatus:string;ownerCanDecide:boolean;items:Hold[];
 summary:{total:number;pending:number;critical:number};caution:string};
export default function ServiceQualityHolds({tenantId,needId,assignmentId,revision=0,onRefresh}:{
 tenantId:string;needId:string;assignmentId?:string;revision?:number;onRefresh?:()=>void;
}){
 const [data,setData]=useState<D|null>(null),[kind,setKind]=useState('quality'),
 [severity,setSeverity]=useState('major'),[description,setDescription]=useState(''),
 [busy,setBusy]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState(''),[reload,setReload]=useState(0);
 const url='/api/enterprise/tenants/'+encodeURIComponent(tenantId)+'/service-needs/'+encodeURIComponent(needId)+'/quality-holds';
 useEffect(()=>{const ac=new AbortController();
  void fetch(url,{credentials:'same-origin',signal:ac.signal,cache:'no-store'}).then(async r=>{
   const j=await r.json() as D&{error?:string};if(!r.ok)throw Error(j.error??'Ocorrências indisponíveis');
   if(!ac.signal.aborted){setData(j);setError('');}
  }).catch(e=>{if(!ac.signal.aborted){setError(e instanceof Error?e.message:'Falha de ocorrências');setData(null);}});
  return()=>ac.abort();
 },[url,revision,reload]);
 async function post(payload:Record<string,unknown>){
  setBusy(true);setError('');setNotice('');
  try{const r=await fetch(url,{method:'POST',credentials:'same-origin',headers:{'content-type':'application/json'},
   body:JSON.stringify({commandKey:crypto.randomUUID(),...payload})});
   const j=await r.json() as D&{error?:string};if(!r.ok)throw Error(j.error??'Comando rejeitado');
   setDescription('');setNotice('Evento imutável e autorização registrados.');setReload(x=>x+1);onRefresh?.();
  }catch(e){setError(e instanceof Error?e.message:'Comando rejeitado');}finally{setBusy(false);}
 }
 return <section className="enterprise-governance-panel" aria-label="Bloqueios de qualidade e segurança">
  <h3>Não conformidades · segurança · governança de qualidade</h3>
  {error&&<p role="alert">{error}</p>}{notice&&<p role="status">{notice}</p>}
  {data&&<><p role="status">Em aberto: {data.summary.pending} · críticas: {data.summary.critical}. Relatórios finais não podem avançar com desvios pendentes.</p>
   {data.items.map(h=><div key={h.id} className="enterprise-governance-panel">
    <strong>{h.kind} · {h.severity} · {h.decision??'PENDENTE'}</strong>
    <p>{h.description}</p>
    {data.ownerCanDecide&&!h.decision&&<div className="form-row">
     <button type="button" className="secondary" disabled={busy} onClick={()=>void post({action:'decide',holdId:h.id,decision:'resolved',reason:'Correção verificada em campo e evidência conferida'})}>Concluir desvio</button>
     <button type="button" className="secondary" disabled={busy} onClick={()=>void post({action:'decide',holdId:h.id,decision:'rejected',reason:'Registro avaliado e classificado como não procedente'})}>Rejeitar ocorrência</button>
    </div>}
   </div>)}
   {['executing','review_pending'].includes(data.needStatus)&&<div className="enterprise-governance-panel">
    <label>Natureza<select value={kind} onChange={e=>setKind(e.target.value)}>
     {['safety','quality','client','material','equipment'].map(x=><option key={x} value={x}>{x}</option>)}</select></label>
    <label>Gravidade<select value={severity} onChange={e=>setSeverity(e.target.value)}>
     {['minor','major','critical'].map(x=><option key={x} value={x}>{x}</option>)}</select></label>
    <label>Descrição do desvio<textarea value={description} onChange={e=>setDescription(e.target.value)} minLength={10} maxLength={2000}/></label>
    <button type="button" disabled={busy||description.trim().length<10} onClick={()=>void post({
     action:'open',kind,severity,description,...(assignmentId?{assignmentId}:{})})}>Registrar ocorrência real</button>
   </div>}
   <p>{data.caution}</p>
  </>}
 </section>;
}
