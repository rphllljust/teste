'use client';
import {useCallback,useEffect,useRef,useState} from 'react';
import {X} from 'lucide-react';
import {EnterpriseObjectSummary, EnterpriseObjectSectionNavigation} from './components/enterprise/EnterprisePrimitives';
import {executionLabels,executionQuantity} from '../lib/domain/execution';
import {readApiJson} from '../lib/api/client-response';
type Entry={id:string;resourceLabel:string;description:string;quantityScaled:string;unit:string;resourceReference:string|null;effectiveDate:string;reference:string;measured:boolean;measurementEligible:boolean;state:{code:string;label:string};availableCommands:{id:string;label:string;expectedVersion:number}[]};
type Execution={order:{id:string;title:string;status:string;version:number};items:Entry[];pageInfo:{total:number;sourceTotal:number;hasMore:boolean};availableCommands:{id:string;label:string;expectedVersion:number}[];warnings:string[]};
export function confirmedExecutionReceipt(value:unknown,action:{key:string;command:'report'|'void';entry:Entry|null}){
 const response=value as {ok?:unknown;resource?:{type?:unknown;id?:unknown;reversesId?:unknown}};
 const resource=response?.resource;
 if(response?.ok!==true||!resource||
  (action.command==='report'&&(resource.type!=='executionEntry'||resource.id!==action.key))||
  (action.command==='void'&&(resource.type!=='executionReversal'||typeof resource.id!=='string'||
   !/^[0-9a-f-]{36}$/i.test(resource.id)||resource.reversesId!==action.entry?.id)))
  throw new Error('O servidor não confirmou o documento de execução esperado. Consulte o histórico antes de reenviar.');
}
export default function ExecutionWorkspace({initialOrderId='',onOrder}:{initialOrderId?:string;onOrder:(id:string)=>void}){
 const [orderId,setOrderId]=useState(initialOrderId),[orders,setOrders]=useState<{orders:{id:string;title:string;client:string}[];pageInfo:{hasMore:boolean}}|null>(null),[orderQuery,setOrderQuery]=useState(''),[orderPage,setOrderPage]=useState(1),[ordersError,setOrdersError]=useState(''),[ordersLoading,setOrdersLoading]=useState(false),[data,setData]=useState<Execution|null>(null),[loading,setLoading]=useState(false),[error,setError]=useState(''),[q,setQ]=useState(''),[resourceKind,setResourceKind]=useState(''),[state,setState]=useState(''),[includeMeasured,setIncludeMeasured]=useState(true),[page,setPage]=useState(1),[action,setAction]=useState<{key:string;command:'report'|'void';version:number;orderId:string;entry:Entry|null}|null>(null),[saving,setSaving]=useState(false),[commandError,setCommandError]=useState('');
 const executionRequest=useRef<AbortController|null>(null),generation=useRef(0),busy=useRef(false),attempt=useRef<string|null>(null),panel=useRef<HTMLElement>(null);
 function invalidateExecution(){executionRequest.current?.abort();generation.current++;setData(null);setError('');setLoading(!!orderId);setAction(null);}
 const load=useCallback(async()=>{
  executionRequest.current?.abort();
  const controller=new AbortController();
  executionRequest.current=controller;
  const request=++generation.current;
  setData(null);setError('');setLoading(Boolean(orderId));
  if(!orderId)return;
  try{
   const response=await fetch('/api/orders/'+encodeURIComponent(orderId)+'/execution?'+new URLSearchParams({
    q,page:String(page),pageSize:'25',includeMeasured:String(includeMeasured),
    ...(resourceKind?{resourceKind}:{}),...(state?{state}:{}),
   }),{signal:controller.signal,cache:'no-store'});
   const result=await readApiJson<Execution>(response,'Execução indisponível.');
   if(request!==generation.current||controller.signal.aborted)return;
   if(result.order?.id!==orderId||!Array.isArray(result.items)||!result.pageInfo||
    typeof result.pageInfo.hasMore!=='boolean')
    throw Error('Documento de execução divergente ou incompleto.');
   setData(result);
  }catch(cause){
   if(request===generation.current&&!controller.signal.aborted){
    setData(null);setAction(null);
    setError(cause instanceof Error?cause.message:'Execução indisponível.');
   }
  }finally{
   if(request===generation.current&&!controller.signal.aborted)setLoading(false);
  }
 },[orderId,q,page,resourceKind,state,includeMeasured]);
 useEffect(()=>{const t=setTimeout(()=>void load(),100);return()=>{clearTimeout(t);executionRequest.current?.abort();};},[load]);
 useEffect(()=>{
  // Defer route-to-form synchronization until after React commits the new route.
  const timer=setTimeout(()=>{
   executionRequest.current?.abort();
   generation.current++;
   setOrderId(initialOrderId);setData(null);setError('');setAction(null);
   setPage(1);setQ('');setState('');setResourceKind('');
  },0);
  return()=>clearTimeout(timer);
 },[initialOrderId]);
 useEffect(()=>{const controller=new AbortController(),t=setTimeout(async()=>{setOrdersLoading(true);setOrdersError('');setOrders(null);try{
 const response=await fetch('/api/orders?'+new URLSearchParams({q:orderQuery,page:String(orderPage),pageSize:'25'}),{signal:controller.signal});
 const result=await readApiJson<NonNullable<typeof orders>>(response,'Ordens indisponíveis.');
 if(!Array.isArray(result.orders)||typeof result.pageInfo?.hasMore!=='boolean')throw Error('Página de ordens inválida.');
 if(!controller.signal.aborted)setOrders(result);
}catch(cause){
 if(!controller.signal.aborted){setOrders(null);setOrdersError(cause instanceof Error?cause.message:'Ordens indisponíveis.');}
}finally{if(!controller.signal.aborted)setOrdersLoading(false);}},150);return()=>{controller.abort();clearTimeout(t);};},[orderQuery,orderPage]);
 useEffect(()=>{if(!action)return;const before=document.activeElement as HTMLElement|null,n=panel.current;n?.querySelector<HTMLElement>('input,button')?.focus();function key(e:KeyboardEvent){if(e.key==='Escape'&&!busy.current)setAction(null);if(e.key!=='Tab')return;const nodes=n?.querySelectorAll<HTMLElement>('button:not(:disabled),input,textarea,select');if(!nodes?.length)return;const first=nodes[0],last=nodes[nodes.length-1];if(e.shiftKey&&document.activeElement===first){e.preventDefault();last.focus();}else if(!e.shiftKey&&document.activeElement===last){e.preventDefault();first.focus();}}document.addEventListener('keydown',key);return()=>{document.removeEventListener('keydown',key);before?.focus();};},[action]);
 function begin(command:'report'|'void',entry:Entry|null=null){if(!data)return;attempt.current=null;setCommandError('');setAction({key:crypto.randomUUID(),command,version:data.order.version,orderId:data.order.id,entry});}
 async function submit(e:React.FormEvent<HTMLFormElement>){e.preventDefault();if(!action||busy.current)return;busy.current=true;setSaving(true);setCommandError('');const a=action,f=new FormData(e.currentTarget);try{const body={key:a.key,version:a.version,command:a.command,...(a.command==='report'?{resourceKind:String(f.get('resourceKind')),description:String(f.get('description')),quantity:String(f.get('quantity')),unit:String(f.get('unit')),resourceReference:f.get('resourceReference')||null,effectiveDate:String(f.get('effectiveDate')),reference:String(f.get('reference'))}:{reversesId:a.entry!.id,reason:String(f.get('reason'))})},encoded=JSON.stringify(body);if(attempt.current&&attempt.current!==encoded)throw new Error('Conteúdo alterado após tentativa. Feche e reabra o comando.');attempt.current=encoded;const r=await fetch('/api/orders/'+a.orderId+'/execution',{method:'POST',headers:{'Content-Type':'application/json'},body:encoded}),d=await r.json() as {ok?:boolean;error?:string;resource?:{type?:string;id?:string;reversesId?:string}};if(!r.ok)throw new Error(d.error);confirmedExecutionReceipt(d,a);setAction(null);attempt.current=null;await load();}catch(e){setCommandError(e instanceof Error?e.message:'Falha no apontamento.');}finally{busy.current=false;setSaving(false);}}
 function choose(id:string){executionRequest.current?.abort();generation.current++;setOrderId(id);setData(null);setAction(null);attempt.current=null;setPage(1);setQ('');setState('');setResourceKind('');setError('');setCommandError('');setLoading(!!id);}
 return <section className="worklist cisne-reference-native"><header className="list-title"><div><span className="eyebrow">EXECUÇÃO · APONTAMENTOS REAIS</span><h2>Execução da OS</h2><p>Produção e uso de recursos declarados, com correções que preservam o original.</p></div></header><div className="filters"><label className="search-input"><input aria-label="Buscar OS para execução" value={orderQuery} placeholder="Título ou cliente da OS" onChange={e=>{setOrderQuery(e.target.value);setOrderPage(1);}}/></label>{ordersLoading?<span role="status">Consultando ordens…</span>:ordersError?<span role="alert" className="form-error">{ordersError}</span>:<select aria-label="Selecionar OS" className="select-filter" value={orderId} onChange={e=>choose(e.target.value)}><option value="">Selecione uma ordem</option>{orderId&&!orders?.orders.some(o=>o.id===orderId)&&<option value={orderId}>{data?.order.title??'OS selecionada'}</option>}{orders?.orders.map(o=><option key={o.id} value={o.id}>{o.title} · {o.client}</option>)}</select>}<div className="pagination"><button disabled={ordersLoading||orderPage===1} onClick={()=>setOrderPage(n=>n-1)}>OS anteriores</button><button disabled={ordersLoading||!orders?.pageInfo.hasMore} onClick={()=>setOrderPage(n=>n+1)}>Próximas OS</button></div></div>{!orderId?<section className="enterprise-execution-intake" aria-label="Escolher ordem para consultar execução">
 <div className="enterprise-execution-intake-heading"><span className="eyebrow">ESTAÇÃO DE EXECUÇÃO</span><h3>Escolha uma ordem para consultar e registrar produção</h3>
 <p>As ordens abaixo vêm da consulta autorizada. A seleção não libera apontamentos: os comandos continuam sujeitos ao estado real da OS.</p></div>
 {ordersLoading?<div role="status" className="empty">Consultando ordens autorizadas…</div>:
  ordersError?<p role="alert" className="form-error">{ordersError}</p>:
  orders?.orders.length?<div className="enterprise-execution-intake-list" role="list">
    {orders.orders.map(o=><div key={o.id} role="listitem" className="enterprise-execution-intake-row">
     <div><strong>{o.title}</strong><small>{o.client}</small></div>
     <div className="command-buttons"><button type="button" className="secondary" onClick={()=>onOrder(o.id)}>Ver OS</button>
      <button type="button" className="primary" onClick={()=>choose(o.id)}>Consultar execução</button></div>
    </div>)}
   </div>:<div className="empty"><h3>Nenhuma ordem nesta consulta</h3><p>Refine a busca para localizar uma OS existente. Nenhuma produção é presumida.</p></div>}
 </section>:<><div className="filters"><label className="search-input"><input aria-label="Buscar apontamentos" value={q} placeholder="Descrição, referência ou recurso" onChange={e=>{invalidateExecution();setQ(e.target.value);setPage(1);}}/></label><select aria-label="Tipo de apontamento" className="select-filter" value={resourceKind} onChange={e=>{invalidateExecution();setResourceKind(e.target.value);setPage(1);}}><option value="">Todos os tipos</option>{Object.entries(executionLabels).map(([id,label])=><option key={id} value={id}>{label}</option>)}</select><select aria-label="Estado do apontamento" className="select-filter" value={state} onChange={e=>{invalidateExecution();setState(e.target.value);setPage(1);}}><option value="">Todos os registros</option><option value="active">Válidos</option><option value="corrected">Anulados</option></select><label><input type="checkbox" checked={includeMeasured} onChange={e=>{invalidateExecution();setIncludeMeasured(e.target.checked);setPage(1);}}/> Incluir apontamentos já medidos</label><button className="secondary" onClick={()=>void load()} disabled={loading}>Atualizar</button></div>{loading?<div className="empty" role="status">Consultando apontamentos…</div>:error?<div className="empty" role="alert"><p>{error}</p><button className="secondary" onClick={()=>void load()}>Tentar novamente</button></div>:data&&<><div className="enterprise-execution-document-head">
 <EnterpriseObjectSummary type="Execução da OS" reference={data.order.id.slice(0,8).toUpperCase()} title={data.order.title} status={data.order.status}
  facts={[{label:'Apontamentos nesta consulta',value:data.pageInfo.total},{label:'Registros consultados',value:data.pageInfo.sourceTotal},{label:'Versão',value:data.order.version}]}/>
 <div className="command-buttons"><button type="button" className="secondary" onClick={()=>onOrder(data.order.id)}>Consultar OS e continuidade</button>{data.availableCommands.some(c=>c.id==='report')&&<button type="button" className="primary" onClick={()=>begin('report')}>Registrar execução</button>}</div>
 </div><EnterpriseObjectSectionNavigation rootSelector=".worklist" label="Seções do documento de execução" sections={[{id:'execution-records',label:'Apontamentos'},{id:'execution-governance',label:'Governança'}]}/><section id="execution-records">{data.items.length?<div className="table-wrap"><table><thead><tr><th>Tipo / produção</th><th>Quantidade declarada</th><th>Data do fato</th><th>Referência</th><th>Situação / correção</th></tr></thead><tbody>{data.items.map(e=><tr key={e.id}><td>{e.description}<small>{e.resourceLabel} · {e.resourceReference??'Recurso não informado'}</small></td><td>{executionQuantity(e.quantityScaled)} {e.unit}</td><td>{e.effectiveDate}</td><td>{e.reference}</td><td><span className="badge">{e.state.label}</span>{e.measured&&<small>Vinculado à medição · anulação bloqueada</small>}{e.availableCommands.some(c=>c.id==='void')&&<button className="text-button" onClick={()=>begin('void',e)}>Anular apontamento</button>}</td></tr>)}</tbody></table></div>:<div className="empty"><h3>{data.pageInfo.sourceTotal?'Nenhum apontamento nesta consulta':'Nenhum apontamento registrado'}</h3><p>A ausência de apontamentos não comprova ausência de execução. Nenhuma quantidade é presumida.</p></div>}</section><section id="execution-governance"><h4>Governança da execução</h4><p className="linked-info">Os apontamentos são persistidos no servidor, preservam correções e dependem do estado real da ordem.</p>{data.warnings.map(w=><p className="linked-info" key={w}>{w}</p>)}</section><footer className="table-footer"><span>{data.pageInfo.total} apontamentos · página {page}</span><div className="pagination"><button disabled={page===1} onClick={()=>setPage(n=>n-1)}>Anterior</button><button disabled={!data.pageInfo.hasMore} onClick={()=>setPage(n=>n+1)}>Próxima</button></div></footer></>}</>}
 {action&&<div className="overlay modal-overlay"><section ref={panel} className="modal" role="dialog" aria-modal="true" aria-label="Comando de execução"><header><h2>{action.command==='report'?'Registrar execução':'Anular apontamento'}</h2><button className="icon-button" disabled={saving} aria-label="Fechar apontamento" onClick={()=>{setAction(null);attempt.current=null;}}><X size={20}/></button></header><form onSubmit={submit}>{action.command==='report'?<><label>Tipo<select name="resourceKind">{Object.entries(executionLabels).map(([id,label])=><option key={id} value={id}>{label}</option>)}</select></label><label>Descrição da execução<textarea name="description" minLength={3} maxLength={1000} required/></label><label>Quantidade realizada<input name="quantity" inputMode="decimal" pattern="[0-9]+([,.][0-9]{1,6})?" maxLength={24} required/></label><label>Unidade informada<input name="unit" maxLength={20} required/></label><label>Identificação do recurso (opcional)<input name="resourceReference" minLength={3} maxLength={160}/></label><label>Data do fato<input name="effectiveDate" type="date" required/></label><label>Referência verificável<input name="reference" minLength={3} maxLength={160} required/></label></>:<><p>{action.entry?.description} · {executionQuantity(action.entry!.quantityScaled)} {action.entry?.unit}</p><label>Motivo da anulação<input name="reason" minLength={3} maxLength={160} required/></label><p className="linked-info">O original permanece no histórico; a correção é um novo registro.</p></>}{commandError&&<p className="form-error" role="alert">{commandError}</p>}<footer><button className="secondary" type="button" disabled={saving} onClick={()=>{setAction(null);attempt.current=null;}}>Voltar</button><button className="primary" disabled={saving}>{saving?'Registrando…':'Confirmar comando'}</button></footer></form></section></div>}
 </section>;
}
