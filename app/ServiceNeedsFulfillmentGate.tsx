'use client';
import {useEffect,useState} from 'react';
type Row={code:string;ok:boolean;phase:string;detail:string;recorded:number;required:number};
type Dossier={status:string;findings:Row[];materialLines:Array<{resourceRef:string;unit:string;plannedMilli:string;reservedMilli:string;ok:boolean}>;
 resourceLines:Array<{kind:string;resourceRef:string;ok:boolean}>;caution:string;checkedAt:string};
export default function ServiceNeedsFulfillmentGate({tenantId,needId,revision=0}:{
 tenantId:string;needId:string;revision?:number;
}){
 const [data,setData]=useState<Dossier|null>(null),[error,setError]=useState(''),[reload,setReload]=useState(0);
 useEffect(()=>{
  const abort=new AbortController();
  void fetch('/api/enterprise/tenants/'+encodeURIComponent(tenantId)+'/service-needs/'+
   encodeURIComponent(needId)+'/fulfillment-readiness',{
    credentials:'same-origin',cache:'no-store',signal:abort.signal})
   .then(async r=>{const x=await r.json() as Dossier&{error?:string};
    if(!r.ok)throw Error(x.error??'Prontidão indisponível.');
    if(!abort.signal.aborted){setData(x);setError('');}
   }).catch(e=>{if(!abort.signal.aborted){setData(null);setError(e instanceof Error?e.message:'Falha na prontidão.');}});
  return()=>abort.abort();
 },[tenantId,needId,revision,reload]);
 return <section className="enterprise-governance-panel" aria-label="Gate de prontidão operacional por OS">
  <div className="form-row"><h3>Pré-GO operacional · evidência ponta a ponta</h3>
   <button type="button" className="secondary" onClick={()=>setReload(x=>x+1)}>Revalidar evidências</button></div>
  {error&&<p role="alert">{error}</p>}
  {!data&&!error&&<p role="status">Conferindo compras, capacidade, autorização e equipe…</p>}
  {data&&<>
   <p role="status"><strong>{data.status==='OPERATIONALLY_READY'?'Pré-condições documentais observadas':'Pendências impeditivas identificadas'}</strong>
    {' · '}Este painel não libera a OS automaticamente.</p>
   <ol>{data.findings.map(f=><li key={f.code}>
    <strong>{f.ok?'Conforme':'Pendente'} · {f.code}</strong>
    <p>{f.detail} {f.required>0?'('+f.recorded+'/'+f.required+')':''}</p>
   </li>)}</ol>
   <details><summary>Correspondência item a item</summary>
    {data.materialLines.map(x=><p key={x.resourceRef+x.unit}>{x.resourceRef} · {x.unit} · planejado {x.plannedMilli} milésimos, reservado {x.reservedMilli} milésimos · {x.ok?'coberto':'pendente'}</p>)}
    {data.resourceLines.map((x,i)=><p key={x.kind+x.resourceRef+i}>{x.kind} · {x.resourceRef} · {x.ok?'alocado':'sem alocação cadastral exata'}</p>)}
   </details>
   <p>{data.caution}</p>
  </>}
 </section>;
}
