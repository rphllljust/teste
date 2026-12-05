'use client';
import {useCallback,useEffect,useState,type FormEvent} from 'react';
import {enterpriseApi,useEnterpriseCommand} from './useEnterpriseCommand';

type Activity={id:string;opportunityId:string;kind:'call'|'meeting'|'visit'|'email'|'task';
 subject:string;detail:string;dueAt:string|null;status:'open'|'done'|'cancelled';
 rowVersion:number;createdAt:string};
type Priority={engagementId:string;priority:'low'|'normal'|'high'|'urgent';followupAt:string|null;
 planVersion:number;overdue:boolean};
type Forecast={opportunityId:string;probabilityBps:number|null;expectedCloseOn:string|null;rowVersion:number|null;weightedAmountCents:string|null};
type Page<T>={items:T[];pageInfo:{total:number;hasMore:boolean};forecasts?:Forecast[]};
type Receipt={ok?:boolean;resource?:{id:string};replayed?:boolean};

const labels:Record<string,string>={call:'Ligação',meeting:'Reunião',visit:'Visita',email:'E-mail',task:'Tarefa',
 low:'Baixa',normal:'Normal',high:'Alta',urgent:'Urgente',open:'Pendente',done:'Concluída',cancelled:'Cancelada'};
const datetime=(value:string|null)=>value?new Date(value).toLocaleString('pt-BR',{timeZone:'America/Porto_Velho'}):'Não programado';
export default function CommercialActivityWorkbench({opportunityId,stage}:{opportunityId:string;stage:string}){
 const {run}=useEnterpriseCommand();
 const [page,setPage]=useState(1),[revision,setRevision]=useState(0);
 const [data,setData]=useState<Page<Activity>|null>(null),[plans,setPlans]=useState<Priority[]>([]);
 const [forecast,setForecast]=useState<Forecast|null>(null);
 const [selected,setSelected]=useState<string|null>(null),[creating,setCreating]=useState(false);
 const [loading,setLoading]=useState(true),[busy,setBusy]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState('');
 const [newActivityId,setNewActivityId]=useState(()=>crypto.randomUUID());
 const [priority,setPriority]=useState<'low'|'normal'|'high'|'urgent'>('normal');
 const [followup,setFollowup]=useState(''),[planNote,setPlanNote]=useState('');
 const [probability,setProbability]=useState(''),[closeOn,setCloseOn]=useState('');
 const reload=useCallback(async(signal?:AbortSignal)=>{
  const activity=await enterpriseApi<Page<Activity>>(
   '/api/crm/engagements?'+new URLSearchParams({page:String(page),opportunityId}),{signal});
  if(signal?.aborted)return;
  // Do not read the first 25 plans globally: fetch only engagements visible in this page.
  const plan=activity.items.length?await enterpriseApi<Page<Priority>>(
   '/api/crm/activity-plans?'+new URLSearchParams({page:'1',state:'all',
    engagementIds:activity.items.map(a=>a.id).join(',')}),{signal}):null;
  if(signal?.aborted)return;
  setData(activity);
  setPlans(plan?.items??[]);
  const latest=activity.forecasts?.find(f=>f.opportunityId===opportunityId)??null;
  setForecast(latest);
  setProbability(latest?.probabilityBps==null?'':String(latest.probabilityBps/100));
  setCloseOn(latest?.expectedCloseOn??'');
 },[opportunityId,page]);
 useEffect(()=>{const c=new AbortController();queueMicrotask(()=>{if(c.signal.aborted)return;setLoading(true);setError('');
  void reload(c.signal).catch(e=>{if(!c.signal.aborted)setError(e instanceof Error?e.message:'Atividades indisponíveis.');})
   .finally(()=>{if(!c.signal.aborted)setLoading(false);});});
  return()=>c.abort();
 },[reload,revision]);
 const refresh=()=>setRevision(n=>n+1);
 const execute=async(body:Record<string,unknown>,url='/api/crm/engagements')=>{
  if(busy)return false;
  setBusy(true);setError('');setNotice('');
  try{
   const result=await run<Receipt>(url,body);
   if(!result.ok)throw Error('Comando não confirmado pelo servidor.');
   setNotice('Comando comercial persistido com chave de idempotência.');
   refresh();return true;
  }catch(e){setError(e instanceof Error?e.message:'Comando recusado.');return false;}
  finally{setBusy(false);}
 };
 async function create(e:FormEvent<HTMLFormElement>){
  e.preventDefault();const f=new FormData(e.currentTarget);
  const dueAt=String(f.get('dueAt')||'');
  const done=await execute({action:'createEngagement',engagement:{id:newActivityId,opportunityId,
   kind:String(f.get('kind')),subject:String(f.get('subject')),detail:String(f.get('detail')||''),
   dueAt:dueAt?new Date(dueAt).toISOString():null}});
  if(done){setCreating(false);setNewActivityId(crypto.randomUUID());setPage(1);}
 }
 const selectedActivity=data?.items.find(a=>a.id===selected)??null;
 const selectedPlan=plans.find(p=>p.engagementId===selected);
 async function savePlan(e:FormEvent<HTMLFormElement>){
  e.preventDefault();if(!selectedActivity)return;
  const done=await execute({engagementId:selectedActivity.id,
   expectedVersion:selectedPlan?.planVersion??0,priority,followupAt:followup?new Date(followup).toISOString():null,
   note:planNote},'/api/crm/activity-plans');
  if(done)setSelected(null);
 }
 async function saveForecast(e:FormEvent<HTMLFormElement>){
  e.preventDefault();const bps=Math.round(Number(probability.replace(',','.'))*100);
  if(!Number.isInteger(bps)||bps<0||bps>10000){setError('A probabilidade deve estar entre 0 e 100%.');return;}
  await execute({action:'setForecast',opportunityId,expectedVersion:forecast?.rowVersion??0,
   probabilityBps:bps,expectedCloseOn:closeOn});
 }
 const readonly=['won','lost'].includes(stage);
 return <section className="linked-info" aria-label="Atividades e forecast da oportunidade">
  <div className="list-title"><div><h3>Atividades e acompanhamento comercial</h3>
   <p>Interações vinculadas à oportunidade e registradas no PostgreSQL.</p></div>
   <div className="worklist-tools"><button type="button" className="secondary" disabled={busy||loading} onClick={refresh}>Atualizar</button>
    {!readonly&&<button type="button" className="primary" disabled={busy} onClick={()=>setCreating(x=>!x)}>Nova atividade</button>}</div></div>
  {loading&&<p role="status">Consultando atividades comerciais…</p>}
  {error&&<p className="form-error" role="alert">{error}</p>}
  {notice&&<p role="status">{notice}</p>}
  {!loading&&data&&<><p>Atividades: {data.pageInfo.total} · página {page}</p>
   {data.items.length===0?<p>Nenhuma atividade registrada nesta oportunidade.</p>:
    <div className="cisne-crm-activity-list">{data.items.map(a=>{
     const p=plans.find(x=>x.engagementId===a.id);
     return <article key={a.id} className="event-row">
      <strong>{labels[a.kind]??a.kind} · {a.subject}</strong>
      <small>{labels[a.status]} · vence {datetime(a.dueAt)}
       {p?' · prioridade '+labels[p.priority]:''}{p?.overdue?' · ATRASADA':''}</small>
      <p>{a.detail||'Sem observações registradas.'}</p>
      {a.status==='open'&&<div className="worklist-tools">
       <button type="button" className="secondary" disabled={busy||readonly} onClick={()=>{
        setSelected(a.id);setPriority(p?.priority??'normal');setFollowup(p?.followupAt?new Date(p.followupAt).toISOString().slice(0,16):'');
        setPlanNote(p?.priority?'Reprogramação documentada da atividade comercial':'Programação de acompanhamento comercial');
       }}>Programar follow-up</button>
       <button type="button" disabled={busy||readonly} onClick={()=>void execute({action:'completeEngagement',engagementId:a.id,expectedVersion:a.rowVersion})}>Concluir</button>
       <button type="button" className="secondary" disabled={busy||readonly} onClick={()=>void execute({action:'cancelEngagement',engagementId:a.id,expectedVersion:a.rowVersion})}>Cancelar</button>
      </div>}
     </article>;
    })}</div>}
   <div className="pagination"><button type="button" className="secondary" disabled={loading||page<=1} onClick={()=>setPage(p=>p-1)}>Anterior</button>
    <button type="button" className="secondary" disabled={loading||!data.pageInfo.hasMore} onClick={()=>setPage(p=>p+1)}>Próxima</button></div>
  </>}
  {selectedActivity&&<form onSubmit={e=>void savePlan(e)} className="linked-info">
   <h4>Planejamento · {selectedActivity.subject}</h4>
   <label>Prioridade<select value={priority} onChange={e=>setPriority(e.target.value as typeof priority)}>
    {(['low','normal','high','urgent'] as const).map(x=><option value={x} key={x}>{labels[x]}</option>)}</select></label>
   <label>Próximo contato<input type="datetime-local" value={followup} onChange={e=>setFollowup(e.target.value)}/></label>
   <label>Justificativa<textarea required minLength={5} maxLength={1000} value={planNote} onChange={e=>setPlanNote(e.target.value)}/></label>
   <footer><button type="button" className="secondary" onClick={()=>setSelected(null)}>Cancelar</button>
    <button type="submit" className="primary" disabled={busy}>Confirmar programação</button></footer>
  </form>}
  {creating&&!readonly&&<form onSubmit={e=>void create(e)} className="linked-info">
   <h4>Nova interação comercial</h4>
   <label>Tipo<select name="kind" required>{(['call','meeting','visit','email','task'] as const).map(x=><option value={x} key={x}>{labels[x]}</option>)}</select></label>
   <label>Assunto<input name="subject" required minLength={3} maxLength={200}/></label>
   <label>Detalhes<textarea name="detail" maxLength={3000}/></label>
   <label>Vencimento<input name="dueAt" type="datetime-local"/></label>
   <p>Responsável: operador autenticado. Atribuição a terceiros exige autorização específica.</p>
   <footer><button type="button" className="secondary" onClick={()=>setCreating(false)}>Cancelar</button>
    <button className="primary" disabled={busy}>Registrar atividade</button></footer>
  </form>}
  <details><summary>Previsão de fechamento da oportunidade</summary>
   <p>Probabilidade atual: {forecast?.probabilityBps!=null?(forecast.probabilityBps/100).toLocaleString('pt-BR')+'%':'Não informada'}.
    Fechamento previsto: {forecast?.expectedCloseOn??'Não definido'}. Valor ponderado: {forecast?.weightedAmountCents??'Não calculado'} centavos.</p>
   {!readonly&&<form onSubmit={e=>void saveForecast(e)}>
    <label>Probabilidade (%)<input inputMode="decimal" value={probability} onChange={e=>setProbability(e.target.value)} placeholder="50,00" required/></label>
    <label>Data estimada<input type="date" value={closeOn} onChange={e=>setCloseOn(e.target.value)} required/></label>
    <button className="primary" disabled={busy}>Registrar forecast</button>
   </form>}
  </details>
 </section>;
}
