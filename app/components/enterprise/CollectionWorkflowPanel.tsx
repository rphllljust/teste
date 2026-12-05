'use client';
import {useCallback,useEffect,useState,type FormEvent} from 'react';
import {enterpriseApi,useEnterpriseCommand} from './useEnterpriseCommand';
type Followup={id:string;kind:'call'|'email'|'meeting'|'review';subject:string;dueOn:string;status:'open'|'done'|'cancelled';rowVersion:number};
type Escalation={id:string;caseId:string;severity:'normal'|'high'|'critical';status:'open'|'resolved';dueOn:string;reason:string;resolution:string|null;rowVersion:number};
type Page<T>={items:T[];pageInfo:{total:number;hasMore:boolean}};
export default function CollectionWorkflowPanel({caseId,caseStatus,onRefresh}:{caseId:string;caseStatus:string;onRefresh?:()=>void}){
 const {run}=useEnterpriseCommand();
 const [tasks,setTasks]=useState<Followup[]>([]),[escalations,setEscalations]=useState<Escalation[]>([]);
 const [page,setPage]=useState(1),[escalationPage,setEscalationPage]=useState(1);
 const [revision,setRevision]=useState(0),[hasMore,setHasMore]=useState(false),[escalationMore,setEscalationMore]=useState(false);
 const [loading,setLoading]=useState(true),[busy,setBusy]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState('');
 const [action,setAction]=useState<'task'|'escalation'|null>(null);
 const [newTaskId,setNewTaskId]=useState(()=>crypto.randomUUID()),[escalationId,setEscalationId]=useState(()=>crypto.randomUUID());
 const [completion,setCompletion]=useState<{id:string;rowVersion:number}|null>(null),[completionNote,setCompletionNote]=useState('');
 const [resolving,setResolving]=useState<Escalation|null>(null),[resolution,setResolution]=useState('');
 const load=useCallback(async(signal?:AbortSignal)=>{
  const [followup,escalations]=await Promise.all([
   enterpriseApi<Page<Followup>>('/api/finance/collections/'+caseId+'/followups?page='+page,{signal}),
   enterpriseApi<Page<Escalation>>('/api/finance/collections/escalations?'+new URLSearchParams({caseId,page:String(escalationPage)}),{signal})
  ]);
  if(!signal?.aborted){setTasks(followup.items);setHasMore(followup.pageInfo.hasMore);
   setEscalations(escalations.items);setEscalationMore(escalations.pageInfo.hasMore);}
 },[caseId,page,escalationPage]);
 useEffect(()=>{const c=new AbortController();queueMicrotask(()=>{if(c.signal.aborted)return;setLoading(true);setError('');
  setTasks([]);setEscalations([]);setHasMore(false);setEscalationMore(false);
  void load(c.signal).catch(e=>{if(!c.signal.aborted)setError(e instanceof Error?e.message:'Atividades de cobrança indisponíveis.');})
   .finally(()=>{if(!c.signal.aborted)setLoading(false);});});return()=>c.abort();
 },[load,revision]);
 const mutate=async(url:string,body:Record<string,unknown>)=>{
  if(busy)return false;setBusy(true);setError('');setNotice('');
  try{
   const result=await run<{ok?:boolean}>(url,body);
   if(!result.ok)throw Error('Evento não confirmado no servidor.');
   setNotice('Providência registrada com histórico imutável; saldo financeiro inalterado.');
   setRevision(v=>v+1);onRefresh?.();return true;
  }catch(e){setError(e instanceof Error?e.message:'Transição recusada.');return false;}
  finally{setBusy(false);}
 };
 async function create(e:FormEvent<HTMLFormElement>){
  e.preventDefault();if(!action)return;const f=new FormData(e.currentTarget),s=(name:string)=>String(f.get(name)||'');
  const done=action==='task'?
   await mutate('/api/finance/collections/'+caseId+'/followups',{
    action:'create',id:newTaskId,kind:s('kind'),subject:s('subject'),dueOn:s('dueOn')}):
   await mutate('/api/finance/collections/escalations',{
    action:'open',id:escalationId,caseId,severity:s('severity'),dueOn:s('dueOn'),reason:s('reason')});
  if(done){if(action==='task')setNewTaskId(crypto.randomUUID());else setEscalationId(crypto.randomUUID());setAction(null);}
 }
 async function complete(e:FormEvent<HTMLFormElement>){
  e.preventDefault();if(!completion)return;
  const done=await mutate('/api/finance/collections/'+caseId+'/followups',{
   action:'complete',id:completion.id,expectedVersion:completion.rowVersion,note:completionNote});
  if(done){setCompletion(null);setCompletionNote('');}
 }
 const allowed=['open','promised'].includes(caseStatus);
 return <section className="linked-info" aria-label="Atividades de cobrança e escalonamento">
  <div className="list-title"><div><h3>Atividades e escalonamento</h3>
   <p>Agendamentos, contatos internos e decisões auditáveis. Nenhum recebimento é presumido.</p></div>
   <button className="secondary" type="button" disabled={busy} onClick={()=>setRevision(n=>n+1)}>Atualizar</button></div>
  {error&&<p role="alert" className="form-error">{error}</p>}{notice&&<p role="status">{notice}</p>}
  {allowed&&<div className="worklist-tools">
   <button className="primary" type="button" disabled={busy||loading||!!error} onClick={()=>setAction('task')}>Programar follow-up</button>
   <button className="secondary" type="button" disabled={busy||loading||!!error} onClick={()=>setAction('escalation')}>Escalonar cobrança</button>
  </div>}
  {loading?<p role="status">Consultando follow-ups…</p>:tasks.length===0?<p>Não há atividades de cobrança nesta página.</p>:
   tasks.map(t=><article className="event-row" key={t.id}>
    <strong>{t.kind} · {t.subject}</strong><small>{t.status} · vencimento {t.dueOn}</small>
    {t.status==='open'&&allowed&&<button type="button" className="secondary" disabled={busy}
     onClick={()=>setCompletion({id:t.id,rowVersion:t.rowVersion})}>Registrar conclusão</button>}
   </article>)}
  <div className="pagination"><button className="secondary" type="button" disabled={page===1||loading} onClick={()=>setPage(p=>p-1)}>Anterior</button>
   <span>Página {page}</span><button type="button" className="secondary" disabled={!hasMore||loading} onClick={()=>setPage(p=>p+1)}>Próxima</button></div>
  {!loading&&<details><summary>Escalonamentos documentados · página {escalationPage}</summary>
   {escalations.map(e=><article key={e.id} className="event-row"><strong>{e.severity} · {e.status}</strong>
    <p>{e.reason} · prazo {e.dueOn}</p>
    {e.resolution&&<p>{e.resolution}</p>}
    {e.status==='open'&&allowed&&<button type="button" className="secondary" disabled={busy} onClick={()=>{
     setResolving(e);setResolution('');
    }}>Resolver escalonamento</button>}
   </article>)}
   {escalations.length===0&&<p>Nenhum escalonamento registrado nesta página.</p>}
   <div className="pagination">
    <button type="button" className="secondary" disabled={busy||loading||escalationPage<=1}
     onClick={()=>setEscalationPage(p=>p-1)}>Escalonamentos anteriores</button>
    <button type="button" className="secondary" disabled={busy||loading||!escalationMore}
     onClick={()=>setEscalationPage(p=>p+1)}>Próximos escalonamentos</button>
   </div>
  </details>}
  {resolving&&allowed&&!loading&&!error&&<form className="linked-info" onSubmit={e=>{e.preventDefault();
    void mutate('/api/finance/collections/escalations',{action:'resolve',
      id:resolving.id,expectedVersion:resolving.rowVersion,resolution}).then(done=>{
      if(done){setResolving(null);setResolution('');}
    });}}>
    <h4>Resolução do escalonamento</h4>
    <p>{resolving.reason}</p>
    <label>Conclusão documentada<textarea required minLength={8} maxLength={1200}
     value={resolution} onChange={e=>setResolution(e.target.value)}/></label>
    <footer><button type="button" className="secondary" onClick={()=>setResolving(null)}>Voltar</button>
     <button className="primary" disabled={busy}>Registrar resolução</button></footer>
   </form>}
   {completion&&allowed&&!loading&&!error&&<form onSubmit={e=>void complete(e)} className="linked-info">
   <h4>Encerrar atividade de cobrança</h4>
   <label>Resultado documentado<textarea required minLength={5} maxLength={1000}
    value={completionNote} onChange={e=>setCompletionNote(e.target.value)}/></label>
   <footer><button type="button" className="secondary" onClick={()=>setCompletion(null)}>Cancelar</button>
    <button className="primary" disabled={busy}>Confirmar conclusão</button></footer>
  </form>}
  {action&&allowed&&!loading&&!error&&<form onSubmit={e=>void create(e)} className="linked-info">
   <h4>{action==='task'?'Novo acompanhamento':'Escalonamento do título'}</h4>
   {action==='task'?<><label>Tipo<select name="kind"><option value="call">Ligação</option>
    <option value="email">E-mail</option><option value="meeting">Reunião</option>
    <option value="review">Revisão interna</option></select></label>
    <label>Assunto<input name="subject" required minLength={5} maxLength={200}/></label></>:
    <><label>Severidade<select name="severity"><option value="normal">Normal</option>
     <option value="high">Alta</option><option value="critical">Crítica</option></select></label>
     <label>Justificativa<textarea name="reason" required minLength={8} maxLength={1200}/></label></>}
   <label>Vencimento<input type="date" name="dueOn" required/></label>
   <footer><button type="button" className="secondary" onClick={()=>setAction(null)}>Cancelar</button>
    <button className="primary" disabled={busy}>Registrar no servidor</button></footer>
  </form>}
 </section>;
}
