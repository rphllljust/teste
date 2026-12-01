'use client';
import {useEffect,useState} from 'react';
type Proof={status:string;actual:{
 billedScaled:string;payableAttributedScaled:string;materialsEstimatedScaled:string;
 unvaluedEventCount:number;consumptionEventCount:number;contributionFromAttributedAPScaled:string};
 planned:{manualEstimateScaled:string|null;pricedLinesTotalScaled:string};
 materialEvidence:Array<{sku:string;quantityMilli:string;estimatedCostScaled:string|null;caution:string}>;
 warnings:string[]};
function money(s:string|null|undefined){if(s==null)return 'Não informado';
 const neg=s.startsWith('-'),v=BigInt(s),absolute=v<0n?-v:v;
 return (neg?'-':'')+'R$ '+(absolute/10000n).toLocaleString('pt-BR')+','+
  (absolute%10000n).toString().padStart(4,'0');
}
export default function ServiceCostToServe({tenantId,needId,revision=0}:{
 tenantId:string;needId:string;revision?:number;
}){
 const [data,setData]=useState<Proof|null>(null),[error,setError]=useState(''),[reload,setReload]=useState(0);
 const url='/api/enterprise/tenants/'+encodeURIComponent(tenantId)+'/service-needs/'+encodeURIComponent(needId)+'/cost-to-serve';
 useEffect(()=>{const ac=new AbortController();void fetch(url,{credentials:'same-origin',cache:'no-store',signal:ac.signal})
  .then(async r=>{const d=await r.json() as Proof&{error?:string};
   if(!r.ok)throw Error(d.error??'Custos indisponíveis');
   if(!ac.signal.aborted){setData(d);setError('');}
  }).catch(e=>{if(!ac.signal.aborted){setError(e instanceof Error?e.message:'Falha em custos');setData(null);}});
  return()=>ac.abort();
 },[url,revision,reload]);
 return <section className="enterprise-governance-panel" aria-label="Custo para servir comprovado">
  <div className="form-row"><h3>Custo para servir · OS → estoque → compras → contas a pagar → faturamento</h3>
   <button type="button" className="secondary" onClick={()=>setReload(v=>v+1)}>Revalidar custos</button></div>
  {error&&<p role="alert">{error}</p>}
  {data?.actual&&<>
   <p>Receita faturada: <strong>{money(data.actual.billedScaled)}</strong> · custos de AP atribuídos: <strong>{money(data.actual.payableAttributedScaled)}</strong></p>
   <p>Contribuição parcial AP: {money(data.actual.contributionFromAttributedAPScaled)}. Estimativa gerencial dos materiais consumidos: {money(data.actual.materialsEstimatedScaled)}.</p>
   <p>Consumos sem preço de aquisição comprovado: {data.actual.unvaluedEventCount}/{data.actual.consumptionEventCount}</p>
   <p>Custo comercial orçado: {money(data.planned.pricedLinesTotalScaled)} · estimativa aprovada na análise: {money(data.planned.manualEstimateScaled)}</p>
   <details><summary>Consumos e rastreio de valor</summary>
    {data.materialEvidence.map((x,i)=><p key={i}>{x.sku} · {x.quantityMilli} milésimos · {money(x.estimatedCostScaled)} · {x.caution}</p>)}
   </details>
  </>}
  {data?.warnings.map((x,i)=><p key={i}>{x}</p>)}
 </section>;
}
