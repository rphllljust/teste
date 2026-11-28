'use client';
import {useEffect,useState} from 'react';
type Line={resourceRef:string;unit:string;quantityMilli:string;linked:boolean;sku:string|null;itemId:string|null};
type State={planRevision:number;ownerCanBind:boolean;materials:Line[];state:string;
 summary:{total:number;linked:number;unmapped:number};caution:string};
type Item={id:string;sku:string;name:string;unit:string};
const endpoint=(t:string,n:string)=>'/api/enterprise/tenants/'+encodeURIComponent(t)+'/service-needs/'+encodeURIComponent(n)+'/material-plan';
const fmt=(v:string)=>(Number(v)/1000).toLocaleString('pt-BR',{maximumFractionDigits:3});
export default function ServiceNeedsMaterialPlanPanel({tenantId,needId,revision=0,onRefresh}:{
 tenantId:string;needId:string;revision?:number;onRefresh:()=>void;
}){
 const [data,setData]=useState<State|null>(null),[items,setItems]=useState<Item[]>([]);
 const [selection,setSelection]=useState<Record<string,string>>({});
 const [error,setError]=useState(''),[notice,setNotice]=useState(''),[busy,setBusy]=useState(false),[reload,setReload]=useState(0);
 useEffect(()=>{
  const ac=new AbortController();setData(null);
  void fetch(endpoint(tenantId,needId),{credentials:'same-origin',cache:'no-store',signal:ac.signal})
   .then(async r=>{const x=await r.json() as State&{error?:string};
    if(!r.ok)throw Error(x.error??'Planejamento de materiais indisponível.');
    if(!ac.signal.aborted){setData(x);setError('');}
    if(!x.ownerCanBind)return;
    const stock=await fetch('/api/inventory?page=1',{credentials:'same-origin',signal:ac.signal});
    const body=await stock.json() as {items?:Item[];error?:string};
    if(!stock.ok)throw Error(body.error??'Catálogo indisponível.');
    if(!ac.signal.aborted)setItems(body.items??[]);
   }).catch(e=>{if(!ac.signal.aborted)setError(e instanceof Error?e.message:'Falha de catálogo.');});
  return()=>ac.abort();
 },[tenantId,needId,revision,reload]);
 async function bind(line:Line){
  const itemId=selection[line.resourceRef+'\u0000'+line.unit];
  if(!itemId||busy)return;setBusy(true);setError('');setNotice('');
  try{
   const req=await fetch(endpoint(tenantId,needId),{method:'POST',credentials:'same-origin',
    headers:{'content-type':'application/json'},
    body:JSON.stringify({commandKey:crypto.randomUUID(),resourceRef:line.resourceRef,unit:line.unit,itemId})});
   const x=await req.json() as State&{error?:string};
   if(!req.ok)throw Error(x.error??'Vínculo recusado.');
   setNotice('SKU vinculado à revisão '+x.planRevision+' do planejamento com trilha imutável.');
   setReload(r=>r+1);onRefresh();
  }catch(e){setError(e instanceof Error?e.message:'Erro de vinculação.');}
  finally{setBusy(false);}
 }
 return <section className="enterprise-governance-panel" aria-label="Rastreabilidade dos materiais planejados">
  <div className="form-row"><h3>Plano → SKU real · revisão auditável</h3>
   <button type="button" className="secondary" disabled={busy} onClick={()=>setReload(x=>x+1)}>Revalidar cadastro</button></div>
  {error&&<p role="alert" className="form-error">{error}</p>}
  {notice&&<p role="status">{notice}</p>}
  {!data&&!error&&<p>Consultando plano de materiais…</p>}
  {data&&<>
   <p><strong>{data.summary.linked}/{data.summary.total}</strong> linhas materiais com vínculo auditável ao SKU.
    {data.summary.unmapped>0?' Faltam correspondências de cadastro antes de certificação Tier 1.':''}</p>
   {data.materials.map(line=>{
    const key=line.resourceRef+'\u0000'+line.unit;
    return <div className="enterprise-governance-panel" key={key}>
     <strong>{line.resourceRef}</strong> · {fmt(line.quantityMilli)} {line.unit}
     {line.linked?<p>SKU: {line.sku} · vínculo imutável registrado</p>:
      data.ownerCanBind?<div className="form-row">
       <label>SKU da mesma unidade<select value={selection[key]??''} onChange={e=>setSelection(s=>({...s,[key]:e.target.value}))}>
        <option value="">Selecione o material cadastrado</option>
        {items.filter(i=>i.unit===line.unit).map(i=><option key={i.id} value={i.id}>{i.sku} · {i.name}</option>)}
       </select></label>
       <button type="button" disabled={busy||!selection[key]} onClick={()=>void bind(line)}>Vincular SKU à versão do plano</button>
      </div>:<p>Vínculo ausente. Apenas o titular da OS pode registrá-lo.</p>}
    </div>;
   })}
   <p>{data.caution}</p>
  </>}
 </section>;
}
