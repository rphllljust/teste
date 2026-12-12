'use client';
import {useCallback,useEffect,useRef,useState} from 'react';
import {Plus,RefreshCw,Search,X} from 'lucide-react';
import type {ClientFields} from '../lib/domain/clients';
import { EnterpriseObjectSummary, EnterpriseObjectSectionNavigation, EnterprisePageHeader } from './components/enterprise/EnterprisePrimitives';
import { EnterpriseSmartGrid, type EnterpriseSmartColumn } from './components/enterprise/EnterpriseSmartGrid';
export type Client={id:string;legalName:string;tradeName:string|null;document:string|null;email:string|null;phone:string|null;state:{code:'active'|'inactive';label:string;rowVersion:number};availableCommands:{id:string;label:string;expectedVersion:number}[]};
type Context=Client&{related:{orders:{total:number}};history:{command:string;createdAt:string}[];warnings:string[]};
type NextcrmProfile={
 name:string|null;officePhone:string|null;website:string|null;fax:string|null;companyId:string|null;vat:string|null;email:string|null;
 billingStreet:string|null;billingPostalCode:string|null;billingCity:string|null;billingState:string|null;billingCountry:string|null;
 shippingStreet:string|null;shippingPostalCode:string|null;shippingCity:string|null;shippingState:string|null;shippingCountry:string|null;
 description:string|null;annualRevenue:string|null;memberOf:string|null;industry:string|null;pricelistId:string|null;status:string|null;type:string|null;
};
type NextcrmContext={mapped:boolean;state:'synchronized'|'reconciliation_required'|'profile_unavailable'|'not_linked'|'not_configured'|'unavailable'|'invalid';message?:string;profile?:NextcrmProfile|null;sync?:{eventId:string;status:'pending'|'processing'|'completed'|'blocked'|'dead';attempts:number;lastErrorCode:string|null;occurredAt:string;processedAt:string|null}|null;mirror?:{digest:string;revision:number;lastSyncedAt:string}|null;remoteDigest?:string;requiresReconciliation?:boolean;mapping?:{accountId:string;instanceKey:string;verifiedAt:string}};
type List={items:Client[];pageInfo:{total:number;sourceTotal:number;hasMore:boolean}};
function ClientsWorkspace({onCreateOrder,onOrders,initialClientId=''}:{onCreateOrder:(client:Client)=>void;onOrders:(id:string)=>void;initialClientId?:string}){
 const [result,setResult]=useState<List|null>(null),[loading,setLoading]=useState(true),[error,setError]=useState(''),[q,setQ]=useState(''),[status,setStatus]=useState(''),[page,setPage]=useState(1),[context,setContext]=useState<Context|null>(null),[contextLoading,setContextLoading]=useState(false),[contextError,setContextError]=useState(''),[nextcrm,setNextcrm]=useState<NextcrmContext|null>(null),[nextcrmLoading,setNextcrmLoading]=useState(false),[nextcrmError,setNextcrmError]=useState(''),[dialog,setDialog]=useState<{key:string;client:Client|null}|null>(null),[saving,setSaving]=useState(false),[commandError,setCommandError]=useState(''),[crmEditing,setCrmEditing]=useState(false);
 const [pendingCrmSave,setPendingCrmSave]=useState<{formKey:string;clientId:string;changes:Record<string,string|null>;hadMapping:boolean}|null>(null);
 const [syncOverview,setSyncOverview]=useState<{total:number;pending:number;processing:number;completed:number;blocked:number;dead:number}|null>(null);
 const listRequest=useRef<AbortController|null>(null),detailRequest=useRef<AbortController|null>(null),openedInitial=useRef(''),generation=useRef(0),busy=useRef(false),panel=useRef<HTMLElement>(null),commandAttempt=useRef<{key:string;body:string}|null>(null);
 function invalidateList(){listRequest.current?.abort();generation.current++;setResult(null);setLoading(true);setError('');}
 const load=useCallback(async()=>{listRequest.current?.abort();const controller=new AbortController();listRequest.current=controller;const g=++generation.current;setResult(null);setLoading(true);setError('');try{const r=await fetch('/api/clients?'+new URLSearchParams({q,...(status?{status}:{}),page:String(page),pageSize:'25',sort:'name.asc'}),{signal:controller.signal,cache:'no-store'});const d=await r.json() as List&{error?:string};if(!r.ok)throw new Error(d.error);if(g===generation.current&&!controller.signal.aborted)setResult(d);}catch(e){if(g===generation.current&&!controller.signal.aborted)setError(e instanceof Error?e.message:'Consulta indisponível.');}finally{if(g===generation.current&&!controller.signal.aborted)setLoading(false);}},[q,status,page]);
 useEffect(()=>{const t=setTimeout(()=>void load(),150);return()=>{clearTimeout(t);listRequest.current?.abort();};},[load]);
 useEffect(()=>{if(!dialog&&!context)return;const before=document.activeElement as HTMLElement|null;const node=panel.current;node?.querySelector<HTMLElement>('input,button')?.focus();function key(e:KeyboardEvent){if(e.key==='Escape'&&!busy.current){if(dialog)closeCadastro();else setContext(null);}if(e.key!=='Tab')return;const nodes=node?.querySelectorAll<HTMLElement>('button:not(:disabled),input,select');if(!nodes?.length)return;const first=nodes[0],last=nodes[nodes.length-1];if(e.shiftKey&&document.activeElement===first){e.preventDefault();last.focus();}else if(!e.shiftKey&&document.activeElement===last){e.preventDefault();first.focus();}}document.addEventListener('keydown',key);return()=>{document.removeEventListener('keydown',key);before?.focus();};},[dialog,context,crmEditing,pendingCrmSave]);
 async function open(id:string){
  detailRequest.current?.abort();
  const controller=new AbortController();detailRequest.current=controller;
  setContext(null);setContextLoading(true);setNextcrmLoading(true);
  setContextError('');setNextcrmError('');setNextcrm(null);setCommandError('');
  try{
   const contextResponse=await fetch('/api/clients/'+encodeURIComponent(id),{signal:controller.signal,cache:'no-store'});
   const d=await contextResponse.json() as {projection:Context;error?:string};
   if(!contextResponse.ok||!d.projection)throw new Error(d.error??'Contexto indisponível.');
   if(controller.signal.aborted)return;
   setContext(d.projection);
  }catch(e){
   if(controller.signal.aborted)return;
   setContextError(e instanceof Error?e.message:'Contexto indisponível.');
   setContextLoading(false);setNextcrmLoading(false);return;
  }
  if(!controller.signal.aborted)setContextLoading(false);
  try{
   const nextcrmResponse=await fetch('/api/clients/'+encodeURIComponent(id)+'/nextcrm',{signal:controller.signal,cache:'no-store'});
   const n=await nextcrmResponse.json() as NextcrmContext&{error?:string};
   if(!nextcrmResponse.ok)throw new Error(n.error||'Contexto NextCRM indisponível.');
   if(!controller.signal.aborted)setNextcrm(n);
  }catch{
   if(!controller.signal.aborted){
    setNextcrmError('A integração NextCRM está indisponível no momento.');
    setNextcrm({mapped:false,state:'unavailable',message:'O cadastro ERP continua operacional; ações dependentes do NextCRM ficam indisponíveis até a integração ser restaurada.'});
   }
  }finally{if(!controller.signal.aborted)setNextcrmLoading(false);}
 }
 useEffect(()=>{
  if(!initialClientId||openedInitial.current===initialClientId)return;
  openedInitial.current=initialClientId;
  const timer=setTimeout(()=>void open(initialClientId),0);
  return()=>clearTimeout(timer);
 },[initialClientId]);
 useEffect(()=>{
  const ctrl=new AbortController();
  let active=true;
  const fetchSummary=async()=>{
   try{
    const response=await fetch('/api/integrations/nextcrm/sync-summary',
      {cache:'no-store',signal:ctrl.signal});
    if(!response.ok)return;
    const result=await response.json() as {counts?:typeof syncOverview};
    if(active&&result.counts)setSyncOverview(result.counts);
   }catch{/* Existing ERP functionality is independent of CRM telemetry. */}
  };
  void fetchSummary();
  const interval=setInterval(()=>void fetchSummary(),30000);
  return()=>{active=false;clearInterval(interval);ctrl.abort();};
 },[]);

 useEffect(()=>()=>detailRequest.current?.abort(),[]);
 // Refresh automatic sync status without resetting the form or requiring an
 // operator to issue manual reconciliation commands.
 useEffect(()=>{
  if(!context?.id||!nextcrm?.sync||!['pending','processing'].includes(nextcrm.sync.status))return;
  let active=true;
  const timer=setInterval(async()=>{
   try{
    const response=await fetch('/api/clients/'+encodeURIComponent(context.id)+'/nextcrm',{cache:'no-store'});
    if(!response.ok)return;
    const current=await response.json() as NextcrmContext;
    if(active)setNextcrm(current);
   }catch{/* Leave the last verified state visible on transient network loss. */}
  },15000);
  return()=>{active=false;clearInterval(timer);};
 },[context?.id,nextcrm?.sync?.status]);

 async function send(url:string,body:object){const encoded=JSON.stringify(body);const prior=commandAttempt.current;if(prior&&prior.body!==encoded)throw new Error('O conteúdo mudou após uma tentativa. Feche e reabra o comando para gerar uma nova chave.');commandAttempt.current={key:(body as {key?:string}).key??'',body:encoded};const r=await fetch(url,{method:'POST',headers:{'Content-Type':'application/json'},body:encoded});const d=await r.json() as {error?:string;data?:unknown};if(!r.ok)throw new Error(d.error);commandAttempt.current=null;return d;}
 async function submit(e:React.FormEvent<HTMLFormElement>){
  e.preventDefault();if(busy.current||!dialog)return;
  busy.current=true;setSaving(true);setCommandError('');
  const continuation=pendingCrmSave?.formKey===dialog.key?pendingCrmSave:null;
  // A successful ERP command is never repeated just because a remote CRM
  // write failed. Keep the exact CRM change-set in this open form for retry.
  let erpSaved=!!continuation;
  try{
   let id=continuation?.clientId??'';
   let crmChanges:Record<string,string|null>=continuation?.changes??{};
   let hadMapping=continuation?.hadMapping??false;
   if(!continuation){
    const f=new FormData(e.currentTarget),nullable=(name:string)=>String(f.get(name)||'').trim()||null;
    const data:ClientFields={legalName:String(f.get('legalName')).trim(),tradeName:nullable('tradeName'),document:nullable('document'),email:nullable('email'),phone:nullable('phone')};
    const crmNames=['officePhone','website','fax','companyId','vat','billingStreet','billingPostalCode','billingCity','billingState','billingCountry','shippingStreet','shippingPostalCode','shippingCity','shippingState','shippingCountry','description','annualRevenue','memberOf'];
    crmChanges={};
    for(const name of crmNames){
     const raw=f.get(name);
     if(raw===null)continue;
     const value=String(raw).trim()||null;
     // Only changed fields are submitted. A blank input on an unrelated
     // field must never silently erase the remote CRM value.
     const previous=dialog.client&&nextcrm?.mapped&&nextcrm.profile
      ?nextcrm.profile[name as keyof NextcrmProfile]??null:null;
     if(value!==previous)crmChanges[name]=value;
    }
    await send(dialog.client?'/api/clients/'+dialog.client.id+'/commands':'/api/clients',
      dialog.client?{key:dialog.key,command:'revise',version:dialog.client.state.rowVersion,data}:{id:dialog.key,data});
    id=dialog.client?.id??dialog.key;
    hadMapping=!!(dialog.client&&nextcrm?.mapped);
    erpSaved=true;
    if(Object.keys(crmChanges).length>0)
     setPendingCrmSave({formKey:dialog.key,clientId:id,changes:crmChanges,hadMapping});
   }
   if(Object.keys(crmChanges).length>0){
    const crmUrl='/api/clients/'+encodeURIComponent(id)+'/nextcrm/profile';
    // POST creates/verifies the authorized mapping. An existing mapping
    // returns early without updating fields, so PATCH is always required.
    if(!hadMapping){
     const linked=await fetch(crmUrl,{method:'POST',headers:{'Content-Type':'application/json'},
       body:JSON.stringify({key:dialog.key,changes:crmChanges})});
     const linkBody=await linked.json() as {error?:string};
     if(!linked.ok)throw new Error(linkBody.error||'Não foi possível confirmar o vínculo NextCRM.');
    }
    const saved=await fetch(crmUrl,{method:'PATCH',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({key:dialog.key,changes:crmChanges})});
    const crmBody=await saved.json() as {error?:string};
    if(!saved.ok)throw new Error(crmBody.error||'Não foi possível concluir os dados NextCRM.');
   }
   setPendingCrmSave(null);
   setDialog(null);
   await load();await open(id);
  }catch(e){
   const reason=e instanceof Error?e.message:'Operação indisponível.';
   setCommandError(erpSaved
    ?'O cadastro ERP já foi salvo. Falta concluir a integração NextCRM; este botão não repetirá o cadastro. '+reason
    :reason);
  }finally{busy.current=false;setSaving(false);}
 }
 async function changeState(){if(!context||busy.current)return;const c=context.availableCommands.find(c=>c.id==='activate'||c.id==='deactivate');if(!c)return;busy.current=true;setSaving(true);setCommandError('');const key=commandAttempt.current?.key||crypto.randomUUID(),body={key,command:c.id,version:c.expectedVersion};commandAttempt.current={key,body:JSON.stringify(body)};try{await send('/api/clients/'+context.id+'/commands',body);await open(context.id);await load();}catch(e){setCommandError(e instanceof Error?e.message:'Falha no comando.');}finally{busy.current=false;setSaving(false);}}
 async function linkNextcrm(){
  if(!context||busy.current||nextcrm?.mapped)return;
  busy.current=true;setSaving(true);setCommandError('');
  try{
   const response=await fetch('/api/clients/'+encodeURIComponent(context.id)+'/nextcrm/profile',{
    method:'POST',headers:{'Content-Type':'application/json'},
    body:JSON.stringify({key:crypto.randomUUID(),changes:{description:null}}),
   });
   const data=await response.json() as {error?:string};
   if(!response.ok)throw new Error(data.error||'Não foi possível vincular a conta NextCRM.');
   await open(context.id);await load();
  }catch(e){setCommandError(e instanceof Error?e.message:'Não foi possível vincular a conta NextCRM.');}
  finally{busy.current=false;setSaving(false);}
 }
 async function retryNextcrm(){
  if(!context||busy.current||!nextcrm?.sync?.eventId||
    !(nextcrm.sync.status==='dead'||
      (nextcrm.sync.status==='blocked'&&nextcrm.sync.lastErrorCode==='IDENTITY_MAPPING_REQUIRED')))return;
  busy.current=true;setSaving(true);setCommandError('');
  try{
   const response=await fetch('/api/clients/'+encodeURIComponent(context.id)+'/nextcrm/retry',{
    method:'POST',headers:{'Content-Type':'application/json'},
    body:JSON.stringify({eventId:nextcrm.sync.eventId}),
   });
   const data=await response.json() as {error?:string;queued?:boolean};
   if(!response.ok||!data.queued)throw new Error(data.error||'Não foi possível reenfileirar a sincronização.');
   await open(context.id);
  }catch(e){setCommandError(e instanceof Error?e.message:'Não foi possível reprocessar a sincronização.');}
  finally{busy.current=false;setSaving(false);}
 }
 async function reconcileNextcrm(){
  if(!context||busy.current||!nextcrm?.mapped||!nextcrm.profile||
     nextcrm.state!=='reconciliation_required')return;
  busy.current=true;setSaving(true);setCommandError('');
  try{
   const response=await fetch('/api/clients/'+encodeURIComponent(context.id)+'/nextcrm/reconcile',{
    method:'POST',headers:{'Content-Type':'application/json'},
    body:JSON.stringify({key:crypto.randomUUID(),expectedHash:nextcrm.mirror?.digest??null}),
   });
   const data=await response.json() as {error?:string};
   if(!response.ok)throw new Error(data.error||'Não foi possível conciliar o perfil NextCRM.');
   await open(context.id);
  }catch(e){setCommandError(e instanceof Error?e.message:'Falha na conciliação. Atualize o contexto antes de tentar novamente.');}
  finally{busy.current=false;setSaving(false);}
 }
 function closeCadastro(){
  const savedId=pendingCrmSave?.clientId??null;
  setDialog(null);setPendingCrmSave(null);commandAttempt.current=null;
  if(savedId){void load();void open(savedId);}
 }
 function edit(client:Client|null){commandAttempt.current=null;setPendingCrmSave(null);setCommandError('');setDialog({key:crypto.randomUUID(),client});}
 async function submitCrm(e:React.FormEvent<HTMLFormElement>){
  e.preventDefault();
  if(!context||busy.current||!nextcrm?.profile)return;
  busy.current=true;setSaving(true);setCommandError('');
  const f=new FormData(e.currentTarget);
  const changes:Record<string,string|null>={};
  const profile=nextcrm.profile;
  for(const name of ['officePhone','website','fax','email','billingStreet','billingPostalCode','billingCity','billingState','billingCountry','shippingStreet','shippingPostalCode','shippingCity','shippingState','shippingCountry','description','annualRevenue','memberOf','vat','companyId']){
   const raw=f.get(name);
   if(raw===null)continue;
   const value=String(raw).trim();
   const current=value||null;
   const previous=profile[name as keyof NextcrmProfile] ?? null;
   if(current!==previous)changes[name]=current;
  }
  if(!Object.keys(changes).length){setCrmEditing(false);busy.current=false;setSaving(false);return;}
  try{
   const response=await fetch('/api/clients/'+encodeURIComponent(context.id)+'/nextcrm/profile',{method:'PATCH',headers:{'Content-Type':'application/json'},body:JSON.stringify({key:crypto.randomUUID(),changes})});
   const data=await response.json() as {error?:string};
   if(!response.ok)throw new Error(data.error||'Não foi possível atualizar os dados CRM.');
   setCrmEditing(false);await open(context.id);
  }catch(e){setCommandError(e instanceof Error?e.message:'Falha ao atualizar os dados CRM.');}
  finally{busy.current=false;setSaving(false);}
 }
 return <div className="cisne-reference-modular-workspace">
 <EnterprisePageHeader eyebrow="CLIENTES · CADASTRO OPERACIONAL" title="Clientes e propostas"
  description="Clientes autorizados, contatos, histórico e operações comerciais vinculadas."/>
 <section className="cisne-ref-verified-metrics" aria-label="Indicadores reais da integração NextCRM">
  {[
    {name:'Sincronizados',value:syncOverview?.completed},
    {name:'Pendentes',value:syncOverview?.pending},
    {name:'Em processamento',value:syncOverview?.processing},
    {name:'Aguardando vínculo',value:syncOverview?.blocked},
    {name:'Exigem intervenção',value:syncOverview?.dead},
  ].map(metric=><div className="cisne-ref-metric" key={metric.name}>
    <small>{metric.name}</small><strong>{metric.value??'—'}</strong>
  </div>)}
 </section>
 <section className="cisne-ref-verified-metrics" aria-label="Indicadores dos clientes autorizados">
  {[
   {label:'Clientes no filtro',value:!loading&&!error&&result?result.pageInfo.total.toLocaleString('pt-BR'):'—',hint:'Consulta autorizada'},
   {label:'Nesta página',value:!loading&&!error&&result?result.items.length.toLocaleString('pt-BR'):'—',hint:'Registros apresentados'},
   {label:'Clientes ativos',value:!loading&&!error&&result?result.items.filter(x=>x.state.code==='active').length.toLocaleString('pt-BR'):'—',hint:'Na página atual'},
   {label:'Clientes inativos',value:!loading&&!error&&result?result.items.filter(x=>x.state.code==='inactive').length.toLocaleString('pt-BR'):'—',hint:'Na página atual'}
  ].map(metric=><div className="cisne-ref-verified-kpi" key={metric.label}><small>{metric.label}</small><strong>{metric.value}</strong><span>{metric.hint}</span></div>)}
 </section>
 <section className="worklist cisne-ref-inner-worklist"><header className="list-title"><div><h2>Cadastro de clientes</h2><p>Cadastro persistente e ordens vinculadas. Contatos ausentes permanecem não informados.</p></div><div className="command-buttons"><button className="secondary" onClick={()=>void load()} disabled={loading}><RefreshCw size={16}/>Atualizar</button><button className="primary" onClick={()=>edit(null)}><Plus size={16}/>Cadastrar cliente</button></div></header><div className="filters"><label className="search-input"><Search size={16}/><input aria-label="Buscar clientes" placeholder="Razão social, nome ou documento" value={q} onChange={e=>{invalidateList();setQ(e.target.value);setPage(1);}}/></label><select aria-label="Situação do cliente" className="select-filter" value={status} onChange={e=>{invalidateList();setStatus(e.target.value);setPage(1);}}><option value="">Todas as situações</option><option value="active">Ativos</option><option value="inactive">Inativos</option></select></div>{loading?<div className="empty" role="status">Consultando clientes…</div>:error?<div className="empty" role="alert"><p>{error}</p><button className="secondary" onClick={()=>void load()}>Tentar novamente</button></div>:result?.items.length?<EnterpriseSmartGrid<Client> viewId="enterprise-clients"
  caption="Clientes e relacionamentos" rows={result.items} getRowKey={c=>c.id}
  currentPageLabel={'Página '+page+' · '+result.pageInfo.total+' registros autorizados'}
  onOpen={c=>void open(c.id)} openLabel={c=>'Abrir cadastro empresarial de '+c.legalName}
  columns={[
    {key:'legalName',title:'Cliente',required:true,
      render:c=><span className="enterprise-smart-primary"><strong>{c.legalName}</strong><small>{c.tradeName??'Nome fantasia não informado'}</small></span>,
      text:c=>c.legalName,sortValue:c=>c.legalName},
    {key:'document',title:'Documento informado',render:c=>c.document??'Não informado',
      text:c=>c.document??'',sortValue:c=>c.document??''},
    {key:'contact',title:'Contato',render:c=>c.email??c.phone??'Não informado',
      text:c=>c.email??c.phone??''},
    {key:'status',title:'Situação',render:c=><span className="badge">{c.state.label}</span>,
      text:c=>c.state.label,sortValue:c=>c.state.label},
  ] satisfies EnterpriseSmartColumn<Client>[]}/>:<div className="empty"><h3>{result?.pageInfo.sourceTotal?'Nenhum cliente nesta consulta':'Nenhum cliente cadastrado'}</h3><p>{result?.pageInfo.sourceTotal?'Ajuste os filtros para retomar os clientes.':'Cadastre o cliente para criar ordens com vínculo rastreável.'}</p></div>}<footer className="table-footer"><span>{loading||error?'Resultado indisponível':`${result?.pageInfo.total??'—'} clientes · página ${page}`}</span><div className="pagination"><button disabled={loading||!!error||page===1} onClick={()=>{invalidateList();setPage(n=>n-1)}}>Anterior</button><button disabled={loading||!!error||!result?.pageInfo.hasMore} onClick={()=>{invalidateList();setPage(n=>n+1)}}>Próxima</button></div></footer>{contextLoading&&<p role="status" className="linked-info">Consultando contexto…</p>}{contextError&&<p className="form-error" role="alert">{contextError}</p>}
 {context&&!dialog&&<div className="overlay"><aside ref={panel} className="drawer enterprise-object-detail" role="dialog" aria-modal="true" aria-label="Contexto do cliente"><header><div><span className="eyebrow">OBJECT PAGE · CLIENTE</span><span className="badge">{context.state.label}</span></div><button className="icon-button" aria-label="Fechar cliente" disabled={saving} onClick={()=>{setContext(null);commandAttempt.current=null;}}><X size={20}/></button></header><EnterpriseObjectSectionNavigation label="Seções do cliente" sections={[{id:"client-identity",label:"Identificação"},{id:"client-integration",label:"Integrações"},{id:"client-relations",label:"Relacionamentos"},{id:"client-history",label:"Histórico"}]}/><section id="client-identity"><EnterpriseObjectSummary type="CLIENTE" reference={context.id.slice(0,8).toUpperCase()} title={context.legalName} subtitle={context.tradeName??undefined} status={context.state.label} facts={[{label:"Documento informado",value:context.document??"Não informado"},{label:"OS relacionadas",value:context.related?.orders.total??"—"},{label:"Versão",value:context.state.rowVersion}]}/><dl id="client-identity-fields">{[['Nome fantasia',context.tradeName],['Documento informado',context.document],['E-mail',context.email],['Telefone',context.phone]].map(([label,value])=><div key={label}><dt>{label}</dt><dd>{value??'Não informado'}</dd></div>)}</dl><div className="command-buttons">{context.availableCommands.some(c=>c.id==='revise')&&<button className="secondary" disabled={saving} onClick={()=>edit(context)}>Atualizar cadastro</button>}<button className="secondary" disabled={saving} onClick={()=>void changeState()}>{saving?'Executando…':context.availableCommands.find(c=>c.id!=='revise')?.label}</button>{context.state.code==='active'&&<button className="primary" disabled={saving} onClick={()=>onCreateOrder(context)}>Criar ordem de serviço</button>}{nextcrm?.state==='not_linked'&&<button className="secondary" disabled={saving} onClick={()=>void linkNextcrm()}>{saving?'Vinculando…':'Vincular conta NextCRM'}</button>}</div>{commandError&&<div role="alert" className="form-error">{commandError}<button className="text-button" disabled={saving} onClick={()=>{commandAttempt.current=null;void open(context.id);}}>Atualizar contexto</button></div>}</section><h3 id="client-integration">Integração NextCRM</h3><p className="linked-info">Gerencie contas, atualizações e conciliação NextCRM diretamente no CISNE ERP. Nenhum login adicional é necessário.</p>{nextcrm?.sync&&<div className="linked-info" role="status">
<strong>{nextcrm.sync.status==='pending'?'Sincronização automática pendente':nextcrm.sync.status==='processing'?'Sincronização automática em processamento':nextcrm.sync.status==='completed'?'Último evento ERP processado':nextcrm.sync.status==='blocked'?'Automação aguardando pré-requisito empresarial':'Automação requer intervenção técnica'}</strong>
<small>{nextcrm.sync.lastErrorCode==='IDENTITY_MAPPING_REQUIRED'?'Vincule uma identidade NextCRM autorizada para iniciar a operação.':nextcrm.sync.lastErrorCode==='ACCOUNT_MAPPING_CONFLICT'?'O vínculo de conta deve ser revisado.':nextcrm.sync.lastErrorCode==='NEXTCRM_UNAVAILABLE'?'Falha temporária de comunicação; o processamento será repetido.':'O status apresentado provém do processamento persistido no ERP.'}</small>
{(nextcrm.sync.status==='dead'||(nextcrm.sync.status==='blocked'&&
  nextcrm.sync.lastErrorCode==='IDENTITY_MAPPING_REQUIRED'))&&nextcrm.sync.eventId&&<button
 className="secondary" disabled={saving||nextcrmLoading}
 onClick={()=>void retryNextcrm()}>
 {saving?'Reenfileirando…':'Reprocessar sincronização'}
</button>}
</div>}{nextcrmLoading?<p role="status" className="linked-info">Consultando vínculo aprovado…</p>:nextcrm?.mapped?<div className="linked-info"><strong>{nextcrm.state==='synchronized'?'Perfil NextCRM sincronizado':nextcrm.state==='reconciliation_required'?'Perfil NextCRM — conciliação pendente':'Vínculo NextCRM aprovado; perfil indisponível'}</strong><small>Conta {nextcrm.mapping?.accountId.slice(0,8).toUpperCase()} · instância {nextcrm.mapping?.instanceKey} · verificado em {new Intl.DateTimeFormat('pt-BR',{timeZone:'America/Porto_Velho',dateStyle:'short',timeStyle:'short'}).format(new Date(nextcrm.mapping!.verifiedAt))}</small>{nextcrm.state==='reconciliation_required'&&nextcrm.profile&&<button
 className="secondary" disabled={saving} onClick={()=>void reconcileNextcrm()}>
 {saving?'Conciliando…':'Conciliar dados de relacionamento'}
</button>}</div>:<div className="linked-info"><strong>{nextcrm?.state==='unavailable'?'NextCRM indisponível — ERP continua operacional':'Cliente sem vínculo NextCRM'}</strong><small>{nextcrm?.message??'O vínculo aprovado ainda não está disponível para este contexto.'}</small>{nextcrmError&&<small>{nextcrmError}</small>}</div>}{nextcrm?.mapped&&nextcrm.profile&&<section className="crm-profile" aria-label="Perfil empresarial NextCRM">
<h3>Dados empresariais NextCRM</h3><button className="secondary" disabled={saving} onClick={()=>{setCommandError('');setCrmEditing(true);}}>Editar dados CRM</button>
<div className="profile-section"><strong>Identificação CRM</strong><dl>
{[['Conta',nextcrm.profile.name],['Tipo',nextcrm.profile.type],['Documento fiscal',nextcrm.profile.vat??nextcrm.profile.companyId],['Situação',nextcrm.profile.status],['Setor',nextcrm.profile.industry]].map(([label,value])=><div key={label}><dt>{label}</dt><dd>{value??'Não informado'}</dd></div>)}
</dl></div>
<div className="profile-section"><strong>Contato e comunicação</strong><dl>
{[['E-mail',nextcrm.profile.email],['Telefone comercial',nextcrm.profile.officePhone],['Fax',nextcrm.profile.fax],['Website',nextcrm.profile.website]].map(([label,value])=><div key={label}><dt>{label}</dt><dd>{value??'Não informado'}</dd></div>)}
</dl></div>
<div className="profile-section"><strong>Endereço de cobrança</strong><dl>
{[['Logradouro',nextcrm.profile.billingStreet],['CEP',nextcrm.profile.billingPostalCode],['Cidade',nextcrm.profile.billingCity],['Estado',nextcrm.profile.billingState],['País',nextcrm.profile.billingCountry]].map(([label,value])=><div key={label}><dt>{label}</dt><dd>{value??'Não informado'}</dd></div>)}
</dl></div>
<div className="profile-section"><strong>Endereço de entrega</strong><dl>
{[['Logradouro',nextcrm.profile.shippingStreet],['CEP',nextcrm.profile.shippingPostalCode],['Cidade',nextcrm.profile.shippingCity],['Estado',nextcrm.profile.shippingState],['País',nextcrm.profile.shippingCountry]].map(([label,value])=><div key={label}><dt>{label}</dt><dd>{value??'Não informado'}</dd></div>)}
</dl></div>
<div className="profile-section"><strong>Perfil comercial</strong><dl>
{[['Receita anual',nextcrm.profile.annualRevenue],['Empresa relacionada',nextcrm.profile.memberOf],['Descrição',nextcrm.profile.description]].map(([label,value])=><div key={label}><dt>{label}</dt><dd>{value??'Não informado'}</dd></div>)}
</dl></div>
</section>}<h3 id="client-relations">Registros relacionados</h3><button className="related" onClick={()=>onOrders(context.id)}><span><strong>Ordens de serviço</strong><small>{context.related.orders.total} ordens vinculadas</small></span></button><h3 id="client-history">Histórico recente · até 20 comandos</h3>{context.history.map((entry,i)=><div key={i} className="event-row"><span>{{register:'Cadastro registrado',revise:'Cadastro atualizado',activate:'Cliente ativado',deactivate:'Cliente desativado'}[entry.command]??entry.command}</span><small>{new Intl.DateTimeFormat('pt-BR',{timeZone:'America/Porto_Velho',dateStyle:'short',timeStyle:'short'}).format(new Date(entry.createdAt))}</small></div>)}{context.warnings.map(w=><p className="linked-info" key={w}>{w}</p>)}</aside></div>}
 {crmEditing&&context&&nextcrm?.profile&&<div className="overlay modal-overlay"><section ref={panel} className="modal" role="dialog" aria-modal="true" aria-label="Editar dados CRM"><header><h2>Editar dados CRM</h2><button className="icon-button" disabled={saving} aria-label="Fechar edição CRM" onClick={()=>{setCrmEditing(false);commandAttempt.current=null;}}><X size={20}/></button></header><form onSubmit={submitCrm}><h3>Contato</h3><label>Telefone comercial<input name="officePhone" defaultValue={nextcrm.profile.officePhone??''} maxLength={200}/></label><label>Website<input name="website" defaultValue={nextcrm.profile.website??''} maxLength={200}/></label><label>E-mail<input type="email" name="email" defaultValue={nextcrm.profile.email??''} maxLength={254}/></label><h3>Endereço de cobrança</h3><label>Logradouro<input name="billingStreet" defaultValue={nextcrm.profile.billingStreet??''} maxLength={500}/></label><label>CEP<input name="billingPostalCode" defaultValue={nextcrm.profile.billingPostalCode??''} maxLength={50}/></label><label>Cidade<input name="billingCity" defaultValue={nextcrm.profile.billingCity??''} maxLength={200}/></label><label>Estado<input name="billingState" defaultValue={nextcrm.profile.billingState??''} maxLength={100}/></label><label>País<input name="billingCountry" defaultValue={nextcrm.profile.billingCountry??''} maxLength={100}/></label><h3>Endereço de entrega</h3><label>Logradouro<input name="shippingStreet" defaultValue={nextcrm.profile.shippingStreet??''} maxLength={500}/></label><label>CEP<input name="shippingPostalCode" defaultValue={nextcrm.profile.shippingPostalCode??''} maxLength={50}/></label><label>Cidade<input name="shippingCity" defaultValue={nextcrm.profile.shippingCity??''} maxLength={200}/></label><label>Estado<input name="shippingState" defaultValue={nextcrm.profile.shippingState??''} maxLength={100}/></label><label>País<input name="shippingCountry" defaultValue={nextcrm.profile.shippingCountry??''} maxLength={100}/></label><h3>Perfil comercial</h3><label>Descrição<textarea name="description" defaultValue={nextcrm.profile.description??''} maxLength={500}/></label><label>Receita anual<input name="annualRevenue" defaultValue={nextcrm.profile.annualRevenue??''} maxLength={100}/></label>{commandError&&<p role="alert" className="form-error">{commandError}</p>}<footer><button type="button" className="secondary" disabled={saving} onClick={()=>setCrmEditing(false)}>Cancelar</button><button className="primary" disabled={saving}>{saving?'Salvando…':'Salvar dados CRM'}</button></footer></form></section></div>}
 {dialog&&<div className="overlay modal-overlay"><section ref={panel} className="modal" role="dialog" aria-modal="true" aria-label={dialog.client?'Atualizar cliente':'Cadastrar cliente'}><header><h2>{dialog.client?'Atualizar cliente':'Cadastrar cliente'}</h2><button className="icon-button" disabled={saving} aria-label="Fechar cadastro" onClick={closeCadastro}><X size={20}/></button></header><form onSubmit={submit} className="client-registration-form">
  {pendingCrmSave?.formKey===dialog.key&&<div className="linked-info" role="status">
   Cliente já registrado no ERP. Os dados do cadastro estão protegidos contra reenvio;
   conclua somente a integração NextCRM ou abra o cliente registrado.
  </div>}
  <fieldset disabled={!!pendingCrmSave} style={{border:0,padding:0,margin:0,minWidth:0,width:'100%'}}>
  <div className="form-section"><span className="eyebrow">CADASTRO ERP</span><h3>Identificação e contato</h3><p>Dados operacionais persistidos no CISNE Field.</p>
   <div className="form-grid">
    <label>Razão social / nome<input name="legalName" required minLength={2} defaultValue={dialog.client?.legalName??''}/></label>
    <label>Nome fantasia<input name="tradeName" defaultValue={dialog.client?.tradeName??''}/></label>
    <label>Documento informado<input name="document" defaultValue={dialog.client?.document??''}/></label>
    <label>E-mail<input type="email" name="email" defaultValue={dialog.client?.email??''}/></label>
    <label>Telefone<input name="phone" defaultValue={dialog.client?.phone??''}/></label>
   </div>
  </div>
  <div className="form-section"><span className="eyebrow">PERFIL CRM</span><h3>Dados empresariais do NextCRM</h3><p>Quando houver contexto autorizado, estes dados são gravados na conta CRM real vinculada ao cliente.</p>
   <div className="form-grid">
    <label>Telefone comercial<input name="officePhone" defaultValue={nextcrm?.profile?.officePhone??''}/></label>
    <label>Website<input name="website" type="url" defaultValue={nextcrm?.profile?.website??''}/></label>
    <label>Fax<input name="fax" defaultValue={nextcrm?.profile?.fax??''}/></label>
    <label>Identificação fiscal CRM<input name="companyId" defaultValue={nextcrm?.profile?.companyId??''}/></label>
    <label>VAT / inscrição<input name="vat" defaultValue={nextcrm?.profile?.vat??''}/></label>
    <label>Receita anual<input name="annualRevenue" defaultValue={nextcrm?.profile?.annualRevenue??''}/></label>
    <label>Empresa relacionada<input name="memberOf" defaultValue={nextcrm?.profile?.memberOf??''}/></label>
   </div>
  </div>
  <div className="form-section"><span className="eyebrow">ENDEREÇO DE COBRANÇA</span><div className="form-grid">
   <label>Logradouro<input name="billingStreet" defaultValue={nextcrm?.profile?.billingStreet??''}/></label>
   <label>CEP<input name="billingPostalCode" defaultValue={nextcrm?.profile?.billingPostalCode??''}/></label>
   <label>Cidade<input name="billingCity" defaultValue={nextcrm?.profile?.billingCity??''}/></label>
   <label>Estado<input name="billingState" defaultValue={nextcrm?.profile?.billingState??''}/></label>
   <label>País<input name="billingCountry" defaultValue={nextcrm?.profile?.billingCountry??''}/></label>
  </div></div>
  <div className="form-section"><span className="eyebrow">ENDEREÇO DE ENTREGA</span><div className="form-grid">
   <label>Logradouro<input name="shippingStreet" defaultValue={nextcrm?.profile?.shippingStreet??''}/></label>
   <label>CEP<input name="shippingPostalCode" defaultValue={nextcrm?.profile?.shippingPostalCode??''}/></label>
   <label>Cidade<input name="shippingCity" defaultValue={nextcrm?.profile?.shippingCity??''}/></label>
   <label>Estado<input name="shippingState" defaultValue={nextcrm?.profile?.shippingState??''}/></label>
   <label>País<input name="shippingCountry" defaultValue={nextcrm?.profile?.shippingCountry??''}/></label>
  </div></div>
  <div className="form-section"><span className="eyebrow">CONTEXTO COMERCIAL</span><label>Descrição empresarial<textarea name="description" rows={4} defaultValue={nextcrm?.profile?.description??''}/></label></div>
  </fieldset>
  {commandError&&<div role="alert" className="form-error">{commandError}</div>}
  <footer><button type="button" className="secondary" disabled={saving} onClick={closeCadastro}>{pendingCrmSave?'Abrir cliente no ERP':'Cancelar'}</button><button className="primary" disabled={saving}>{saving?'Salvando…':pendingCrmSave?'Concluir integração NextCRM':'Salvar cadastro'}</button></footer>
 </form></section></div>}
 </section></div>;
}

export default function EnterpriseClientsWorkspace(props: Parameters<typeof ClientsWorkspace>[0]) {
 return <ClientsWorkspace {...props}/>;
}
