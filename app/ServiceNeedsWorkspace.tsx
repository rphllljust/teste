'use client';
import {useCallback,useEffect,useRef,useState,type FormEvent} from 'react';
import {EnterprisePageHeader} from './components/enterprise/EnterprisePrimitives';
import {ApiResponseError,readApiJson} from '../lib/api/client-response';
import EnterpriseAccessNotice from './components/enterprise/EnterpriseAccessNotice';
import ServiceNeedsCommercialPanel,{type Commercial,type Request as AdditionalRequest} from './ServiceNeedsCommercialPanel';
import ServiceNeedEmployeeFieldPanel from './ServiceNeedEmployeeFieldPanel';
import ServiceNeedsReadinessPanel from './ServiceNeedsReadinessPanel';
import ServiceNeedsPlanBuilder,{type PlanRevision} from './ServiceNeedsPlanBuilder';
import ServiceNeedsWorkReviewPanel,{type WorkReport} from './ServiceNeedsWorkReviewPanel';
import ServiceNeedsMeasurementPanel from './ServiceNeedsMeasurementPanel';
import ServiceNeedsFinanceIntegrityPanel from './ServiceNeedsFinanceIntegrityPanel';
import ServiceNeedsLogisticsPanel from './ServiceNeedsLogisticsPanel';
import ServiceEnterpriseJourney from './ServiceEnterpriseJourney';
import ServiceCostToServe from './ServiceCostToServe';
import ServiceFieldTimePanel from './ServiceFieldTimePanel';
import ServiceNeedsSupplyDemand from './ServiceNeedsSupplyDemand';
import ServiceNeedsCommercialOrigins from './ServiceNeedsCommercialOrigins';
import ServiceQualityHolds from './ServiceQualityHolds';
import ServiceNeedsMaterialPlanPanel from './ServiceNeedsMaterialPlanPanel';
import ServiceNeedsFulfillmentGate from './ServiceNeedsFulfillmentGate';
import ServiceNeedsControlTower from './ServiceNeedsControlTower';

