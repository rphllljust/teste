'use client';
import {useEffect,useState} from 'react';
type Material={id:string;itemId:string;sku:string;name:string;unit:string;plannedMilli:string;linkedPurchaseMilli:string;
 coveredByPurchaseOrders:boolean;physicallyProvenUpperBoundMilli:string;warning:string};
type PO={purchaseLineId:string;reference:string;sku:string;itemId:string;status:string;orderedMilli:string;committedMilli:string;acceptedMilli:string;receivedStockMilli:string};
type D={planRevision:number;materials:Material[];openPurchaseLines:PO[];ownerCanLink:boolean;links:unknown[];
 summary:{covered:number;materials:number};caution:string};
const fmt=(s:string)=>(Number(s)/1000).toLocaleString('pt-BR',{maximumFractionDigits:3});
export default function ServiceNeedsSupplyDemand({tenantId,needId,revision,onRefresh}:{
 tenantId:string;needId:string;revision:number;onRefresh:()=>void;
}){
 const [data,setData]=useState<D|null>(null),[binding,setBinding]=useState(''),[purchaseLine,setPurchaseLine]=useState(''),
 [qty,setQty]=useState('1'),[error,setError]=useState(''),[notice,setNotice]=useState(''),
 [busy,setBusy]=useState(false),[reload,setReload]=useState(0);
 const url='/api/enterprise/tenants/'+encodeURIComponent(tenantId)+'/service-needs/'+encodeURIComponent(needId)+'/supply-demand';
 useEffect(()=>{const c=new AbortController();
  void fetch(url,{credentials:'same-origin',cache:'no-store',signal:c.signal}).then(async r=>{
   const d=await r.json() as D&{error?:string};if(!r.ok)throw Error(d.error??'Demanda indisponível');
   if(!c.signal.aborted){setData(d);setError('');}
  }).catch(e=>{if(!c.signal.aborted){setData(null);setError(e instanceof Error?e.message:'Falha de compras');}});
  return()=>c.abort();
 },[url,revision,reload]);
 async function allocate(){if(busy)return;
  const m=qty.trim().match(/^(\d{1,9})(?:[,.](\d{1,3}))?$/),amount=m?Number(m[1])*1000+Number((m[2]??'').padEnd(3,'0')):0;
  if(!amount){setError('Quantidade inválida');return;}
  setBusy(true);setError('');setNotice('');
  try{const r=await fetch(url,{method:'POST',credentials:'same-origin',
   headers:{'content-type':'application/json'},
   body:JSON.stringify({commandKey:crypto.randomUUID(),materialBindingId:binding,purchaseOrderLineId:purchaseLine,quantityMilli:amount})});
   const d=await r.json() as D&{error?:string};if(!r.ok)throw Error(d.error??'Reserva documental rejeitada');
   setNotice('Compromisso de compra vinculado à revisão do plano. Recebimento físico permanece independente.');
   setReload(x=>x+1);onRefresh();
  }catch(e){setError(e instanceof Error?e.message:'Alocação rejeitada');}finally{setBusy(false);}
 }
 const material=data?.materials.find(x=>x.id===binding);
 return <section className="enterprise-governance-panel" aria-label="Compras vinculadas ao plano da OS">
  <h3>Demanda operacional → pedido de compra → recebimento</h3>
  {error&&<p role="alert">{error}</p>}{notice&&<p role="status">{notice}</p>}
  {data&&<><p>Itens cobertos documentalmente: {data.summary.covered}/{data.summary.materials}. Compras ainda não recebidas não são estoque.</p>
   {data.materials.map(x=><p key={x.id}>{x.sku} · planejado {fmt(x.plannedMilli)} {x.unit} · comprado {fmt(x.linkedPurchaseMilli)} · {x.coveredByPurchaseOrders?'coberto por PO':'compra pendente'} · recebimento conciliado limitado {fmt(x.physicallyProvenUpperBoundMilli)} {x.unit} (não reservado)</p>)}
   {data.ownerCanLink&&<div className="form-row">
    <label>Material da revisão<select value={binding} onChange={e=>{setBinding(e.target.value);setPurchaseLine('');}}>
     <option value="">Selecione SKU do plano</option>{data.materials.map(x=><option key={x.id} value={x.id}>{x.sku} · {x.name}</option>)}</select></label>
    <label>Linha de PO aprovada<select value={purchaseLine} onChange={e=>setPurchaseLine(e.target.value)}>
     <option value="">Selecione compra real</option>{data.openPurchaseLines.filter(x=>!material||x.itemId===material.itemId).map(x=>
      <option key={x.purchaseLineId} value={x.purchaseLineId}>{x.reference} · {x.sku} · {x.status}</option>)}</select></label>
    <label>Quantidade<input value={qty} onChange={e=>setQty(e.target.value)} inputMode="decimal"/></label>
    <button type="button" disabled={busy||!binding||!purchaseLine} onClick={()=>void allocate()}>Vincular compra à OS</button>
   </div>}
   <p>{data.caution}</p>
  </>}
 </section>;
}
