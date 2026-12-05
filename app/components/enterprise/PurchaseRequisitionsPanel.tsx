'use client';
import {useCallback,useEffect,useRef,useState,type FormEvent} from 'react';
import {enterpriseApi,useEnterpriseCommand} from './useEnterpriseCommand';

type Supplier={id:string;legalName:string};
type Item={id:string;sku:string;name:string;unit:string};
type Req={id:string;orderId:string|null;supplierId:string;reference:string;justification:string;
 status:'draft'|'approved'|'converted'|'cancelled';rowVersion:number;
 approvedBy:string|null;purchaseOrderId:string|null;createdAt:string;lineCount:number};
type Detail={requisition:Req;lines:Array<{id:string;itemId:string;sku:string;name:string;
 quantityMilli:number;unitPriceScaled:number}>;history:Array<{id:string;action:string;rowVersion:number;
 reason:string|null;createdAt:string}>;pageInfo:{hasMore:boolean;page:number}};
type Page={items:Req[];pageInfo:{page:number;pageSize:number;hasMore:boolean;total:number}};
/** Reject malformed or cross-page list projections instead of presenting false empty states. */
export function validateRequisitionPage(value:unknown,page:number):value is Page {
 const report=value as Partial<Page>|null;
 if(!report||!Array.isArray(report.items)||!report.pageInfo)return false;
 const info=report.pageInfo;
 if(info.page!==page||info.pageSize!==25||!Number.isSafeInteger(info.total)||info.total<0||
  typeof info.hasMore!=='boolean'||report.items.length>25||report.items.length>info.total)return false;
 if(info.hasMore!==(info.page*info.pageSize<info.total))return false;
 const remaining=Math.max(0,info.total-(info.page-1)*info.pageSize);
 if(report.items.length!==Math.min(info.pageSize,remaining))return false;
 return report.items.every(row=>row&&typeof row.id==='string'&&!!row.id&&
  typeof row.reference==='string'&&Number.isSafeInteger(row.rowVersion)&&row.rowVersion>0&&
  ['draft','approved','converted','cancelled'].includes(row.status));
}
export function selectableRequisitionOrder(status:string):boolean {
 return !['completed','cancelled'].includes(status.toLowerCase());
}
type Row={id:string;itemId:string;quantity:string;price:string};
const blank=():Row=>({id:crypto.randomUUID(),itemId:'',quantity:'',price:''});
function scaled(s:string,factor:number){
 if(!/^(?:0|[1-9]\d{0,9})(?:[,.]\d{1,4})?$/.test(s.trim()))throw Error('Quantidade ou valor unitário inválido.');
 const n=Number(s.replace(',','.'))*factor;
 if(!Number.isSafeInteger(Math.round(n))||n<=0||Math.round(n)>2147483647)
  throw Error('Quantidade ou valor fora do limite financeiro.');
 return Math.round(n);
}
/** Validate the persisted requisition, its version and any converted purchase order. */
export function confirmedRequisitionReceipt(value:unknown,body:Record<string,unknown>,decision=false):boolean {
 const receipt=value as {ok?:unknown;resource?:{type?:unknown;id?:unknown;rowVersion?:unknown;status?:unknown};purchaseOrderId?:unknown};
 const resource=receipt?.resource;
 const action=decision?body.decision:body.action;
 const id=decision?body.requisitionId:body.id;
 const version=action==='create'?1:Number(body.expectedVersion)+1;
 const state=action==='create'?'draft':action==='approve'?'approved':
  action==='reject'||action==='cancel'?'cancelled':action==='convert'?'converted':null;
 return receipt?.ok===true&&resource?.type==='purchaseRequisition'&&resource.id===id&&
  Number.isSafeInteger(version)&&resource.rowVersion===version&&resource.status===state&&
  (action!=='convert'||receipt.purchaseOrderId===body.purchaseOrderId);
}
export default function PurchaseRequisitionsPanel({suppliers,items,onOpenPurchaseOrder}:{
 suppliers:Supplier[];items:Item[];onOpenPurchaseOrder?:(id:string)=>void;
}){
 const {run}=useEnterpriseCommand(),purchaseIds=useRef<Record<string,string>>({});
 const [page,setPage]=useState(1),[status,setStatus]=useState('all'),[search,setSearch]=useState(''),[revision,setRevision]=useState(0);
 const [data,setData]=useState<Page|null>(null),[selected,setSelected]=useState<string|null>(null);
 const [detail,setDetail]=useState<Detail|null>(null),[detailLoading,setDetailLoading]=useState(false);
 const [rows,setRows]=useState<Row[]>([blank()]);
 const [newId,setNewId]=useState(()=>crypto.randomUUID()),[creating,setCreating]=useState(false);
 const [decision,setDecision]=useState<'approve'|'reject'|null>(null),[reason,setReason]=useState('');
 const [loading,setLoading]=useState(true),[busy,setBusy]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState('');
 const [orders,setOrders]=useState<Array<{id:string;title:string;status:string}>>([]);
 const [ordersIssue,setOrdersIssue]=useState('');
 const reload=useCallback(async(signal?:AbortSignal)=>{
  const [requisitions,orderList]=await Promise.allSettled([
   enterpriseApi<unknown>('/api/procurement/requisitions?'+new URLSearchParams({page:String(page),status,q:search}),{signal}),
   enterpriseApi<{items:Array<{id:string;title:string;status:string}>}>('/api/orders?page=1&pageSize=50',{signal}),
  ]);
  if(signal?.aborted)return;
  if(requisitions.status==='rejected')throw requisitions.reason;
  if(!validateRequisitionPage(requisitions.value,page))
   throw Error('Página de requisições inválida ou divergente. Nenhum documento será presumido.');
  setData(requisitions.value);
  if(orderList.status==='fulfilled'&&Array.isArray(orderList.value?.items)){
   setOrders(orderList.value.items);
   setOrdersIssue('');
  }else{
   setOrders([]);
   setOrdersIssue('A consulta de ordens vinculáveis falhou. Requisições disponíveis continuam acessíveis, mas a seleção de OS está indisponível.');
  }
 },[page,status,search]);
 useEffect(()=>{const c=new AbortController();queueMicrotask(()=>{if(c.signal.aborted)return;setLoading(true);setError('');
  void reload(c.signal).catch(e=>{if(!c.signal.aborted){setData(null);setError(e instanceof Error?e.message:'Requisições indisponíveis.');}})
   .finally(()=>{if(!c.signal.aborted)setLoading(false);});});return()=>c.abort();
 },[reload,revision]);
 useEffect(()=>{const c=new AbortController();queueMicrotask(()=>{if(c.signal.aborted)return;
  setDetail(null);setDecision(null);
  if(!selected){setDetailLoading(false);return;}
  setDetailLoading(true);
  void enterpriseApi<Detail>('/api/procurement/requisitions/'+encodeURIComponent(selected),{signal:c.signal})
   .then(v=>{if(v.requisition?.id!==selected)throw Error('Requisição divergente devolvida pelo servidor.');
    if(!c.signal.aborted)setDetail(v);})
   .catch(e=>{if(!c.signal.aborted)setError(e instanceof Error?e.message:'Documento indisponível.');})
   .finally(()=>{if(!c.signal.aborted)setDetailLoading(false);});
  });return()=>c.abort();
 },[selected,revision]);
 const doCommand=async(url:string,body:Record<string,unknown>)=>{
  if(busy)return false;setBusy(true);setError('');setNotice('');
  try{
   const receipt=await run<unknown>(url,body);
   if(!confirmedRequisitionReceipt(receipt,body,url==='/api/procurement/requisition-decisions'))
    throw Error('O servidor não confirmou a identidade, versão e estado da requisição. Consulte o histórico antes de reenviar.');
   setNotice('Decisão registrada com versão e trilha de eventos.');setRevision(n=>n+1);
   return true;
  }catch(e){setError(e instanceof Error?e.message:'Comando recusado.');return false;}
  finally{setBusy(false);}
 };
 async function create(e:FormEvent<HTMLFormElement>){
  e.preventDefault();const f=new FormData(e.currentTarget);
  try{
   if(new Set(rows.map(r=>r.itemId)).size!==rows.length)throw Error('Um material não pode constar duas vezes.');
   const lines=rows.map(r=>({id:r.id,itemId:r.itemId,quantityMilli:scaled(r.quantity,1000),
    unitPriceScaled:scaled(r.price,10000),discountScaled:0,taxScaled:0}));
   const done=await doCommand('/api/procurement/requisitions',{
    action:'create',id:newId,orderId:String(f.get('orderId')||'')||null,
    supplierId:String(f.get('supplierId')||''),reference:String(f.get('reference')||''),
    justification:String(f.get('justification')||''),expectedOn:String(f.get('expectedOn')||''),
    freightScaled:0,additionalCostsScaled:0,lines});
   if(done){setSelected(newId);setNewId(crypto.randomUUID());setRows([blank()]);setCreating(false);setPage(1);}
  }catch(e){setError(e instanceof Error?e.message:'Requisição inválida.');}
 }
 async function decide(e:FormEvent<HTMLFormElement>){
  e.preventDefault();if(busy||detailLoading||detail?.requisition.id!==selected||!decision)return;
  const done=await doCommand('/api/procurement/requisition-decisions',{
   requisitionId:detail.requisition.id,expectedVersion:detail.requisition.rowVersion,decision,reason});
  if(done){setDecision(null);setReason('');}
 }
 async function convert(r:Req){
  const purchaseOrderId=purchaseIds.current[r.id]??(purchaseIds.current[r.id]=crypto.randomUUID());
  const done=await doCommand('/api/procurement/requisitions',{
   action:'convert',id:r.id,expectedVersion:r.rowVersion,purchaseOrderId});
  if(done){delete purchaseIds.current[r.id];onOpenPurchaseOrder?.(purchaseOrderId);}
 }
 const current=detail?.requisition.id===selected?detail.requisition:(data?.items.find(x=>x.id===selected)??null);
 return <section className="linked-info" aria-label="Requisições de compra e aprovações">
  <div className="list-title"><div><h3>Requisições de compra</h3><p>Necessidade → autorização motivada → pedido → recebimento físico e obrigação documental.</p></div>
   <button type="button" className="primary" onClick={()=>setCreating(v=>!v)} disabled={busy}>Nova requisição</button></div>
  <div className="worklist-tools"><label>Buscar referência<input value={search} onChange={e=>{setSearch(e.target.value);setPage(1);}} placeholder="Requisição ou justificativa"/></label><label>Estado <select value={status} onChange={e=>{setStatus(e.target.value);setPage(1);}}>
    <option value="all">Todas</option><option value="draft">Aguardando decisão</option>
    <option value="approved">Aprovadas</option><option value="converted">Pedidos formados</option>
    <option value="cancelled">Rejeitadas/canceladas</option></select></label>
    <button type="button" className="secondary" disabled={busy} onClick={()=>setRevision(n=>n+1)}>Atualizar</button></div>
  {error&&<p className="form-error" role="alert">{error}</p>}{notice&&<p role="status">{notice}</p>}
  {loading?<p role="status">Consultando requisições…</p>:!data?null:!data.items.length?<p>Nenhuma requisição para os filtros atuais.</p>:
   data.items.map(r=><article className="event-row" key={r.id}>
    <button type="button" className="text-button" onClick={()=>{setSelected(r.id);setDecision(null);}}>
     {r.reference} · {r.status}</button>
    <small>{r.lineCount} item(ns) · {r.orderId?'OS '+r.orderId.slice(0,8):'Sem OS'} · {r.createdAt}</small>
    {r.status==='converted'&&r.purchaseOrderId&&<button className="secondary" type="button" onClick={()=>onOpenPurchaseOrder?.(r.purchaseOrderId!)}>Abrir pedido formado</button>}
    {r.status==='approved'&&<button type="button" className="primary" disabled={busy} onClick={()=>void convert(r)}>Converter em pedido de compra</button>}
   </article>)}
  <footer className="pagination"><span>Página {page} · {data?.pageInfo.total??0} requisições</span>
   <button type="button" className="secondary" disabled={page===1||loading} onClick={()=>setPage(p=>p-1)}>Anterior</button>
   <button type="button" className="secondary" disabled={loading||!data?.pageInfo.hasMore} onClick={()=>setPage(p=>p+1)}>Próxima</button></footer>
  {selected&&detailLoading&&<p role="status">Carregando itens e versão atual da requisição…</p>}
   {current&&detail&&!detailLoading&&detail.requisition.id===current.id&&<details open className="linked-info">
   <summary>Objeto de negócio · {detail.requisition.reference}</summary>
   <p>{detail.requisition.justification}</p>
   <p>Fornecedor: {suppliers.find(x=>x.id===detail.requisition.supplierId)?.legalName??detail.requisition.supplierId}</p>
   <p>{detail.lines.length} itens persistidos</p>
   {detail.lines.map(l=><p key={l.id}>{l.sku} · {l.name} · {l.quantityMilli/1000} · unitário {l.unitPriceScaled/10000}</p>)}
   {detail.requisition.status==='draft'&&<div className="worklist-tools">
    <button type="button" onClick={()=>{setDecision('approve');setReason('');}}>Aprovar materiais</button>
    <button type="button" className="secondary" onClick={()=>{setDecision('reject');setReason('');}}>Rejeitar com motivo</button>
   </div>}
   {decision&&<form onSubmit={e=>void decide(e)}><h4>{decision==='approve'?'Decisão de aprovação':'Rejeição formal'}</h4>
    <label>Justificativa<textarea minLength={10} maxLength={1200} required value={reason} onChange={e=>setReason(e.target.value)}/></label>
    <footer><button type="button" className="secondary" onClick={()=>setDecision(null)}>Voltar</button>
     <button className="primary" disabled={busy}>Confirmar decisão</button></footer></form>}
   <details><summary>Histórico da requisição</summary>{detail.history.length?detail.history.map(h=><p key={h.id}>
    {h.action} · versão {h.rowVersion} · {h.createdAt}{h.reason?' · '+h.reason:''}</p>):<p>Nenhum evento.</p>}</details>
  </details>}
  {creating&&<form className="linked-info" onSubmit={e=>void create(e)}>
   <h4>Nova necessidade de suprimento</h4>
   <label>Referência<input name="reference" required minLength={3} maxLength={160}/></label>
   <label>Fornecedor ativo<select name="supplierId" required defaultValue=""><option value="" disabled>Selecione</option>
    {suppliers.map(s=><option value={s.id} key={s.id}>{s.legalName}</option>)}</select></label>
   {ordersIssue&&<p className="form-error" role="alert">{ordersIssue}</p>}
   <label>OS vinculada (opcional)<select name="orderId" disabled={!!ordersIssue}><option value="">Sem OS vinculada</option>
    {orders.filter(o=>selectableRequisitionOrder(o.status)).map(o=><option value={o.id} key={o.id}>{o.title}</option>)}</select></label>
   <label>Data necessária<input type="date" name="expectedOn" required/></label>
   <label>Justificativa<textarea name="justification" required minLength={8} maxLength={1000}/></label>
   <h4>Itens e quantidades autorizáveis</h4>
   {rows.map((r,i)=><div className="form-row" key={r.id}>
    <label>Material {i+1}<select value={r.itemId} required onChange={e=>setRows(xs=>xs.map(x=>x.id===r.id?{...x,itemId:e.target.value}:x))}>
     <option value="">Selecione</option>{items.map(x=><option value={x.id} key={x.id}>{x.sku} · {x.name} ({x.unit})</option>)}</select></label>
    <label>Quantidade<input required inputMode="decimal" value={r.quantity} onChange={e=>setRows(xs=>xs.map(x=>x.id===r.id?{...x,quantity:e.target.value}:x))}/></label>
    <label>Preço unitário (R$)<input required inputMode="decimal" value={r.price} onChange={e=>setRows(xs=>xs.map(x=>x.id===r.id?{...x,price:e.target.value}:x))}/></label>
    {rows.length>1&&<button type="button" className="secondary" onClick={()=>setRows(xs=>xs.filter(x=>x.id!==r.id))}>Remover</button>}
   </div>)}
   <button type="button" className="secondary" disabled={rows.length>=30} onClick={()=>setRows(xs=>[...xs,blank()])}>Adicionar item</button>
   <footer><button type="button" className="secondary" onClick={()=>setCreating(false)}>Cancelar</button>
    <button className="primary" disabled={busy||!suppliers.length||!items.length}>Registrar requisição</button></footer>
  </form>}
 </section>;
}
