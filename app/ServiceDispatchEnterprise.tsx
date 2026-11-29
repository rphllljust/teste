'use client';
import {useCallback,useEffect,useState,type FormEvent} from 'react';

type Need={id:string;clientName:string;originRef:string;serviceDescription:string;status:string;priority:string;
 requestedDate:string;rowVersion:number;orderId:string|null;responseHours:number|null;
 responseDeadline:string|null;responseOverdue:boolean;requestedOverdue:boolean;resolutionOverdue:boolean;
 assignedCount:number;awaitingReceipt:number;awaitingReview:number;measurementLinks:number;
 latestTriage:{decision:string;reason:string;recordedAt:string}|null};
type Policy={priority:string;revision:number;responseHours:number;resolutionHours:number;reason:string};
type Worklist={items:Need[];pageInfo:{page:number;pageSize:number;total:number;hasMore:boolean};
 policies:Policy[];canManagePolicy:boolean;canTriage:boolean;note:string};
type Assignment={assignmentId:string;employeeActorId:string;clientName:string;status:string;professionalId:string;
 personalAccountEnabled:boolean;individualIdentityProvisioned:boolean;stagingPersonalModeEnabled:boolean;
 workStatus:string;viewedAt:string|null;receivedAt:string|null;reportsSubmitted:number};
type Roster={items:Assignment[];pageInfo:{total:number;hasMore:boolean};mode:string};
const url=(tenant:string,path:string)=>'/api/enterprise/tenants/'+encodeURIComponent(tenant)+'/service-needs/dispatch'+path;
const states=[['','Todos os estados'],['received','Recebidas'],['in_analysis','Em análise'],['approved','Aprovadas'],
 ['converted','Convertidas'],['released','Liberadas'],['executing','Em execução'],['review_pending','Em conferência'],
 ['completed','Concluídas'],['rejected','Rejeitadas']];
const attention=[['all','Todas'],['requested_overdue','Data solicitada vencida'],['response_overdue','SLA de resposta vencido'],
 ['awaiting_assignment','Sem empregado atribuído'],['awaiting_review','Aguardando aceite'],['awaiting_measurement','Concluída sem medição']];
const priorities=[['','Todas as prioridades'],['urgent','Urgente'],['high','Alta'],['normal','Normal'],['low','Baixa']];
const fmt=(iso:string|null)=>iso?new Date(iso).toLocaleString('pt-BR',{day:'2-digit',month:'2-digit',year:'numeric',hour:'2-digit',minute:'2-digit'}):'Sem política';
const labels:Record<string,string>={received:'Recebida',in_analysis:'Em análise',approved:'Aprovada',
 converted:'Convertida',released:'Liberada',executing:'Em execução',review_pending:'Em conferência',
 completed:'Concluída',rejected:'Rejeitada',low:'Baixa',normal:'Normal',high:'Alta',urgent:'Urgente'};
