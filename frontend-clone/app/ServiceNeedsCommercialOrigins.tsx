'use client';
import {useEffect,useState} from 'react';
type Proof={sourceType:string;sourceId:string;reference:string;verified:boolean;linkedAt:string};
type Dossier={sources:Proof[];status:string;ownerCanLink:boolean;caution:string;clientName:string};
export default function ServiceNeedsCommercialOrigins({tenantId,needId,revision,onRefresh}:{
 tenantId:string;needId:string;revision:number;onRefresh:()=>void;
}){
 const [data,setData]=useState<Dossier|null>(null),[type,setType]=useState<'proposal'|'contract'|'customer_po'>('proposal');
 const [sourceId,setSourceId]=useState(''),[busy,setBusy]=useState(false),
  [error,setError]=useState(''),[notice,setNotice]=useState(''),[reload,setReload]=useState(0);
 const url='/api/enterprise/tenants/'+encodeURIComponent(tenantId)+'/service-needs/'+encodeURIComponent(needId)+'/commercial-origins';
 useEffect(()=>{const c=new AbortController();
  void fetch(url,{credentials:'same-origin',cache:'no-store',signal:c.signal}).then(async r=>{
   const j=await r.json() as Dossier&{error?:string};
   if(!r.ok)throw Error(j.error??'Origem indisponível');
   if(!c.signal.aborted){setData(j);setError('');}
  }).catch(e=>{if(!c.signal.aborted){setData(null);setError(e instanceof Error?e.message:'Falha comercial.');}});
  return()=>c.abort();
 },[url,revision,reload]);
 async function link(){
  if(busy)return;setBusy(true);setError('');setNotice('');
  try{const r=await fetch(url,{method:'POST',credentials:'same-origin',headers:{'content-type':'application/json'},
   body:JSON.stringify({commandKey:crypto.randomUUID(),sourceType:type,sourceId:sourceId.trim()})});
   const j=await r.json() as Dossier&{error?:string};
   if(!r.ok)throw Error(j.error??'Origem recusada');
   setNotice('Origem comercial nativa vinculada à OS com auditoria imutável.');
   setSourceId('');setReload(v=>v+1);onRefresh();
  }catch(e){setError(e instanceof Error?e.message:'Falha de origem.');}finally{setBusy(false);}
 }
 return <section className="enterprise-governance-panel" aria-label="Origens comerciais nativas">
  <h3>Proposta → contrato → pedido do cliente → OS</h3>
  {error&&<p role="alert">{error}</p>}{notice&&<p role="status">{notice}</p>}
  <p>Cliente jurídico da OS: {data?.clientName??'…'}</p>
  {data?.sources.length?data.sources.map(x=><p key={x.sourceId}>
   <strong>{x.sourceType}</strong> · {x.reference||x.sourceId} · {x.verified?'origem vigente verificada':'origem sem confirmação atual'}
  </p>):<p>Nenhum documento nativo foi vinculado; referências livres não constituem aceite.</p>}
  {data?.ownerCanLink&&<div className="form-row">
   <label>Documento<select value={type} onChange={e=>setType(e.target.value as typeof type)}>
    <option value="proposal">Proposta aceita</option>
    <option value="contract">Contrato ativo</option>
    <option value="customer_po">Pedido recebido do cliente</option>
   </select></label>
   <label>ID nativo do documento<input value={sourceId} onChange={e=>setSourceId(e.target.value)} placeholder="UUID do registro comercial"/></label>
   <button type="button" disabled={busy||!sourceId} onClick={()=>void link()}>Vincular origem verificada</button>
  </div>}
  <p>{data?.caution}</p>
 </section>;
}