type Tenant={id:string;name:string;role:string};
type Need={id:string;channel:string;originRef:string;clientName:string;contactName:string;serviceDescription:string;requestedDate:string;priority:string;status:string;orderId:string|null};
type Event={event:string;actorId:string;reason:string|null;createdAt:string};
type Detail={need:Need;planHistory?:PlanRevision[];workReports?:WorkReport[];executionVariance?:{kind:string;resourceRef:string;unit:string;plannedMilli:string;actualMilli:string;varianceMilli:string}[];events:Event[];planned:{kind:string;resourceRef:string;quantityMilli:number;unit:string}[];actual:{kind:string;resourceRef:string;quantityMilli:number;unit:string}[];assignments:{id:string;employeeActorId:string;events:string[]}[];financials?:{estimatedCostCents:number;marginBps:number}|null;commercial?:Commercial;additionalRequests?:AdditionalRequest[];fieldEvents?:{id:string;eventType:string;description:string;quantityMilli:string|null;unit:string|null;evidenceRef:string|null;actorId:string;createdAt:string}[]};
type InboxItem={assignmentId:string;needId:string;orderId:string|null;clientName:string;serviceDescription:string;location:string;requestedDate:string;status:string;events:string[];workReview?:{reportId:string;submittedAt:string;status:string;reason:string|null}|null;planned:{kind:string;resourceRef:string;quantityMilli:string;unit:string}[]};
type AssignmentMonitorItem={needId:string;orderId:string|null;assignmentId:string|null;clientName:string;serviceDescription:string;status:string;priority:string;requestedDate:string;operatorLogin:string|null;operatorEligible:boolean;viewed:boolean;received:boolean;assignedAt:string|null};
type AssignmentMonitor={items:AssignmentMonitorItem[];summary:{total:number;unassigned:number;awaitingReceipt:number};pageInfo:{page:number;pageSize:number;total:number;hasMore:boolean}};
const uuid=()=>crypto.randomUUID();
async function api<T>(url:string,body?:object,signal?:AbortSignal):Promise<T>{
 const response=await fetch(url,{signal,method:body?'POST':'GET',credentials:'same-origin',cache:'no-store',headers:body?{'Content-Type':'application/json'}:undefined,body:body?JSON.stringify(body):undefined});
 return readApiJson<T>(response,'Operação indisponível.');
}
/** Refuse malformed personal inboxes rather than replacing assigned work with a false empty state. */
export function validateEmployeeInbox(value:unknown):InboxItem[]{
 const data=value as {items?:Array<Omit<InboxItem,'events'>&{events:string[]|null}>}|null;
 if(!Array.isArray(data?.items))throw Error('Caixa pessoal retornou atribuições inválidas.');
 // PostgreSQL array_agg returns NULL for an assignment with no events yet.
 // This is a valid new assignment, not a missing or failed authorization.
 return data.items.map(item=>{
  const events=item?.events===null?[]:item?.events;
  if(typeof item?.assignmentId!=='string'||!item.assignmentId||
   typeof item.needId!=='string'||!item.needId||!Array.isArray(events)||
   !events.every(event=>typeof event==='string')||
   typeof item.status!=='string')
   throw Error('Caixa pessoal retornou atribuições inválidas.');
  return {...item,events};
 });
}
export default function ServiceNeedsWorkspace({mode='needs',onOpenOrder,onManageNeeds}:{mode?:'needs'|'inbox';onOpenOrder?:(id:string)=>void;onManageNeeds?:()=>void}){
 const [tenants,setTenants]=useState<Tenant[]>([]);
 const [tenantReadState,setTenantReadState]=useState<'loading'|'ready'|'authentication'|'failure'>('loading');
 const [tenantId,setTenantId]=useState('');
 const [items,setItems]=useState<Need[]>([]);
 const [inbox,setInbox]=useState<InboxItem[]>([]);
 const [monitor,setMonitor]=useState<AssignmentMonitor|null>(null);
 const [monitorPage,setMonitorPage]=useState(1);
 const [monitorLoading,setMonitorLoading]=useState(false);
 const [monitorError,setMonitorError]=useState('');
 const [selected,setSelected]=useState('');
 const [detail,setDetail]=useState<Detail|null>(null);
 const [pending,setPending]=useState(false);
 const [loading,setLoading]=useState(true);
 const [page,setPage]=useState(1);
 const [search,setSearch]=useState('');
 const [needView,setNeedView]=useState<'all'|'unlinked'|'linked'|'released'>('all');
 const [appliedSearch,setAppliedSearch]=useState('');
 const [pageInfo,setPageInfo]=useState<{page:number;pageSize:number;total:number;hasMore:boolean}|null>(null);
 const [error,setError]=useState('');
 const [notice,setNotice]=useState('');
 const [revision,setRevision]=useState(0);
 const [reason,setReason]=useState('');
 const [orderCategory,setOrderCategory]=useState('Serviços');
 const [employeeId,setEmployeeId]=useState('');
 const [assignmentCandidates,setAssignmentCandidates]=useState<{employees:{actorId:string;loginHandle:string;professionalId:string|null}[]}|null>(null);
 const [proposalRef,setProposalRef]=useState('');
 const [rcRef,setRcRef]=useState('');
 const [otherRefs,setOtherRefs]=useState('');
 const [contactPhone,setContactPhone]=useState('');
 const [contactEmail,setContactEmail]=useState('');
 const [additional,setAdditional]=useState('');
 const commandAttempts=useRef(new Map<string,string>());
 const createAttempt=useRef<{signature:string;id:string;key:string}|null>(null);
 const transactionPending=useRef(false);
 const [evidence,setEvidence]=useState('');
 const [clientName,setClientName]=useState('');
 const [contactName,setContactName]=useState('');
 const [originRef,setOriginRef]=useState('');
 const [description,setDescription]=useState('');
 const [location,setLocation]=useState('');
 const [requestedDate,setRequestedDate]=useState('');
 const [channel,setChannel]=useState('portal');
 const [priority,setPriority]=useState('normal');
 const [contractRef,setContractRef]=useState('');
 const [poRef,setPoRef]=useState('');
 const [commercialTerms,setCommercialTerms]=useState('');
 const tenant=tenants.find(x=>x.id===tenantId);
 const root='/api/enterprise/tenants/'+encodeURIComponent(tenantId);
 const invalidateQueue=()=>{setItems([]);setInbox([]);setPageInfo(null);setLoading(true);};
 const refresh=useCallback(()=>setRevision(v=>v+1),[]);
 useEffect(()=>{
  let live=true;const controller=new AbortController();
  void api<{items:Tenant[]}>('/api/enterprise/tenants',undefined,controller.signal).then(x=>{
   if(!live||controller.signal.aborted)return;
   if(!Array.isArray(x.items))throw Error('Consulta de empresas retornou dados inválidos.');
   setTenants(x.items);setTenantId(prev=>x.items.some(t=>t.id===prev)?prev:x.items[0]?.id??'');
   setTenantReadState('ready');setError('');
  }).catch(e=>{
   if(!live||controller.signal.aborted)return;
   setTenants([]);setTenantId('');
   setTenantReadState(e instanceof ApiResponseError&&(e.status===401||e.status===403)?'authentication':'failure');
   setError(e instanceof Error?e.message:'Não foi possível consultar as empresas autorizadas.');
  });
  return()=>{live=false;controller.abort();};
 },[revision]);
 useEffect(()=>{
  if(!tenantId)return;
  let live=true;const controller=new AbortController();
  const base='/api/enterprise/tenants/'+encodeURIComponent(tenantId);
  const run=async()=>{
   setLoading(true);
   try{
    const [queue,assigned]=await Promise.all([
     mode==='needs'?api<{items:Need[];pageInfo:{page:number;pageSize:number;total:number;hasMore:boolean}}>(
      base+'/service-needs?page='+page+'&pageSize=50&q='+encodeURIComponent(appliedSearch),undefined,controller.signal
     ):Promise.resolve({items:[] as Need[],pageInfo:null}),
     mode==='inbox'&&tenant?.role==='operator'?api<{items:InboxItem[]}>(base+'/employee-inbox',undefined,controller.signal):Promise.resolve({items:[] as InboxItem[]})
    ]);
    if(!live)return;
    if(mode==='needs'&&!Array.isArray(queue.items))throw Error('Carteira de necessidades retornou itens inválidos.');
    setItems(queue.items);setInbox(mode==='inbox'?validateEmployeeInbox(assigned):[]);
    setPageInfo(queue.pageInfo);
    setError('');
   }catch(e){if(live){setError((e as Error).message);setItems([]);setInbox([]);setPageInfo(null);}}
   finally{if(live)setLoading(false);}
  };
  void run();
  return()=>{live=false;controller.abort();};
 },[tenantId,mode,tenant?.role,revision,page,appliedSearch]);
 useEffect(()=>{
  const controller=new AbortController();
  let live=true;
  queueMicrotask(()=>{if(live&&!controller.signal.aborted){setDetail(null);setAssignmentCandidates(null);}});
  if(!selected||!tenantId)return()=>{live=false;controller.abort();};
  const root='/api/enterprise/tenants/'+encodeURIComponent(tenantId);
  void api<Detail>(root+'/service-needs/'+encodeURIComponent(selected),undefined,controller.signal)
   .then(async x=>{
    if(!live||controller.signal.aborted)return;
    if(x.need?.id!==selected||!Array.isArray(x.events))
     throw Error('Detalhe da necessidade divergente ou incompleto.');
    setDetail(x);
    if(x.need.status==='released'&&mode==='needs'){
     try{
      const candidates=await api<{employees:{actorId:string;loginHandle:string;professionalId:string|null}[]}>(
       root+'/employee-links',undefined,controller.signal);
      if(!Array.isArray(candidates.employees))throw Error('Candidatos retornados em formato inválido.');
      if(live&&!controller.signal.aborted)setAssignmentCandidates(candidates);
     }catch(e){if(live&&!controller.signal.aborted)
      setError(e instanceof Error?e.message:'Candidatos indisponíveis.');}
    }
   }).catch(e=>{if(live&&!controller.signal.aborted){
    setDetail(null);setError(e instanceof Error?e.message:'Necessidade indisponível.');
   }});
  return()=>{live=false;controller.abort();};
 },[tenantId,selected,revision,mode]);
 // Management reads are separate from employee acknowledgements and execution.
 useEffect(()=>{
  let live=true;const controller=new AbortController();
  const eligible=mode==='inbox'&&Boolean(tenantId)&&['owner','admin'].includes(tenant?.role??'');
  // Reset the displayed view in a scheduled callback rather than synchronously
  // cascading a React render from within the effect itself.
  queueMicrotask(()=>{if(live&&!controller.signal.aborted){
   setMonitor(null);setMonitorError('');setMonitorLoading(eligible);
  }});
  if(!eligible)return()=>{live=false;controller.abort();};
  const base='/api/enterprise/tenants/'+encodeURIComponent(tenantId);
  void api<AssignmentMonitor>(base+'/assignment-monitor?page='+monitorPage,undefined,controller.signal)
   .then(report=>{
    if(!live||controller.signal.aborted)return;
    if(!Array.isArray(report.items)||!report.pageInfo||!report.summary)
     throw Error('Acompanhamento de atribuições retornou dados inválidos.');
    setMonitor(report);setMonitorError('');
   }).catch(e=>{if(live&&!controller.signal.aborted){
    setMonitor(null);setMonitorError(e instanceof Error?e.message:'Acompanhamento indisponível.');
   }}).finally(()=>{if(live&&!controller.signal.aborted)setMonitorLoading(false);});
  return()=>{live=false;controller.abort();};
 },[tenantId,mode,tenant?.role,revision,monitorPage]);
 const submit=async(url:string,body:object,success:string):Promise<boolean>=>{
  if(transactionPending.current)return false;
  transactionPending.current=true;setPending(true);setError('');setNotice('');
  try{
   const receipt=await api<{ok?:boolean}>(url,body);
   if(receipt.ok!==true)throw Error('A operação não foi confirmada pelo servidor. Consulte o histórico antes de modificar o comando.');
   setNotice(success);refresh();return true;
  }catch(e){setError(e instanceof Error?e.message:'Operação indisponível.');return false;}
  finally{transactionPending.current=false;setPending(false);}
 };
 const command=async(needId:string,commandName:string,data:Record<string,unknown>={})=>{
  const signature=JSON.stringify({tenantId,needId,commandName,data});
  let key=commandAttempts.current.get(signature);
  if(!key){key=uuid();commandAttempts.current.set(signature,key);}
  const done=await submit(root+'/service-needs/'+encodeURIComponent(needId)+'/commands',
   {commandKey:key,command:commandName,...data},'Comando registrado e auditado.');
  if(done)commandAttempts.current.delete(signature);
 };
 async function createNeed(e:FormEvent<HTMLFormElement>){
  e.preventDefault();if(transactionPending.current)return;
  const contents={channel,priority,originRef,clientName,contactName,
   contactPhone:contactPhone||null,contactEmail:contactEmail||null,serviceDescription:description,
   location,requestedDate,proposalRef:proposalRef||null,contractRef:contractRef||null,
   poRef:poRef||null,rcRef:rcRef||null,otherRefs:otherRefs||null,commercialTerms:commercialTerms||null};
  const signature=JSON.stringify({tenantId,contents});
  if(createAttempt.current?.signature!==signature)createAttempt.current={signature,id:uuid(),key:uuid()};
  const attempt=createAttempt.current;
  transactionPending.current=true;setPending(true);setError('');setNotice('');
  try{
   const result=await api<{ok?:boolean;needId:string}>(root+'/service-needs',{
    ...contents,id:attempt.id,commandKey:attempt.key,
   });
   if(result.ok!==true||result.needId!==attempt.id)
    throw Error('Servidor não confirmou a criação da necessidade. Verifique o dossiê antes de tentar novamente.');
   createAttempt.current=null;
   setSelected(result.needId);setDetail(null);setPage(1);setSearch('');setAppliedSearch('');
   setNotice('Necessidade registrada com sucesso. Dossiê selecionado para análise e aprovação.');
   refresh();
  }catch(err){setError(err instanceof Error?err.message:'Não foi possível registrar a necessidade.');}
  finally{transactionPending.current=false;setPending(false);}
 }
 return <section className="enterprise-governance enterprise-governance-embedded" aria-label={mode==='needs'?'Necessidades de serviço':'Caixa do empregado'}>
  <EnterprisePageHeader eyebrow="OPERAÇÕES · FLUXO TRANSACIONAL"
   title={mode==='needs'?'Necessidades de serviço':'Minha caixa de ordens'}
   description={mode==='needs'?'Entrada, análise, aprovação, OS, planejamento, liberação e atribuição com trilha auditável.':'Atribuições recebidas da empresa, confirmação pessoal e início de execução.'}
   actions={<button type="button" className="secondary" onClick={refresh} disabled={pending}>Atualizar</button>}/>
  {mode==='needs'&&<section className="cisne-needs-kpi-band" aria-label="Indicadores de necessidades autorizadas">
   <div className="cisne-needs-kpi"><small>Necessidades no filtro</small><strong>{tenantId&&pageInfo&&!error?pageInfo.total.toLocaleString('pt-BR'):'—'}</strong><span>Consulta autenticada</span></div>
   <div className="cisne-needs-kpi"><small>Nesta página</small><strong>{tenantId&&pageInfo&&!error?items.length.toLocaleString('pt-BR'):'—'}</strong><span>Lista autorizada · até 50 por página</span></div>
   <div className="cisne-needs-kpi"><small>Com OS vinculada</small><strong>{tenantId&&pageInfo&&!error?items.filter(item=>Boolean(item.orderId)).length.toLocaleString('pt-BR'):'—'}</strong><span>Registros da página atual</span></div>
   <div className="cisne-needs-kpi"><small>Liberadas</small><strong>{tenantId&&pageInfo&&!error?items.filter(item=>item.status==='released').length.toLocaleString('pt-BR'):'—'}</strong><span>Situação persistida · página atual</span></div>
  </section>}
  {mode==='needs'&&tenantId&&<nav className="cisne-needs-reference-tabs" aria-label="Situação das necessidades na página atual">
   {([{value:'all',label:'Todas'},{value:'unlinked',label:'Sem OS'},{value:'linked',label:'Com OS'},{value:'released',label:'Liberadas'}] as const).map(tab=><button type="button" key={tab.value}
     aria-pressed={needView===tab.value} className={needView===tab.value?'on':''}
     onClick={()=>setNeedView(tab.value)}>{tab.label}</button>)}
   <span>Filtro aplicado à página consultada</span>
  </nav>}
  {tenantReadState==='loading'&&<div className="cisne-enterprise-read-loading" role="status">Verificando vínculo empresarial autorizado…</div>}
  {tenantReadState==='authentication'&&<EnterpriseAccessNotice mode="authentication"
   title="Sessão de homologação necessária"
   description="A consulta de empresas foi negada. Entre com uma identidade autorizada antes de consultar necessidades, atribuições ou documentos."
   onRetry={refresh}/>}
  {tenantReadState==='failure'&&<EnterpriseAccessNotice mode="failure"
   title="Não foi possível verificar o vínculo empresarial"
   description="A consulta às empresas falhou. Não é possível concluir que esta identidade não tem vínculo enquanto o servidor não responder."
   onRetry={refresh}/>}
  {tenantReadState==='ready'&&!tenantId&&<EnterpriseAccessNotice mode="membership"
   title="Nenhuma empresa ativa vinculada"
   description="A consulta foi autenticada, mas não encontrou organização ativa associada à identidade. Consulte a governança para verificar a associação empresarial."
   onRetry={refresh}/>}
  {tenantReadState==='ready'&&tenantId&&<div className="enterprise-governance-panel cisne-needs-active-context">
   <label>Empresa ativa
    <select value={tenantId} disabled={pending} onChange={e=>{commandAttempts.current.clear();createAttempt.current=null;setTenantId(e.target.value);setSelected('');setDetail(null);setError('');setItems([]);setInbox([]);setPageInfo(null);setAssignmentCandidates(null);setEmployeeId('');setMonitor(null);setMonitorPage(1);setPage(1);setSearch('');setAppliedSearch('');setLoading(true);}}>
     {tenants.length===0&&<option value="">Nenhuma empresa vinculada</option>}
     {tenants.map(t=><option value={t.id} key={t.id}>{t.name} · {t.role}</option>)}
    </select>
   </label>
   {error&&<p role="alert" className="form-error">{error}</p>}
   {notice&&<p role="status" className="linked-info">{notice}</p>}
  </div>}
  {tenantId&&mode==='inbox'&&<div className="enterprise-governance-panel">
   <h2>{tenant?.role==='operator'?'Ordens atribuídas a esta identidade':'Controle de atribuições da empresa'}</h2>
   {tenant?.role!=='operator'&&<p role="status">Este acesso tem função {tenant?.role??'não identificada'}. A conta compartilhada do staging não substitui a conta do empregado. Confirmação de recebimento e execução exigem a conta individual do empregado. O acompanhamento administrativo abaixo não concede permissão de agir em nome de terceiros.</p>}
   {tenant?.role==='operator'&&!loading&&!error&&!inbox.length&&<p role="status">Nenhuma OS foi atribuída a este operador. É necessário login pessoal habilitado, vínculo empresarial ativo, vínculo com profissional, liberação da necessidade e atribuição pelo controlador. Atualizar a consulta não cria ordens.</p>}
   {['owner','admin'].includes(tenant?.role??'')&&<section className="enterprise-governance-panel" aria-label="Acompanhamento de atribuições da empresa">
    <h3>Acompanhamento de atribuições da empresa</h3>
    <p>Visão administrativa da empresa selecionada, distinta da caixa pessoal do operador.</p>
    {monitorLoading&&<p role="status">Consultando atribuições reais da empresa…</p>}
    {monitorError&&<p role="alert" className="form-error">{monitorError}</p>}
    {monitor&&!monitorLoading&&<>
     <p role="status">Registros: <strong>{monitor.summary.total}</strong> · Sem operador atribuído: <strong>{monitor.summary.unassigned}</strong> · Aguardando recebimento: <strong>{monitor.summary.awaitingReceipt}</strong>.</p>
     {monitor.items.length===0&&<p>Não há necessidades liberadas ou atribuídas neste contexto. Este total não equivale à contagem geral de ordens de serviço.</p>}
     {monitor.items.map(item=><article key={item.assignmentId??item.needId} className="enterprise-governance-panel">
      <strong>{item.clientName}</strong><p>{item.serviceDescription}</p>
      <p>Prazo: {item.requestedDate} · Situação: {item.status} · Prioridade: {item.priority}</p>
      <p>{item.assignmentId
       ?<>Operador: {item.operatorLogin??'Conta individual indisponível'} · {item.operatorEligible?'Credencial/vínculo ativos':'Identidade ou vínculo inativo'} · {item.received?'Recebimento confirmado':item.viewed?'Visualizada, aguardando recebimento':'Aguardando visualização'}</>
       :'Sem atribuição: selecione o operador na gestão de necessidades.'}</p>
      <div className="form-row">
       {item.orderId&&<button type="button" className="secondary" onClick={()=>onOpenOrder?.(item.orderId!)}>Abrir OS vinculada</button>}
       {onManageNeeds&&<button type="button" onClick={onManageNeeds}>Gerenciar necessidade e atribuição</button>}
      </div>
     </article>)}
     {monitor.pageInfo.total>monitor.pageInfo.pageSize&&<div className="form-row" aria-label="Paginação do acompanhamento">
      <button type="button" disabled={monitorPage===1||monitorLoading} onClick={()=>setMonitorPage(x=>Math.max(1,x-1))}>Anterior</button>
      <span>Página {monitor.pageInfo.page} · {monitor.pageInfo.total} registros</span>
      <button type="button" disabled={!monitor.pageInfo.hasMore||monitorLoading} onClick={()=>setMonitorPage(x=>x+1)}>Próxima</button>
     </div>}
    </>}
    {onManageNeeds&&<button type="button" className="primary" onClick={onManageNeeds}>Abrir gestão de necessidades e atribuições</button>}
   </section>}
   {inbox.map(x=><article key={x.assignmentId} className="enterprise-governance-panel">
    <strong>{x.clientName}</strong><p>{x.serviceDescription}</p>
    <p>{x.location} · {x.requestedDate} · {x.status} · {x.events.join(' → ')}</p>
    <div className="form-row">
     {['released','executing'].includes(x.status)&&!x.events.includes('viewed')&&<button type="button" disabled={pending} onClick={()=>void command(x.needId,'mark_viewed',{assignmentId:x.assignmentId})}>Confirmar visualização</button>}
     {['released','executing'].includes(x.status)&&x.events.includes('viewed')&&!x.events.includes('received')&&<button type="button" disabled={pending} onClick={()=>void command(x.needId,'mark_received',{assignmentId:x.assignmentId})}>Confirmar recebimento</button>}
     {x.orderId&&<button type="button" className="secondary" disabled={pending} onClick={()=>onOpenOrder?.(x.orderId!)}>Abrir OS vinculada</button>}
      {x.events.includes('received')&&x.status==='released'&&<button type="button" className="primary" disabled={pending} onClick={()=>void command(x.needId,'start_execution',{assignmentId:x.assignmentId})}>Iniciar execução</button>}
     {x.status==='executing'&&<ServiceNeedEmployeeFieldPanel key={x.assignmentId} tenantId={tenantId} needId={x.needId} assignmentId={x.assignmentId} planned={x.planned??[]} onRefresh={refresh}/>}
     {x.status==='review_pending'&&<p role="status">Relatório enviado. Aguardando conferência dos controladores; novos apontamentos estão bloqueados.</p>}
     {x.status==='completed'&&<p role="status">OS concluída após aceite administrativo. Apontamentos encerrados.</p>}
     {x.workReview?.status==='returned'&&x.status==='executing'&&<p role="alert">O relatório anterior foi devolvido: {x.workReview.reason}. Corrija e reenvie.</p>}
    </div>
   </article>)}
  </div>}
  {tenantId&&mode==='needs'&&<>
   {tenant?.role==='owner'&&<>
    <ServiceNeedsControlTower tenantId={tenantId} revision={revision} onSelect={needId=>{setSelected(needId);setDetail(null);setNotice('');}}/>
    <ServiceNeedsReadinessPanel key={tenantId} tenantId={tenantId}/>
   </>}
   {tenant?.role==='owner'&&<div className="enterprise-governance-panel">
    <details>
     <summary><strong>Nova necessidade de serviço</strong> · registrar canal, responsável e referências documentais</summary>
     <form onSubmit={e=>void createNeed(e)} className="enterprise-governance-panel">
      <div className="form-row">
       <label>Canal<select value={channel} onChange={e=>setChannel(e.target.value)}><option value="portal">Portal</option><option value="phone">Telefone</option><option value="whatsapp">WhatsApp</option><option value="email">E-mail</option><option value="visit">Visita</option><option value="contract">Contrato</option><option value="other">Outro</option></select></label>
       <label>Prioridade<select value={priority} onChange={e=>setPriority(e.target.value)}><option value="normal">Normal</option><option value="high">Alta</option><option value="urgent">Urgente</option><option value="low">Baixa</option></select></label>
       <label>Referência de origem<input required value={originRef} onChange={e=>setOriginRef(e.target.value)}/></label>
       <label>Cliente<input required minLength={2} value={clientName} onChange={e=>setClientName(e.target.value)}/></label>
       <label>Contato<input required minLength={2} value={contactName} onChange={e=>setContactName(e.target.value)}/></label>
       <label>Telefone<input value={contactPhone} maxLength={40} onChange={e=>setContactPhone(e.target.value)}/></label>
       <label>E-mail<input value={contactEmail} maxLength={200} onChange={e=>setContactEmail(e.target.value)}/></label>
       <label>Proposta<input value={proposalRef} onChange={e=>setProposalRef(e.target.value)}/></label>
       <label>RC<input value={rcRef} onChange={e=>setRcRef(e.target.value)}/></label>
       <label>Outros documentos<input value={otherRefs} onChange={e=>setOtherRefs(e.target.value)}/></label>
       <label>Data solicitada<input type="date" required value={requestedDate} onChange={e=>setRequestedDate(e.target.value)}/></label>
       <label>Local<input required minLength={2} value={location} onChange={e=>setLocation(e.target.value)}/></label>
       <label>Contrato<input value={contractRef} onChange={e=>setContractRef(e.target.value)}/></label>
       <label>PO<input value={poRef} onChange={e=>setPoRef(e.target.value)}/></label>
      </div>
      <label>Descrição<input required minLength={3} value={description} onChange={e=>setDescription(e.target.value)}/></label>
      <label>Condições comerciais<input value={commercialTerms} onChange={e=>setCommercialTerms(e.target.value)}/></label>
      <button className="primary" disabled={pending}>Registrar necessidade</button>
     </form>
    </details>
   </div>}
   {tenant?.role!=='owner'&&<p role="status">Consulta operacional disponível conforme suas permissões. O registro e a aprovação de necessidades exigem identidade de controlador autorizada.</p>}
   <div className="enterprise-governance-panel">
    <h2>Fila de necessidades · {pageInfo?.total??items.length} encontradas</h2>
    <form className="form-row" onSubmit={e=>{e.preventDefault();invalidateQueue();setPage(1);setAppliedSearch(search.trim());}}>
     <label>Buscar cliente, origem ou serviço<input value={search} onChange={e=>setSearch(e.target.value)} maxLength={120} placeholder="Buscar necessidade existente"/></label>
     <button type="submit" disabled={pending}>Pesquisar</button>
     <button type="button" disabled={pending} onClick={()=>{invalidateQueue();setPage(1);setSearch('');setAppliedSearch('');}}>Limpar busca</button>
    </form>
    {loading&&<p role="status">Consultando necessidades da empresa…</p>}
    {pageInfo&&<p>Mostrando página {pageInfo.page} de {Math.max(1,Math.ceil(pageInfo.total/pageInfo.pageSize))} · {items.length} registros nesta página · {pageInfo.total} registros no filtro.</p>}
    {!loading&&!error&&!items.length&&<p role="status">{appliedSearch?'Nenhuma necessidade corresponde à pesquisa. Limpe o filtro para consultar todas as necessidades.':'Nenhuma necessidade disponível para esta identidade nesta empresa. '+(tenant?.role==='owner'?'Para iniciar o fluxo, abra Nova necessidade de serviço e registre uma solicitação real.':'Caso espere registros, confirme com o controlador sua associação à empresa e o acesso autorizado.')}</p>}
    <div role="list" className="enterprise-governance-layout">
     {items.filter(n=>needView==='all'||needView==='unlinked'&&!n.orderId||needView==='linked'&&Boolean(n.orderId)||needView==='released'&&n.status==='released').map(n=><button type="button" role="listitem" key={n.id} disabled={pending} aria-pressed={selected===n.id} className={selected===n.id?'primary':'secondary'}
      onClick={()=>{setSelected(n.id);setDetail(null);setAssignmentCandidates(null);setEmployeeId('');setNotice('');}}>
      {n.clientName} · {n.priority} · {n.status} · {n.requestedDate}
     </button>)}
    </div>
    {pageInfo&&<div className="form-row">
     <button type="button" disabled={pending||loading||page<=1} onClick={()=>{invalidateQueue();setPage(p=>Math.max(1,p-1));}}>Anterior</button>
     <button type="button" disabled={pending||loading||!pageInfo.hasMore} onClick={()=>{invalidateQueue();setPage(p=>p+1);}}>Próxima página</button>
    </div>}
   </div>
   {selected&&detail?.need.id===selected&&<article className="enterprise-governance-panel">
    <h2>{detail.need.clientName} · {detail.need.status}</h2>
    <p>{detail.need.serviceDescription}</p>
    <p>Canal: {detail.need.channel} · origem: {detail.need.originRef}</p>
    <p>Contato: {detail.need.contactName} · prazo: {detail.need.requestedDate}</p>
    {detail.need.orderId&&<button type="button" className="secondary" onClick={()=>onOpenOrder?.(detail.need.orderId!)}>Abrir OS vinculada</button>}
    <div className="form-row">
     {detail.need.status==='received'&&<button type="button" disabled={pending} onClick={()=>void command(selected,'start_analysis')}>Iniciar análise</button>}
     {detail.need.status==='in_analysis'&&<label>Justificativa da decisão<input value={reason} onChange={e=>setReason(e.target.value)} minLength={3}/></label>}
     {detail.need.status==='in_analysis'&&<button type="button" disabled={pending||reason.trim().length<3} onClick={()=>void command(selected,'approve',{reason})}>Aprovar (owner verificado)</button>}
     {detail.need.status==='in_analysis'&&<button type="button" disabled={pending||reason.trim().length<3} onClick={()=>void command(selected,'reject',{reason})}>Rejeitar (owner verificado)</button>}
     {detail.need.status==='approved'&&<label>Categoria da Ordem de Serviço
      <select value={orderCategory} onChange={e=>setOrderCategory(e.target.value)}>
       <option value="Serviços">Serviços</option><option value="Locação">Locação</option><option value="Transporte">Transporte</option><option value="Obra">Obra</option>
      </select>
     </label>}
     {detail.need.status==='approved'&&<button type="button" disabled={pending} onClick={()=>void command(selected,'convert',{orderId:uuid(),category:orderCategory})}>Converter em OS rascunho</button>}

     {detail.need.status==='converted'&&detail.need.orderId&&<button type="button" disabled={pending}
        onClick={()=>void (async()=>{
         setPending(true);setError('');setNotice('');
         try{
          const id=detail.need.orderId!;
          const current=await api<{order:{id:string;status:string;version:number}}>('/api/orders/'+encodeURIComponent(id));
          if(current.order.status!=='draft')throw Error('A OS deve estar em rascunho para autorização.');
          await api('/api/commands',{id,version:current.order.version,key:uuid(),command:'authorize'});
          setNotice('OS autorizada. Registre o plano e efetue a liberação.');
          refresh();
         }catch(e){setError(e instanceof Error?e.message:'Falha ao autorizar a OS.');}
         finally{setPending(false);}
        })()}>Autorizar OS antes da liberação</button>}
     {detail.need.status==='converted'&&<button type="button" disabled={pending||detail.planned.length===0} onClick={()=>void command(selected,'release')}>Liberar OS preparada</button>}
     {detail.need.status==='released'&&<>
      <label>Operador apto a receber a OS
       <select value={employeeId} onChange={e=>setEmployeeId(e.target.value)} disabled={pending}>
        <option value="">Selecione um operador vinculado</option>
        {assignmentCandidates?.employees.filter(x=>Boolean(x.professionalId)).map(x=>
         <option key={x.actorId} value={x.actorId}>{x.loginHandle}</option>)}
       </select>
      </label>
      {assignmentCandidates&&assignmentCandidates.employees.filter(x=>Boolean(x.professionalId)).length===0&&
       <p role="status">Nenhum operador vinculado está disponível. Em Prontidão para GO funcional, vincule a identidade individual a um profissional ativo antes da atribuição.</p>}
      <button type="button" disabled={pending||!employeeId||!assignmentCandidates?.employees.some(x=>x.actorId===employeeId&&Boolean(x.professionalId))}
       onClick={()=>void command(selected,'assign',{employeeActorId:employeeId})}>Atribuir OS ao operador selecionado</button>
     </>}
    </div>
    {detail.need.status==='converted'&&detail.planHistory&&
      <ServiceNeedsPlanBuilder key={detail.need.id+'-plan-'+(detail.planHistory[0]?.revision??0)} tenantId={tenantId} needId={selected} current={detail.planned} history={detail.planHistory} onRefresh={refresh}/>}
    {detail.workReports&&['executing','review_pending','completed'].includes(detail.need.status)&&
      <ServiceNeedsWorkReviewPanel key={detail.need.id} tenantId={tenantId} needId={selected} status={detail.need.status} reports={detail.workReports} onRefresh={refresh}/>}
    {detail.need.orderId&&<ServiceNeedsFulfillmentGate tenantId={tenantId}
     needId={selected} revision={revision}/>}
    {detail.need.orderId&&<ServiceNeedsMaterialPlanPanel
     tenantId={tenantId} needId={selected} revision={revision} onRefresh={refresh}/>}
    {detail.need.orderId&&<ServiceQualityHolds tenantId={tenantId} needId={selected} revision={revision} onRefresh={refresh}/>}
    {detail.need.orderId&&<ServiceNeedsCommercialOrigins tenantId={tenantId} needId={selected} revision={revision} onRefresh={refresh}/>}
    {detail.need.orderId&&<ServiceNeedsSupplyDemand tenantId={tenantId} needId={selected} revision={revision} onRefresh={refresh}/>}
    {detail.need.orderId&&<ServiceFieldTimePanel tenantId={tenantId} needId={selected} revision={revision}/>}
    {detail.need.orderId&&<ServiceCostToServe tenantId={tenantId} needId={selected} revision={revision}/>}
    {detail.need.orderId&&<ServiceEnterpriseJourney tenantId={tenantId} needId={selected} revision={revision}/>} 
    {detail.need.orderId&&<ServiceNeedsLogisticsPanel
     tenantId={tenantId} needId={selected} revision={revision} onRefresh={refresh}/>}
    {detail.need.status==='completed'&&detail.commercial&&<ServiceNeedsMeasurementPanel
     key={selected} tenantId={tenantId} needId={selected} onRefresh={refresh}/>}
    {detail.need.status==='completed'&&<ServiceNeedsFinanceIntegrityPanel
     tenantId={tenantId} needId={selected} revision={revision}/>}
    {detail.need.status==='executing'&&<div className="enterprise-governance-panel">
     <h3>Adicional operacional · imutável</h3>
     <label>Descrição<input value={additional} onChange={e=>setAdditional(e.target.value)}/></label>
     <label>Motivo<input value={reason} onChange={e=>setReason(e.target.value)}/></label>
     <label>Referência de evidência<input value={evidence} onChange={e=>setEvidence(e.target.value)}/></label>
     <button type="button" disabled={pending||additional.trim().length<3||reason.trim().length<3||evidence.trim().length<3}
      onClick={()=>void command(selected,'add_additional',{id:uuid(),description:additional,reason,evidenceRef:evidence})}>Registrar adicional (owner)</button>
    </div>}
    {detail.commercial&&<ServiceNeedsCommercialPanel key={detail.need.id} tenantId={tenantId} needId={selected} status={detail.need.status} commercial={detail.commercial} requests={detail.additionalRequests??[]} onRefresh={refresh}/>}
    {detail.fieldEvents&&<details><summary>Eventos operacionais registrados · {detail.fieldEvents.length}</summary>
     {detail.fieldEvents.map(ev=><p key={ev.id}><strong>{ev.eventType}</strong> · {ev.description} · {ev.actorId} · {ev.createdAt}{ev.quantityMilli!=null?' · '+(Number(ev.quantityMilli)/1000)+' '+(ev.unit??''):''}{ev.evidenceRef?' · '+ev.evidenceRef:''}</p>)}
    </details>}
    {detail.executionVariance&&detail.executionVariance.length>0&&<details open>
     <summary>Planejado × realizado · diferenças por recurso</summary>
     <p>Apuração no servidor, sem substituição retroativa das quantidades originais. Cada combinação de recurso, tipo e unidade é conciliada separadamente.</p>
     <table><thead><tr><th>Recurso / natureza</th><th>Planejado</th><th>Executado</th><th>Diferença</th></tr></thead><tbody>
      {detail.executionVariance.map(v=><tr key={JSON.stringify([v.kind,v.resourceRef,v.unit])}>
       <td>{v.resourceRef} · {v.kind}</td>
       <td>{(Number(v.plannedMilli)/1000).toLocaleString('pt-BR',{maximumFractionDigits:3})} {v.unit}</td>
       <td>{(Number(v.actualMilli)/1000).toLocaleString('pt-BR',{maximumFractionDigits:3})} {v.unit}</td>
       <td>{Number(v.varianceMilli)>0?'+':''}{(Number(v.varianceMilli)/1000).toLocaleString('pt-BR',{maximumFractionDigits:3})} {v.unit}</td>
      </tr>)}
     </tbody></table>
    </details>}
    <details><summary>Trilha de auditoria · {detail.events.length} eventos</summary>
     <ol>{detail.events.map((ev,i)=><li key={i}><strong>{ev.event}</strong> · {ev.actorId} · {ev.createdAt}{ev.reason?' · '+ev.reason:''}</li>)}</ol>
    </details>
    <p>Planejado: {detail.planned.length} linhas · Realizado: {detail.actual.length} linhas · Atribuições: {detail.assignments.length}</p>
   </article>}
  </>}
 </section>;
}
