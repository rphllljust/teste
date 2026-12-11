'use client';
import {useState} from 'react';
type Preview={item:{sku:string;unit:string};requestedMilli:string;physicalMilli:string;
 committedMilli:string;availableMilli:string;shortageMilli:string;forecastIncomingMilli:string;
 replenishmentToMaintainSafetyMilli:string;canReserve:boolean;overduePurchaseOrderLines:number;caution:string};
const f=(value:string)=>(Number(value)/1000).toLocaleString('pt-BR',{maximumFractionDigits:3});
export default function ServiceNeedsStockPreflight({itemId,orderId}:{itemId:string;orderId:string|null}){
 const [requested,setRequested]=useState('1'),[preview,setPreview]=useState<Preview|null>(null),[error,setError]=useState(''),[busy,setBusy]=useState(false);
 async function check(){
  if(busy)return;setBusy(true);setError('');setPreview(null);
  try{
   const r=await fetch('/api/inventory/commitment-preflight',{method:'POST',credentials:'same-origin',
    headers:{'content-type':'application/json'},body:JSON.stringify({itemId,requested,...(orderId?{orderId}:{})})});
   const x=await r.json() as Preview&{error?:string};
   if(!r.ok)throw Error(x.error??'Consulta de estoque recusada.');
   setPreview(x);
  }catch(e){setError(e instanceof Error?e.message:'Falha de disponibilidade.');}
  finally{setBusy(false);}
 }
 return <div className="enterprise-governance-panel" aria-label="Consulta de disponibilidade e reposição">
  <h4>Estoque prometível e necessidade de compras</h4>
  <label>Quantidade necessária<input value={requested} onChange={e=>{setRequested(e.target.value);setPreview(null);}} inputMode="decimal"/></label>
  <button type="button" className="secondary" disabled={busy} onClick={()=>void check()}>Consultar estoque, reservas e POs</button>
  {error&&<p role="alert">{error}</p>}
  {preview&&<div role="status">
   <strong>{preview.canReserve?'Quantidade física disponível':'Ruptura de estoque identificada'} · {preview.item.sku}</strong>
   <p>Físico {f(preview.physicalMilli)} {preview.item.unit}; comprometido {f(preview.committedMilli)}; livre {f(preview.availableMilli)}</p>
   <p>Falta {f(preview.shortageMilli)}; compras sugeridas para manter segurança {f(preview.replenishmentToMaintainSafetyMilli)}</p>
   <p>Entrada apenas prevista em PO: {f(preview.forecastIncomingMilli)}; linhas vencidas: {preview.overduePurchaseOrderLines}</p>
   <small>{preview.caution}</small>
  </div>}
 </div>;
}
