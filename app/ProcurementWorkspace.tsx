'use client';
import {useEffect,useRef,useState,type FormEvent} from 'react';
import {Activity,ArrowRight,Building2,Check,ChevronRight,Clock3,FilePlus2,PackageCheck,Plus,Search,Truck,X} from 'lucide-react';
import { EnterprisePageHeader, EmptyState } from './components/enterprise/EnterprisePrimitives';
import ProcureToPayDossierBoard from './ProcureToPayDossierBoard';
import PurchaseRequisitionsPanel from './components/enterprise/PurchaseRequisitionsPanel';
import { readApiJson } from '../lib/api/client-response';
import { createEnterpriseReadScope } from '../lib/api/enterprise-read-scope';
import { formatCivilDatePTBR } from '../lib/ui/civil-date';

type Order={id:string;supplierId:string;reference:string;total:number;expectedOn:string;status:'draft'|'approved'|'received'|'cancelled';rowVersion:number;supplier:string;lineCount:number;quantity:number;receivedQuantity:number};
type Item={id:string;sku:string;name:string;unit:string};type Supplier={id:string;legalName:string;document:string};
type Data={items:Order[];page:number;total:number;hasMore:boolean;summary:{total:number;draft:number;approved:number};suppliers:Supplier[];inventoryItems:Item[]};
type Line={id:string;itemId:string;quantity:string;unitPrice:string;discount:string;tax:string};
type DLine={id:string;item:string;sku:string;unit:string;quantity:number;receivedQuantity:number;rejectedQuantity:number;subtotal:number};
type Detail={order:Order;lines:DLine[];receipts:{id:string;reference:string;createdAt:string;acceptedQuantity:number;rejectedQuantity:number}[];reconciled:boolean};
type MatchedDocument={id:string;documentNumber:string;issueDate:string;dueDate:string;amount:number;payableId:string;journalId:string|null};
type InvoiceView={invoice:MatchedDocument|null;eligibility:string};
type Action={type:'supplier'}|{type:'order'}|{type:'command';command:'approve'|'cancel';order:Order}|{type:'receive';order:Order;detail:Detail}|{type:'supplierInvoice';order:Order};
const money=new Intl.NumberFormat('pt-BR',{style:'currency',currency:'BRL'}),number=new Intl.NumberFormat('pt-BR',{maximumFractionDigits:3});
const stateLabel={draft:'Em preparação',approved:'Aprovado',received:'Recebido',cancelled:'Cancelado'};
const fresh=():Line=>({id:crypto.randomUUID(),itemId:'',quantity:'',unitPrice:'',discount:'0',tax:'0'});
async function api<T>(url:string,options?:RequestInit){return readApiJson<T>(await fetch(url,options),'Operação indisponível.');}
type ProcurementReceipt={ok?:boolean;resource?:{type?:string;id?:string;orderId?:string;rowVersion?:number;payableId?:string}};
export function confirmedProcurementReceipt(receipt:ProcurementReceipt,action:Action,key:string){
 if(receipt.ok!==true)return false;
 const resource=receipt.resource;
 if(!resource)return false;
 if(action.type==='supplier')return resource.type==='supplier'&&resource.id===key&&resource.rowVersion===1;
 if(action.type==='order')return resource.type==='supplierPurchaseOrder'&&resource.id===key&&resource.rowVersion===1;
 if(action.type==='receive')return resource.type==='procurementReceipt'&&resource.orderId===action.order.id&&typeof resource.id==='string'&&resource.id.length>0;
 if(action.type==='supplierInvoice')return resource.type==='procurementSupplierInvoice'&&resource.id===key&&resource.payableId===key&&resource.orderId===action.order.id;
 return resource.type==='supplierPurchaseOrder'&&resource.id===action.order.id&&resource.rowVersion===action.order.rowVersion+1;
}
export function chooseProcurementSelection(current:string,items:Pick<Order,'id'>[],initialOrderId:string,linkedOrderId:string){
 if(current&&(current===initialOrderId||current===linkedOrderId||items.some(o=>o.id===current)))return current;
 return items[0]?.id??'';
}
function ProcurementWorkspaceView({initialOrderId,onOpenPayable,onNavigate}:{initialOrderId?:string;onOpenPayable?:(id:string)=>void;onNavigate?:(module:string)=>void}){
 const[data,setData]=useState<Data>(),[selectedId,setSelectedId]=useState(initialOrderId??''),[detail,setDetail]=useState<Detail>(),[invoiceView,setInvoiceView]=useState<InvoiceView>(),[query,setQuery]=useState(''),[status,setStatus]=useState(''),[page,setPage]=useState(1),[refresh,setRefresh]=useState(0),[action,setAction]=useState<Action>(),[saving,setSaving]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState('');const[lines,setLines]=useState<Line[]>([fresh()]);const[activeTab,setActiveTab]=useState<'overview'|'items'|'documents'|'chain'>('overview');const dialog=useRef<HTMLDialogElement>(null),retry=useRef<{payload:string;key:string}|null>(null);
 const [catalogKind,setCatalogKind]=useState<'suppliers'|'inventoryItems'>('suppliers');
 const [catalogQuery,setCatalogQuery]=useState(''),[catalogPage,setCatalogPage]=useState(1),
  [catalogMore,setCatalogMore]=useState(false),[catalogLoading,setCatalogLoading]=useState(false),
  [catalogError,setCatalogError]=useState('');
 const [listLoading,setListLoading]=useState(true),[listError,setListError]=useState('');
 const linkedOrderId=useRef('');
 const [contextOpen,setContextOpen]=useState(false);
 const detailRead=useRef(createEnterpriseReadScope());
 const invoiceRead=useRef(createEnterpriseReadScope());
 useEffect(()=>()=>{detailRead.current.cancel();invoiceRead.current.cancel();},[]);
 const [extraSuppliers,setExtraSuppliers]=useState<Supplier[]>([]),[extraItems,setExtraItems]=useState<Item[]>([]);
 const supplierOptions=[...(data?.suppliers??[]),...extraSuppliers.filter(s=>!(data?.suppliers??[]).some(x=>x.id===s.id))];
 const itemOptions=[...(data?.inventoryItems??[]),...extraItems.filter(s=>!(data?.inventoryItems??[]).some(x=>x.id===s.id))];
 useEffect(()=>{
  const controller=new AbortController(),timer=setTimeout(()=>{
   setCatalogLoading(true);setCatalogError('');
   const params=new URLSearchParams({kind:catalogKind,q:catalogQuery.trim(),page:String(catalogPage)});
   void api<{items:Array<Supplier|Item>;pageInfo:{hasMore:boolean}}>(
    '/api/procurement/options?'+params,{signal:controller.signal,cache:'no-store'})
    .then(result=>{
     if(controller.signal.aborted)return;
     if(!Array.isArray(result.items)||!result.pageInfo)throw Error('Catálogo de compras incompleto.');
     if(catalogKind==='suppliers')setExtraSuppliers(prev=>{
      const found=result.items as Supplier[];return [...prev,...found.filter(x=>!prev.some(p=>p.id===x.id))];
     });
     else setExtraItems(prev=>{
      const found=result.items as Item[];return [...prev,...found.filter(x=>!prev.some(p=>p.id===x.id))];
     });
     setCatalogMore(result.pageInfo.hasMore);
    }).catch(err=>{if(!controller.signal.aborted)setCatalogError(err instanceof Error?err.message:'Catálogo indisponível.');})
    .finally(()=>{if(!controller.signal.aborted)setCatalogLoading(false);});
  },200);
  return()=>{clearTimeout(timer);controller.abort();};
 },[catalogKind,catalogQuery,catalogPage,refresh]);
 useEffect(()=>{if(initialOrderId)setSelectedId(initialOrderId)},[initialOrderId]);
 useEffect(()=>{setActiveTab('overview')},[selectedId]);
 useEffect(()=>{const c=new AbortController();setListLoading(true);setListError('');setData(undefined);api<Data>('/api/procurement?'+new URLSearchParams({q:query,page:String(page),...(status?{status}:{})}),{signal:c.signal,cache:'no-store'}).then(d=>{if(c.signal.aborted)return;if(!Array.isArray(d.items))throw Error('Página de compras inválida.');setData(d);setSelectedId(current=>chooseProcurementSelection(current,d.items,initialOrderId??'',linkedOrderId.current));}).catch(e=>{if(!c.signal.aborted){setData(undefined);setListError(e instanceof Error?e.message:'Pedidos indisponíveis.');}}).finally(()=>{if(!c.signal.aborted)setListLoading(false);});return()=>c.abort()},[query,status,page,refresh,initialOrderId]);
 useEffect(()=>{
 if(!selectedId){detailRead.current.cancel();setDetail(undefined);return;}
 const controller=detailRead.current.begin();
 setDetail(undefined);setError('');
 void api<Detail>('/api/procurement/'+encodeURIComponent(selectedId),{signal:controller.signal,cache:'no-store'})
  .then(result=>{
   if(!detailRead.current.isCurrent(controller))return;
   if(!result.order||result.order.id!==selectedId||!Array.isArray(result.lines))
    throw Error('Pedido divergente ou incompleto.');
   setDetail(result);
  }).catch(cause=>{
   if(detailRead.current.isCurrent(controller)){
    setDetail(undefined);
    setError(cause instanceof Error?cause.message:'Pedido indisponível.');
   }
  });
 return()=>controller.abort();
},[selectedId,refresh]);
 useEffect(()=>{
 if(!selectedId){invoiceRead.current.cancel();setInvoiceView(undefined);return;}
 const controller=invoiceRead.current.begin();
 setInvoiceView(undefined);
 void api<InvoiceView>('/api/procurement/'+encodeURIComponent(selectedId)+'/supplier-invoice',
  {signal:controller.signal,cache:'no-store'})
  .then(result=>{if(invoiceRead.current.isCurrent(controller))setInvoiceView(result)})
  .catch(cause=>{
   if(invoiceRead.current.isCurrent(controller))
    setError(cause instanceof Error?cause.message:'Documento indisponível.');
  });
 return()=>controller.abort();
},[selectedId,refresh]);
 useEffect(()=>{if(action&&!dialog.current?.open)dialog.current?.showModal();if(!action&&dialog.current?.open)dialog.current.close()},[action]);
 function open(a:Action){retry.current=null;setError('');if(a.type==='order')setLines([fresh()]);setAction(a)}
 async function receive(o:Order){try{const latest=await api<Detail>('/api/procurement/'+encodeURIComponent(o.id),{cache:'no-store'});
 if(latest.order.id!==o.id||latest.order.status!=='approved')throw Error('Pedido alterado. Atualize antes de receber.');
 open({type:'receive',order:latest.order,detail:latest})}catch(e){setError(e instanceof Error?e.message:'Falha ao abrir o pedido.')}}
 async function submit(e:FormEvent<HTMLFormElement>){e.preventDefault();if(!action||saving)return;const f=Object.fromEntries(new FormData(e.currentTarget));const payload=action.type==='supplier'?{type:'supplier',legalName:f.legalName,document:f.document,email:f.email}:action.type==='order'?{type:'order',supplierId:f.supplierId,reference:f.reference,expectedOn:f.expectedOn,freight:f.freight||'0',additionalCosts:f.additionalCosts||'0',lines}:action.type==='receive'?{version:action.order.rowVersion,reference:f.receiptReference,lines:action.detail.lines.map(l=>({lineId:l.id,accepted:String(f['accepted-'+l.id]||'0'),rejected:String(f['rejected-'+l.id]||'0')}))}:action.type==='supplierInvoice'?{supplierId:action.order.supplierId,documentNumber:f.documentNumber,issueDate:f.issueDate,dueDate:f.dueDate,amount:f.amount}:{command:action.command,version:action.order.rowVersion};const text=JSON.stringify(payload);if(retry.current?.payload!==text)retry.current={payload:text,key:crypto.randomUUID()};setSaving(true);setError('');try{const root=action.type==='supplier'||action.type==='order';const url=root?'/api/procurement':action.type==='receive'?'/api/procurement/'+action.order.id+'/receipts':action.type==='supplierInvoice'?'/api/procurement/'+action.order.id+'/supplier-invoice':'/api/procurement/'+action.order.id+'/commands';const body=root?{...payload,id:retry.current.key}:{...payload,key:retry.current.key};const receipt=await api<{ok?:boolean;resource?:{id:string}}>(url,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
 if(!confirmedProcurementReceipt(receipt,action,retry.current.key))throw Error('Servidor não confirmou o documento, origem e versão esperados. Consulte o histórico antes de reenviar.');
 setNotice(action.type==='order'?'Pedido criado.':action.type==='receive'?'Recebimento conciliado ao estoque.':action.type==='supplierInvoice'?'Documento conciliado ao pedido e recebimentos; obrigação a pagar gerada.':'Operação concluída.');setAction(undefined);retry.current=null;setRefresh(v=>v+1)}catch(x){setError(x instanceof Error?x.message:'Não foi possível concluir.')}finally{setSaving(false)}}
 const selected=data?.items.find(x=>x.id===selectedId)??(detail?.order.id===selectedId?detail.order:undefined), totalQuantity=detail?.order.id===selectedId?detail.lines.reduce((s,l)=>s+l.quantity,0):0, progress=detail?.order.id===selectedId&&totalQuantity>0?Math.round(detail.lines.reduce((s,l)=>s+l.receivedQuantity,0)/totalQuantity*100):0;
 return <div className="procurement-command-center">{notice&&<div className="notice"><Check size={16}/>{notice}<button onClick={()=>setNotice('')}><X size={14}/></button></div>}{error&&<div className="form-error" role="alert">{error}</div>}{listError&&<div className="form-error" role="alert">{listError} <button type="button" className="secondary" onClick={()=>setRefresh(v=>v+1)}>Tentar novamente</button></div>}
 <nav className="enterprise-breadcrumb" aria-label="Navegação estrutural" style={{display:'flex',alignItems:'center',gap:6,color:'#526175',fontSize:11,marginBottom:16}}><span>Suprimentos</span><ChevronRight size={13}/><strong style={{color:'#172334'}}>Pedidos de compra</strong>{selected&&<><ChevronRight size={13}/><span>{selected.reference}</span></>}</nav>
 <EnterprisePageHeader eyebrow="GESTÃO INTEGRADA · SUPRIMENTOS" title="Centro de compras" description="Decida, aprove e acompanhe o abastecimento sem sair do contexto operacional." actions={<div className="hero-actions"><button className="secondary" onClick={()=>open({type:'supplier'})}><Building2 size={15}/> Fornecedores</button><button className="primary" disabled={!supplierOptions.length||!itemOptions.length} onClick={()=>open({type:'order'})}><FilePlus2 size={15}/> Criar pedido</button></div>} />
 <PurchaseRequisitionsPanel suppliers={supplierOptions} items={itemOptions}
  onOpenPurchaseOrder={id=>{linkedOrderId.current=id;setSelectedId(id);setActiveTab("chain");setRefresh(v=>v+1);}}/>
 <section className="linked-info" role="group" aria-label="Catálogos autorizados de compras">
 <div className="form-row">
  <label>Pesquisar<select aria-label="Tipo do catálogo de compras" value={catalogKind} onChange={e=>{setCatalogKind(e.target.value as typeof catalogKind);setCatalogPage(1);}}>
   <option value="suppliers">Fornecedores</option><option value="inventoryItems">Materiais</option>
  </select></label>
  <label>Nome, código ou documento<input aria-label="Busca completa de fornecedores e materiais" value={catalogQuery} onChange={e=>{setCatalogQuery(e.target.value);setCatalogPage(1);}} placeholder="Pesquisar qualquer registro autorizado"/></label>
 </div>
 {catalogLoading&&<p role="status">Consultando catálogo no PostgreSQL…</p>}
 {catalogError&&<p role="alert">{catalogError}</p>}
 {catalogMore&&<button type="button" className="secondary" disabled={catalogLoading} onClick={()=>setCatalogPage(p=>p+1)}>Carregar mais resultados do catálogo</button>}
 <small>{supplierOptions.length} fornecedores e {itemOptions.length} materiais disponíveis para seleção. Pesquisa e paginação executadas no servidor.</small>
 </section>
 <div className="procurement-strip"><button onClick={()=>{setStatus('draft');setPage(1);}}><span>Para aprovar</span><strong>{data?.summary.draft??'—'}</strong><small>revisar agora <ArrowRight size={12}/></small></button><button onClick={()=>{setStatus('approved');setPage(1);}}><span>Em recebimento</span><strong>{data?.summary.approved??'—'}</strong><small>acompanhar entregas <ArrowRight size={12}/></small></button><div><span>Operação de suprimentos</span><strong><Check size={17}/> Fluxo interno ativo</strong><small>Fornecedores, pedidos, recebimento e estoque registrados manualmente no ERP.</small></div></div>
 <div className="cisne-reference-context-actions"><button type="button" className="secondary"
  aria-controls="cisne-procurement-context" aria-expanded={contextOpen}
  onClick={()=>setContextOpen(value=>!value)}>
  <Activity size={15} aria-hidden="true"/>{contextOpen?'Ocultar contexto do processo':'Exibir contexto do processo'}
 </button></div>
 <div className="procurement-layout" data-context={contextOpen?'open':'closed'}><aside className="procurement-queue"><div className="queue-heading"><div><span className="eyebrow">FILA DE TRABALHO</span><h2>Pedidos</h2></div><span className="queue-count">{data?.summary.total??'—'}</span></div><label className="queue-search"><Search size={15}/><input aria-label="Buscar pedido ou fornecedor" placeholder="Buscar pedido ou fornecedor" value={query} onChange={e=>{setQuery(e.target.value);setPage(1);}}/></label><div className="queue-filters"><button className={!status?'active':''} onClick={()=>{setStatus('');setPage(1);}}>Todos</button><button className={status==='draft'?'active':''} onClick={()=>{setStatus('draft');setPage(1);}}>Aprovação</button><button className={status==='approved'?'active':''} onClick={()=>{setStatus('approved');setPage(1);}}>Recebimento</button></div><div className="queue-list">{listLoading&&<p role="status">Consultando pedidos autorizados…</p>}{!listLoading&&!listError&&data?.items.map(o=><button className={'queue-item '+(selected?.id===o.id?'selected':'')} key={o.id} onClick={()=>{linkedOrderId.current="";setSelectedId(o.id);setDetail(undefined);setInvoiceView(undefined);}}><span className="queue-item-top"><strong>{o.reference}</strong><em>{o.status==='approved'&&o.receivedQuantity>0?'Parcial':stateLabel[o.status]}</em></span><span>{o.supplier}</span><small>{o.lineCount} item(ns) · {number.format((o.receivedQuantity/o.quantity)*100||0)}% recebido</small><ChevronRight size={15}/></button>)}{!listLoading&&!listError&&!data?.items.length&&<EmptyState title="Nenhum pedido nesta fila." description="A fila será preenchida quando houver pedidos no contexto atual." />}</div><div className="pagination" aria-label="Paginação de pedidos">
 <button type="button" className="secondary" disabled={listLoading||!!listError||page<=1} onClick={()=>setPage(p=>p-1)}>Pedidos anteriores</button>
 <span role="status">{listError?'Consulta indisponível':listLoading?'Consultando…':`Página ${page} · ${data?.total??0} pedidos no filtro`}</span>
 <button type="button" className="secondary" disabled={listLoading||!!listError||!data?.hasMore} onClick={()=>setPage(p=>p+1)}>Próximos pedidos</button>
 </div></aside>
 <section className="procurement-object" aria-label="Detalhes do pedido de compra">{selected&&detail?.order.id===selectedId?<><div className="object-head"><div><span className="eyebrow">PEDIDO DE COMPRA · {selected.reference}</span><h2>{selected.supplier}</h2><p>Previsão de entrega {selected.expectedOn?formatCivilDatePTBR(selected.expectedOn):'não informada'} · {detail.lines.length} itens</p></div><div className="object-actions">{selected.status==='draft'&&<button className="secondary" onClick={()=>open({type:'command',command:'approve',order:selected})}><Check size={15}/> Aprovar</button>}{selected.status==='approved'&&<button className="primary" onClick={()=>receive(selected)}><PackageCheck size={15}/> Registrar recebimento</button>}{(['draft','approved'] as const).includes(selected.status as 'draft'|'approved')&&detail.receipts.length===0&&<button className="secondary" onClick={()=>open({type:'command',command:'cancel',order:selected})}><X size={15}/> Cancelar sem recebimento</button>}{selected.status==='approved'&&detail.receipts.length>0&&<span className="object-status">Cancelamento bloqueado por recebimento real</span>}{selected.status==='received'&&invoiceView&&!invoiceView.invoice&&<button className="primary" onClick={()=>open({type:'supplierInvoice',order:selected})}><FilePlus2 size={15}/> Conciliar documento do fornecedor</button>}<span className="object-status">{selected.status==='approved'&&progress>0?'Recebimento parcial':stateLabel[selected.status]}</span></div></div><div className="object-progress"><div><span>Progresso de recebimento</span><strong>{progress}%</strong></div><div className="progress-track"><i style={{width:progress+'%'}}/></div><small>{detail.lines.filter(l=>l.receivedQuantity>=l.quantity).length} de {detail.lines.length} linhas concluídas</small></div><nav className="object-tabs" role="tablist" aria-label="Seções do pedido"><button type="button" role="tab" aria-selected={activeTab==='overview'} className={activeTab==='overview'?'active':''} onClick={()=>setActiveTab('overview')}>Visão geral</button><button type="button" role="tab" aria-selected={activeTab==='items'} className={activeTab==='items'?'active':''} onClick={()=>setActiveTab('items')}>Itens e recebimentos</button><button type="button" role="tab" aria-selected={activeTab==='documents'} className={activeTab==='documents'?'active':''} onClick={()=>setActiveTab('documents')}>Documentos vinculados</button><button type="button" role="tab" aria-selected={activeTab==='chain'} className={activeTab==='chain'?'active':''}
 onClick={()=>setActiveTab('chain')}>Rastreabilidade</button></nav><section className="object-section" hidden={activeTab!=='overview'}><div className="section-heading"><div><span className="eyebrow">COMPOSIÇÃO DO PEDIDO</span><h3>Materiais solicitados</h3></div><span>{money.format(selected.total/10000)}</span></div><div className="line-list">{detail.lines.map(l=><div className="line-row" key={l.id}><div className="line-icon"><PackageCheck size={15}/></div><div><strong>{l.item}</strong><small>{l.sku} · unidade {l.unit}</small></div><div className="line-number"><span>Solicitado</span><b>{number.format(l.quantity/1000)}</b></div><div className="line-number"><span>Recebido</span><b className={l.receivedQuantity?'positive':''}>{number.format(l.receivedQuantity/1000)}</b></div><div className="line-state"><span className={l.receivedQuantity>=l.quantity?'done':''}>{l.receivedQuantity>=l.quantity?'Concluído':l.receivedQuantity?'Parcial':'Pendente'}</span></div></div>)}</div></section>{activeTab==='items'&&<section className="object-section"><div className="section-heading"><div><span className="eyebrow">RECEBIMENTO</span><h3>Itens e recebimentos</h3></div><span>{progress}% conciliado</span></div><div className="receipt-summary"><strong>{detail.lines.length} linha(s) de pedido</strong><span>{detail.receipts.length} recebimento(s) persistido(s) · {detail.reconciled?'conciliação íntegra':'aguarda conciliação'}</span></div></section>}{activeTab==='documents'&&<section className="object-section"><div className="section-heading"><div><span className="eyebrow">DOCUMENTOS VINCULADOS</span><h3>Recebimentos e obrigação a pagar</h3></div><span>{detail.receipts.length} recebimento(s)</span></div><div className="linked-documents">{invoiceView?.invoice?<div className="linked-document"><strong>Documento do fornecedor: {invoiceView.invoice.documentNumber}</strong><span>Obrigaçāo {invoiceView.invoice.payableId.slice(0,8).toUpperCase()} · {money.format(invoiceView.invoice.amount/10000)} · {invoiceView.invoice.journalId?'diário de origem vinculado':'contabilização não habilitada'}</span></div>:<p className="muted">Nenhuma obrigação vinculada. Somente pedido integralmente aceito, sem rejeições, permite conciliação de três vias.</p>}{detail.receipts.length===0&&<EmptyState title="Nenhum recebimento registrado" description="Este pedido ainda não possui documentos de recebimento persistidos."/>}{detail.receipts.length>0&&detail.receipts.map(r=><div className="linked-document" key={r.id}><strong>{r.reference}</strong><span>{number.format(r.acceptedQuantity/1000)} aceitos</span></div>)}</div></section>}
 {activeTab==='chain'&&selectedId&&<ProcureToPayDossierBoard orderId={selectedId} revision={refresh}
  onOpenPayable={id=>onOpenPayable?.(id)} onNavigate={name=>onNavigate?.(name)}/>}</>:<div className="object-empty"><PackageCheck size={30}/><h2>Selecione um pedido</h2><p>A fila mostra as prioridades; o objeto selecionado concentra ações, progresso e rastreabilidade.</p></div>}</section>
 {contextOpen&&<aside id="cisne-procurement-context" className="procurement-context"><section><div className="context-title"><Activity size={16}/><h3>Contexto do processo</h3></div><div className="process-rail"><div className="rail-step done"><span>01</span><div><strong>Pedido emitido</strong><small>Itens e valores registrados</small></div></div><div className={selected?.status==='approved'||selected?.status==='received'?'rail-step done':'rail-step'}><span>02</span><div><strong>Aprovação</strong><small>{selected?.status==='draft'?'aguarda decisão':'liberado para recebimento'}</small></div></div><div className={progress>=100?'rail-step done':'rail-step'}><span>03</span><div><strong>Recebimento</strong><small>{progress?progress+'% conciliado':'nenhuma entrada registrada'}</small></div></div><div className={detail?.reconciled?'rail-step done':'rail-step'}><span>04</span><div><strong>Estoque</strong><small>{detail?.reconciled?'movimentos conciliados com os recebimentos':progress?'movimento registrado; aguardando recebimento integral':'aguardando recebimento'}</small></div></div></div></section><section><div className="context-title"><Clock3 size={16}/><h3>Atividade recente</h3></div>{detail?.receipts.length?<div className="timeline">{detail.receipts.map(r=><div key={r.id}><span className="timeline-dot"/><div><strong>{r.reference}</strong><small>Recebimento registrado · {number.format(r.acceptedQuantity/1000)} aceitos</small></div></div>)}</div>:<p className="context-muted">A linha do tempo aparecerá quando o pedido avançar.</p>}</section><section className="context-alert">{detail?.reconciled?<><Check size={15}/><div><strong>Conciliação íntegra</strong><p>Entradas de estoque correspondem aos recebimentos do pedido.</p></div></>:<><Truck size={15}/><div><strong>{progress?'Conciliação pendente':'Aguardando recebimento'}</strong><p>{progress?'O recebimento ainda não corresponde integralmente aos movimentos esperados.':'Os movimentos de estoque serão verificados após o recebimento.'}</p></div></>}</section></aside>}</div>
 <dialog ref={dialog} className="inventory-dialog modal" onCancel={e=>{e.preventDefault();if(!saving)setAction(undefined)}}>{action&&<><header><div><span className="eyebrow">FLUXO GUIADO</span><h2>{action.type==='order'?'Novo pedido de compra':action.type==='receive'?'Registrar recebimento':action.type==='supplier'?'Novo fornecedor':action.type==='supplierInvoice'?'Conciliar documento do fornecedor':action.command==='approve'?'Aprovar pedido':'Cancelar pedido'}</h2></div><button className="icon-button" onClick={()=>setAction(undefined)}><X size={17}/></button></header><form onSubmit={submit}>{action.type==='supplier'&&<><label>Razão social<input name="legalName" required/></label><label>Documento<input name="document" required/></label><label>E-mail<input name="email" type="email"/></label></>}{action.type==='command'&&<p>O documento <strong>{action.order.reference}</strong> será {action.command==='approve'?'liberado para recebimentos parciais':'encerrado sem movimentação de estoque'}.</p>}{action.type==='order'&&<><div className="wizard-step"><b>1</b><div><span>Fornecedor e prazo</span><small>Defina o contexto comercial do documento.</small></div></div><div className="form-row"><label>Fornecedor<select name="supplierId" required>{supplierOptions.map(s=><option key={s.id} value={s.id}>{s.legalName}</option>)}</select></label><label>Entrega<input name="expectedOn" type="date" required/></label></div><label>Referência<input name="reference" required placeholder="Ex.: PC-2026-014"/></label><div className="wizard-step"><b>2</b><div><span>Itens e condições</span><small>Inclua somente materiais necessários nesta compra.</small></div></div>{lines.map(l=><div className="procurement-line" key={l.id}><label>Material<select required value={l.itemId} onChange={e=>setLines(v=>v.map(x=>x.id===l.id?{...x,itemId:e.target.value}:x))}><option value="">Selecione</option>{itemOptions.map(i=><option key={i.id} value={i.id}>{i.sku} · {i.name}</option>)}</select></label><div className="form-row"><label>Quantidade<input required value={l.quantity} onChange={e=>setLines(v=>v.map(x=>x.id===l.id?{...x,quantity:e.target.value}:x))}/></label><label>Preço unitário<input required value={l.unitPrice} onChange={e=>setLines(v=>v.map(x=>x.id===l.id?{...x,unitPrice:e.target.value}:x))}/></label></div></div>)}<button type="button" className="secondary" onClick={()=>setLines(v=>[...v,fresh()])}><Plus size={14}/> Adicionar outra linha</button><div className="form-row"><label>Frete<input name="freight" defaultValue="0"/></label><label>Custos adicionais<input name="additionalCosts" defaultValue="0"/></label></div><div className="wizard-review"><b>3</b><div><span>Revisão e envio</span><small>O pedido será criado como “Em preparação” para aprovação.</small></div></div></>}{action.type==='supplierInvoice'&&<><p>Pedido <strong>{action.order.reference}</strong>. Conferência integral de pedido aprovado, recebimento físico sem rejeições, estoque, fornecedor e valor. O documento informado cria uma obrigação a pagar, sem transmissão fiscal ou pagamento bancário.</p><label>Número do documento do fornecedor<input name="documentNumber" required minLength={3} maxLength={80} placeholder="NF / documento informado"/></label><div className="form-row"><label>Emissão<input type="date" name="issueDate" max={new Date().toISOString().slice(0,10)} required/></label><label>Vencimento<input type="date" name="dueDate" required/></label></div><label>Valor integral do documento (R$)<input name="amount" inputMode="decimal" defaultValue={(action.order.total/10000).toFixed(4).replace('.',',')} required/></label><p>Valor aprovado: {money.format(action.order.total/10000)}. Divergências serão bloqueadas pelo servidor.</p></>}{action.type==='receive'&&<><p><strong>{action.order.reference}</strong> · informe o que chegou nesta entrega.</p><label>Documento de recebimento<input name="receiptReference" required placeholder="Ex.: NF 4587"/></label>{action.detail.lines.map(l=><div className="receive-line" key={l.id}><span>{l.item}<small>Saldo {number.format((l.quantity-l.receivedQuantity)/1000)} {l.unit}</small></span><label>Aceito<input name={'accepted-'+l.id} defaultValue="0"/></label><label>Rejeitado<input name={'rejected-'+l.id} defaultValue="0"/></label></div>)}</>}<footer><button type="button" className="secondary" onClick={()=>setAction(undefined)}>Voltar</button><button className="primary" disabled={saving}>{saving?'Salvando…':'Continuar'}</button></footer></form></>}</dialog></div>
}
export default function ProcurementWorkspace(props:{initialOrderId?:string;onOpenPayable?:(id:string)=>void;onNavigate?:(module:string)=>void}){return <ProcurementWorkspaceView {...props}/>;}
