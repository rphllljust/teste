'use client';
import {useEffect,useState} from 'react';
type Step={number:number;code:string;domain:string;label:string;state:string;detail:string};
type D={steps:Step[];summary:{total:number;required:number;verified:number;pending:number};
 status:string;goDecision:string;caution:string};
export default function ServiceEnterpriseJourney({tenantId,needId,revision=0}:{
 tenantId:string;needId:string;revision?:number;
}){
 const [data,setData]=useState<D|null>(null),[error,setError]=useState(''),[reload,setReload]=useState(0);
 const url='/api/enterprise/tenants/'+encodeURIComponent(tenantId)+'/service-needs/'+encodeURIComponent(needId)+'/enterprise-journey';
 useEffect(()=>{const ac=new AbortController();
  void fetch(url,{credentials:'same-origin',cache:'no-store',signal:ac.signal})
   .then(async r=>{const d=await r.json() as D&{error?:string};if(!r.ok)throw Error(d.error??'Jornada indisponível');
    if(!ac.signal.aborted){setData(d);setError('');}
   }).catch(e=>{if(!ac.signal.aborted){setError(e instanceof Error?e.message:'Falha na jornada');setData(null);}});
  return()=>ac.abort();
 },[url,revision,reload]);
 return <section className="enterprise-governance-panel" aria-label="Jornada auditável ERP Tier 1">
  <div className="form-row"><h3>Jornada ERP Tier 1 · 26 checkpoints empresariais</h3>
   <button type="button" className="secondary" onClick={()=>setReload(x=>x+1)}>Revalidar todas as etapas</button></div>
  {error&&<p role="alert">{error}</p>}
  {data&&<>
   <p role="status"><strong>{data.summary.verified}/{data.summary.required} evidências obrigatórias verificadas</strong> · {data.summary.pending} pendências · GO humano pendente.</p>
   <ol>{data.steps.map(x=><li key={x.code}>
    <strong>{x.number}. {x.domain}: {x.label}</strong> · {x.state==='VERIFIED'?'Comprovado':x.state==='NOT_APPLICABLE'?'Não aplicável':'Pendente'}
    <p>{x.detail}</p>
   </li>)}</ol>
   <p>{data.caution}</p>
  </>}
 </section>;
}