const style={padding:'8px 10px',border:'1px solid #64748b55',borderRadius:8,maxWidth:'100%'};
async function getJson<T>(input:string,body?:object):Promise<T>{
 const res=await fetch(input,{method:body?'POST':'GET',credentials:'same-origin',cache:'no-store',
  headers:body?{'Content-Type':'application/json'}:undefined,body:body?JSON.stringify(body):undefined});
 const data=await res.json() as T&{error?:string};
 if(!res.ok)throw Error(data.error||'Não foi possível concluir a consulta.');
 return data;
}
export default function ServiceDispatchEnterprise({tenantId,onSelect,revision}:{
 tenantId:string;onSelect:(needId:string)=>void;revision:number;
}){
 const [query,setQuery]=useState(''),[state,setState]=useState(''),[priority,setPriority]=useState('');
 const [risk,setRisk]=useState('all'),[sort,setSort]=useState('priority'),[page,setPage]=useState(1);
 const [data,setData]=useState<Worklist|null>(null),[roster,setRoster]=useState<Roster|null>(null);
 const [loading,setLoading]=useState(false),[saving,setSaving]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState('');
 const [reload,setReload]=useState(0),[showRoster,setShowRoster]=useState(false);
 const [policyPriority,setPolicyPriority]=useState('normal'),[responseHours,setResponseHours]=useState('24'),
 [resolutionHours,setResolutionHours]=useState('72'),[policyReason,setPolicyReason]=useState('');
 const [triageNeed,setTriageNeed]=useState(''),[triageReason,setTriageReason]=useState(''),[decision,setDecision]=useState('acknowledged');
 const refresh=useCallback(()=>setReload(n=>n+1),[]);
 useEffect(()=>{setPage(1);setData(null);setRoster(null);},[tenantId]);
 useEffect(()=>{
  const controller=new AbortController();
  const delay=setTimeout(async()=>{
   setLoading(true);setError('');
   try{
    const params=new URLSearchParams({q:query,attention:risk,sort,page:String(page),pageSize:'25'});
    if(state)params.set('status',state);if(priority)params.set('priority',priority);
    const endpoint=url(tenantId,'?'+params.toString());
    const response=await fetch(endpoint,{signal:controller.signal,cache:'no-store',credentials:'same-origin'});
    const next=await response.json() as Worklist&{error?:string};
    if(!response.ok)throw Error(next.error||'Worklist indisponível.');
    if(!controller.signal.aborted)setData(next);
   }catch(e){if(!controller.signal.aborted)setError(e instanceof Error?e.message:'Consulta indisponível.');}
   finally{if(!controller.signal.aborted)setLoading(false);}
  },180);
  return()=>{clearTimeout(delay);controller.abort();};
 },[tenantId,query,state,priority,risk,sort,page,revision,reload]);
 useEffect(()=>{
  if(!showRoster)return;
  const ctrl=new AbortController();
  void fetch(url(tenantId,'/assignments?pageSize=25'),{signal:ctrl.signal,cache:'no-store',credentials:'same-origin'})
   .then(async res=>{const d=await res.json() as Roster&{error?:string};if(!res.ok)throw Error(d.error||'Distribuição indisponível.');if(!ctrl.signal.aborted)setRoster(d);})
   .catch(e=>{if(!ctrl.signal.aborted)setError(e instanceof Error?e.message:'Distribuição indisponível.');});
  return()=>ctrl.abort();
 },[tenantId,showRoster,revision,reload]);
 async function save(body:object){
  setSaving(true);setError('');setNotice('');
  try{await getJson(url(tenantId,''),{...body,key:crypto.randomUUID()});
   setNotice('Operação confirmada e registrada com trilha auditável.');refresh();
  }catch(e){setError(e instanceof Error?e.message:'Não foi possível salvar.');}
  finally{setSaving(false);}
 }
 async function submitPolicy(e:FormEvent<HTMLFormElement>){
  e.preventDefault();const previous=data?.policies.find(p=>p.priority===policyPriority);
  await save({action:'setSla',priority:policyPriority,expectedRevision:previous?.revision??0,
   responseHours:Number(responseHours),resolutionHours:Number(resolutionHours),reason:policyReason.trim()});
 }
 async function submitTriage(e:FormEvent<HTMLFormElement>){
  e.preventDefault();if(!triageNeed)return;
  await save({action:'triage',needId:triageNeed,decision,reason:triageReason.trim()});
 }
 return <section className="enterprise-governance-panel" aria-label="Worklist empresarial de necessidades">
  <div className="form-row" style={{justifyContent:'space-between',alignItems:'center'}}>
   <div><h2>Worklist de serviço · SLA e responsabilidades</h2>
    <p>Fila paginada no servidor, prioridade auditável e decisões sem reescrever o histórico.</p></div>
   <button type="button" className="secondary" onClick={refresh}>Revalidar filas</button>
  </div>
  <div className="form-row" style={{gap:8,flexWrap:'wrap'}}>
   <label>Busca<input style={style} value={query} onChange={e=>{setPage(1);setQuery(e.target.value);}} placeholder="Cliente, origem ou serviço"/></label>
   <label>Estado<select style={style} value={state} onChange={e=>{setPage(1);setState(e.target.value);}}>
    {states.map(([key,value])=><option key={key} value={key}>{value}</option>)}</select></label>
   <label>Prioridade<select style={style} value={priority} onChange={e=>{setPage(1);setPriority(e.target.value);}}>
    {priorities.map(([key,value])=><option key={key} value={key}>{value}</option>)}</select></label>
   <label>Exceção<select style={style} value={risk} onChange={e=>{setPage(1);setRisk(e.target.value);}}>
    {attention.map(([key,value])=><option key={key} value={key}>{value}</option>)}</select></label>
   <label>Ordenação<select style={style} value={sort} onChange={e=>setSort(e.target.value)}>
    <option value="priority">Prioridade e prazo</option><option value="requested">Data solicitada</option>
    <option value="sla">Prazo de resposta configurado</option><option value="created.desc">Mais recentes</option></select></label>
  </div>
  {loading&&<p role="status">Consultando necessidades e permissões…</p>}
  {error&&<p role="alert" className="form-error">{error}</p>}
  {notice&&<p role="status">{notice}</p>}
  {data&&<div>
   <p><strong>{data.pageInfo.total} necessidades no filtro</strong> · página {data.pageInfo.page} · {data.policies.length} políticas de SLA explícitas.</p>
   {!data.policies.length&&<p role="status">Nenhuma política de SLA registrada. Não é correto classificar esses pedidos como atrasados segundo um SLA inexistente. A data solicitada continua disponível.</p>}
   <div className="table-wrap" style={{overflowX:'auto'}}>
    <table><thead><tr><th>Cliente / origem</th><th>Prioridade</th><th>Estado</th><th>Data solicitada / SLA</th><th>Atribuições</th><th>Exceção</th><th>Ação</th></tr></thead><tbody>
     {data.items.map(n=><tr key={n.id}>
      <td><strong>{n.clientName}</strong><small>{n.originRef}</small><small>{n.serviceDescription.slice(0,100)}</small></td>
      <td>{labels[n.priority]||n.priority}</td><td>{labels[n.status]||n.status}</td>
      <td>{n.requestedDate}<small>Resposta: {fmt(n.responseDeadline)}</small>
       {n.responseOverdue?<small role="alert">SLA de resposta vencido</small>:n.requestedOverdue?<small>Data solicitada vencida</small>:null}
       {n.resolutionOverdue&&<small role="alert">SLA de resolução vencido</small>}</td>
      <td>{n.assignedCount} atribuídos<small>{n.awaitingReceipt} sem confirmação</small><small>{n.awaitingReview} relatório(s) pendente(s)</small></td>
      <td>{n.latestTriage?labels[n.latestTriage.decision]||n.latestTriage.decision:'Sem decisão registrada'}
       {n.latestTriage&&<small>{n.latestTriage.reason.slice(0,80)}</small>}</td>
      <td><button type="button" className="secondary" onClick={()=>onSelect(n.id)}>Abrir dossiê</button>
       {data.canTriage&&<button type="button" className="text-button" onClick={()=>{setTriageNeed(n.id);setTriageReason('');}}>Tratar</button>}</td>
     </tr>)}</tbody></table>
    {!data.items.length&&<p>Nenhuma necessidade atende aos filtros e às permissões desta empresa. Não foram criados registros fictícios.</p>}
   </div>
   <div className="form-row" style={{justifyContent:'space-between'}}>
    <span>Exibindo {data.items.length} de {data.pageInfo.total} resultados</span>
    <div><button type="button" disabled={page===1} onClick={()=>setPage(n=>n-1)}>Anterior</button>
     <button type="button" disabled={!data.pageInfo.hasMore} onClick={()=>setPage(n=>n+1)}>Próxima</button></div>
   </div>
   {data.canTriage&&triageNeed&&<form onSubmit={e=>void submitTriage(e)} className="enterprise-governance-panel">
    <h3>Registrar decisão de triagem</h3>
    <p>Necessidade {triageNeed.slice(0,8)} · justificativa anexada ao histórico imutável.</p>
    <label>Decisão<select value={decision} onChange={e=>setDecision(e.target.value)}>
     <option value="acknowledged">Reconhecer</option><option value="escalated">Escalonar</option></select></label>
    <label>Justificativa<input value={triageReason} onChange={e=>setTriageReason(e.target.value)} required minLength={10} maxLength={1000}/></label>
    <button type="submit" disabled={saving||triageReason.trim().length<10}>Registrar decisão</button>
    <button type="button" className="secondary" onClick={()=>setTriageNeed('')}>Cancelar</button>
   </form>}
   {data.canManagePolicy&&<details><summary><strong>Política corporativa de SLA · versão auditável</strong></summary>
    <form onSubmit={e=>void submitPolicy(e)} className="enterprise-governance-panel">
     <p>O cadastro da política é explícito. Alterações criam novas versões; prazos antigos não são apagados.</p>
     <div className="form-row"><label>Prioridade<select value={policyPriority} onChange={e=>setPolicyPriority(e.target.value)}>
      {priorities.filter(([key])=>key).map(([key,value])=><option key={key} value={key}>{value}</option>)}</select></label>
      <label>Resposta (horas)<input type="number" min={1} max={720} value={responseHours} onChange={e=>setResponseHours(e.target.value)}/></label>
      <label>Resolução (horas)<input type="number" min={1} max={2160} value={resolutionHours} onChange={e=>setResolutionHours(e.target.value)}/></label></div>
     <p>Versão atual: {data.policies.find(p=>p.priority===policyPriority)?.revision??0}.</p>
     <label>Motivo da política<input required minLength={8} maxLength={1000} value={policyReason} onChange={e=>setPolicyReason(e.target.value)}/></label>
     <button type="submit" disabled={saving||policyReason.trim().length<8||Number(responseHours)>Number(resolutionHours)}>Criar nova versão</button>
    </form>
   </details>}
   <details open={showRoster} onToggle={e=>setShowRoster(e.currentTarget.open)}>
    <summary><strong>Distribuição e identidade dos empregados</strong></summary>
    {!roster?<p>Consultar a situação das atribuições e das identidades individuais.</p>:
     <div><p>{roster.pageInfo.total} atribuições no escopo · autenticação staging: {roster.mode}.</p>
      {roster.mode==='shared'&&<p role="alert">Sessão compartilhada: não há prova de quem recebeu ou executou pessoalmente. Ações de empregado permanecem bloqueadas até ativação do login individual.</p>}
      <div className="table-wrap" style={{overflowX:'auto'}}><table><thead><tr><th>Empregado</th><th>Profissional</th><th>OS / cliente</th><th>Autenticação</th><th>Recebimento</th><th>Estado</th></tr></thead><tbody>
       {roster.items.map(a=><tr key={a.assignmentId}><td>{a.employeeActorId}</td><td>{a.professionalId}</td>
        <td>{a.clientName}</td><td>{a.individualIdentityProvisioned?'Conta individual cadastrada':'Sem conta individual habilitada'}
         {roster.mode==='shared'&&<small>Não comprovada nesta sessão</small>}</td>
        <td>{a.receivedAt?fmt(a.receivedAt):'Não confirmado'}</td><td>{a.workStatus}</td></tr>)}
       </tbody></table></div></div>}
   </details>
   <small>{data.note}</small>
  </div>}
 </section>;
}
