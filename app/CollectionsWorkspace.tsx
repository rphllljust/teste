'use client';
import {useCallback,useEffect,useRef,useState} from 'react';
import {BookOpenText,CalendarClock,CheckCheck,RefreshCw,ShieldCheck} from 'lucide-react';
import {moneyScaled} from '../lib/domain/orders';
import {EnterprisePageHeader} from './components/enterprise/EnterprisePrimitives';
import {readApiJson} from '../lib/api/client-response';
import {createEnterpriseReadScope} from '../lib/api/enterprise-read-scope';
import {verifyCollectionEventReceipt} from '../lib/ui/enterprise-command-receipt';
import CollectionWorkflowPanel from './components/enterprise/CollectionWorkflowPanel';
import ReceivableLifecyclePanel from './components/enterprise/ReceivableLifecyclePanel';
type Candidate={receivableId:string;client:string;orderTitle:string;dueDate:string;outstandingScaled:string};
type Case={id:string;receivableId:string;status:'open'|'promised'|'settled'|'cancelled';
 rowVersion:number;client:string;orderTitle:string;dueDate:string;outstandingScaled:string;promiseDate:string|null;updatedAt:string};
type Detail={case:Case&{sourceNote:string};history:{id:string;action:string;note:string;promiseDate:string|null;createdAt:string;correlationId:string}[];warnings:string[]};
const name:Record<string,string>={open:'Em acompanhamento',promised:'Promessa registrada',settled:'Quitada',cancelled:'Encerrada sem ação'};
export default function CollectionsWorkspace({onOpenOrder}:{onOpenOrder?:(id:string)=>void}={}){
 const [cases,setCases]=useState<Case[]>([]),[candidates,setCandidates]=useState<Candidate[]>([]);
 const [detail,setDetail]=useState<Detail|null>(null);
 const [casePage,setCasePage]=useState(1),[caseStatus,setCaseStatus]=useState('all');
 const [caseQuery,setCaseQuery]=useState(''),[appliedCaseQuery,setAppliedCaseQuery]=useState('');
 const [caseInfo,setCaseInfo]=useState<{page:number;total:number;hasMore:boolean}>({page:1,total:0,hasMore:false});
 const [candidate,setCandidate]=useState(''),[openingNote,setOpeningNote]=useState('');
 const [candidateQuery,setCandidateQuery]=useState(''),[candidatePage,setCandidatePage]=useState(1),
  [candidateInfo,setCandidateInfo]=useState<{page:number;hasMore:boolean}>({page:1,hasMore:false}),
  [selectedCandidate,setSelectedCandidate]=useState<Candidate|null>(null);
 const [action,setAction]=useState<'log_contact'|'record_promise'|'resolve'|'reopen'|'cancel'>('log_contact');
 const [note,setNote]=useState(''),[promise,setPromise]=useState('');
 const [openKey,setOpenKey]=useState(()=>crypto.randomUUID()),[actionKey,setActionKey]=useState(()=>crypto.randomUUID());
 const [busy,setBusy]=useState(false),[loading,setLoading]=useState(true),[error,setError]=useState(''),[message,setMessage]=useState('');
 const listRequest=useRef<AbortController|null>(null);
 const caseRead=useRef(createEnterpriseReadScope());
 useEffect(()=>()=>caseRead.current.cancel(),[]);
 const load=useCallback(async()=>{
  listRequest.current?.abort();const controller=new AbortController();listRequest.current=controller;
  setLoading(true);setError('');setCases([]);setCandidates([]);
  setCaseInfo({page:casePage,total:0,hasMore:false});
  setCandidateInfo({page:candidatePage,hasMore:false});
  try{
   const r=await fetch('/api/finance/collections?'+new URLSearchParams({page:String(casePage),status:caseStatus,q:appliedCaseQuery,candidatePage:String(candidatePage),candidateQ:candidateQuery}),{signal:controller.signal,cache:'no-store'});
   const d=await readApiJson<{items:Case[];candidates:Candidate[];candidatePageInfo:{page:number;hasMore:boolean};pageInfo:{page:number;total:number;hasMore:boolean}}>(r,'Carteira de cobrança indisponível.');
   if(!Array.isArray(d.items)||!Array.isArray(d.candidates)||!d.candidatePageInfo||!d.pageInfo||
    typeof d.pageInfo.hasMore!=='boolean'||typeof d.candidatePageInfo.hasMore!=='boolean')
    throw Error('Página de cobrança inválida ou incompleta.');
   if(controller.signal.aborted)return;
   setCases(d.items);setCandidates(d.candidates);setCaseInfo(d.pageInfo);setCandidateInfo(d.candidatePageInfo);
  }catch(e){if(!controller.signal.aborted)setError(e instanceof Error?e.message:'Carteira de cobrança indisponível.');}
  finally{if(!controller.signal.aborted)setLoading(false);}
 },[casePage,caseStatus,appliedCaseQuery,candidatePage,candidateQuery]);
 useEffect(()=>{const timer=setTimeout(()=>void load(),0);return()=>{clearTimeout(timer);listRequest.current?.abort();};},[load]);
 const inspect=useCallback(async(id:string)=>{
  const controller=caseRead.current.begin();
  setDetail(null);
  const response=await fetch('/api/finance/collections/'+encodeURIComponent(id),{
   cache:'no-store',signal:controller.signal,credentials:'same-origin',
  });
  const d=await readApiJson<Detail>(response,'Caso indisponível.');
  if(!caseRead.current.isCurrent(controller))return;
  if(d.case?.id!==id||!Array.isArray(d.history))throw Error('Caso de cobrança divergente ou incompleto.');
  setDetail(d);setAction(d.case.status==='settled'||d.case.status==='cancelled'?'reopen':'log_contact');
  setActionKey(crypto.randomUUID());setNote('');
 },[]);
 async function create(e:React.FormEvent){
  e.preventDefault();setBusy(true);setError('');setMessage('');
  try{
   const r=await fetch('/api/finance/collections',{method:'POST',
    headers:{'content-type':'application/json'},
    body:JSON.stringify({id:openKey,receivableId:candidate,note:openingNote})});
   const d=await readApiJson<{id?:string}>(r,'Abertura indisponível.');
   if(d.id!==openKey)throw Error('Identificador de acompanhamento divergente da solicitação.');
   setCandidate('');setSelectedCandidate(null);setOpeningNote('');setOpenKey(crypto.randomUUID());
   setMessage('Servidor confirmou o registro do acompanhamento com trilha de auditoria.');
   await load();
   try{await inspect(d.id);}
   catch{setError('O acompanhamento foi registrado, mas o detalhe não pôde ser consultado. Atualize a carteira antes de nova operação.');}
  }catch(e){setError(e instanceof Error?e.message:'Abertura indisponível.');}
  finally{setBusy(false);}
 }
 async function execute(e:React.FormEvent){
  e.preventDefault();if(!detail)return;
  setBusy(true);setError('');setMessage('');
  try{
   const r=await fetch('/api/finance/collections/'+encodeURIComponent(detail.case.id)+'/commands',{
    method:'POST',headers:{'content-type':'application/json'},
    body:JSON.stringify({key:actionKey,expectedVersion:detail.case.rowVersion,action,note,
     ...(action==='record_promise'?{promiseDate:promise}:{})}),
   });
   const receipt=await readApiJson<unknown>(r,'Transição indisponível.');
    verifyCollectionEventReceipt(receipt,detail.case.id);
   setActionKey(crypto.randomUUID());setNote('');setPromise('');
   setMessage('Servidor confirmou o evento de cobrança. Nenhuma mensagem foi enviada nem baixa financeira criada.');
   try{await Promise.all([inspect(detail.case.id),load()]);}
   catch{setError('Evento registrado, mas a consulta de histórico falhou. Atualize antes de executar nova ação.');}
  }catch(e){setError(e instanceof Error?e.message:'Transição indisponível.');}
  finally{setBusy(false);}
 }
 return <div className="cisne-reference-modular-workspace"><EnterprisePageHeader eyebrow="CONTAS A RECEBER · COBRANÇA"
   title="Gestão de cobrança e compromissos"
   description="Acompanhe títulos persistidos, registre contatos e promessas e acompanhe liquidação com trilha imutável."/><section className="enterprise-module worklist cisne-collections cisne-ref-inner-worklist">
  <div className="list-title"><div><h2>Carteira de recuperação</h2>
   <p>Ações documentais e acompanhamento. Não há envio automático de mensagens, negativação ou registro artificial de recebimento.</p></div>
   <button type="button" className="secondary" onClick={()=>void load()} disabled={busy||loading}>
    <RefreshCw size={15}/> Atualizar</button></div>
  <div className="cisne-collections-columns">
   <section className="cisne-collections-panel" aria-label="Abrir acompanhamento">
    <h3><CalendarClock size={16}/> Abrir caso de cobrança</h3>
    <form onSubmit={e=>void create(e)}>
     <label>Buscar título a cobrar<input aria-label="Pesquisar todos os títulos a cobrar" value={candidateQuery} maxLength={120}
      onChange={e=>{setCandidateQuery(e.target.value);setCandidatePage(1);}} placeholder="Cliente, OS ou identificador"/></label>
     <label>Título pendente<select required value={candidate} onChange={e=>{setCandidate(e.target.value);setSelectedCandidate(candidates.find(c=>c.receivableId===e.target.value)??null);}}>
      <option value="">Selecione um título autorizado</option>
      {candidate&&selectedCandidate&&!candidates.some(x=>x.receivableId===candidate)&&<option value={candidate}>{selectedCandidate.client} · {selectedCandidate.orderTitle} · título selecionado</option>}
      {candidates.map(c=><option value={c.receivableId} key={c.receivableId}>
       {c.client} · {c.orderTitle} · {moneyScaled(c.outstandingScaled)} · vence {c.dueDate}</option>)}
     </select></label>
     <nav className="pagination" aria-label="Páginas de títulos para cobrança">
      <button type="button" className="secondary" disabled={loading||candidatePage===1} onClick={()=>setCandidatePage(p=>Math.max(1,p-1))}>Títulos anteriores</button>
      <span role="status">Página {candidateInfo.page} de títulos elegíveis</span>
      <button type="button" className="secondary" disabled={loading||!candidateInfo.hasMore} onClick={()=>setCandidatePage(p=>p+1)}>Próximos títulos</button>
     </nav>
     <label>Motivo e providência inicial<textarea required minLength={5} maxLength={1200}
      value={openingNote} onChange={e=>setOpeningNote(e.target.value)}
      placeholder="Registre a situação do título e a próxima providência documental." rows={3}/></label>
     <button type="submit" className="primary" disabled={busy||loading||Boolean(error)||!candidate}>Criar acompanhamento</button>
    </form>
   </section>
   <section className="cisne-collections-panel" aria-label="Casos financeiros persistidos">
    <h3><BookOpenText size={16}/> Acompanhamentos registrados</h3>
    <form className="form-row" onSubmit={e=>{e.preventDefault();setCasePage(1);setAppliedCaseQuery(caseQuery.trim());}}>
     <label>Buscar cliente, OS ou caso<input value={caseQuery} maxLength={120}
      onChange={e=>setCaseQuery(e.target.value)}/></label>
     <label>Estado<select value={caseStatus} onChange={e=>{setCaseStatus(e.target.value);setCasePage(1);}}>
      <option value="all">Todos</option><option value="open">Abertos</option>
      <option value="promised">Com promessa</option><option value="settled">Quitados</option>
      <option value="cancelled">Encerrados</option></select></label>
     <button type="submit" className="secondary" disabled={loading}>Pesquisar</button>
    </form>
    <div className="cisne-collections-case-list">
     {loading?<p role="status">Consultando casos…</p>:error?<p role="alert">Não foi possível consultar a carteira de cobrança.</p>:cases.length===0?<p>Não existem acompanhamentos registrados nesta empresa.</p>:
      cases.map(c=><button type="button" key={c.id}
       disabled={busy} aria-current={detail?.case.id===c.id?'true':undefined}
       onClick={()=>void inspect(c.id).catch(e=>{if(e?.name!=='AbortError')setError(e instanceof Error?e.message:'Caso indisponível.');})}>
       <span><strong>{c.client}</strong><small>{c.orderTitle} · vencimento {c.dueDate}</small></span>
       <span><strong>{moneyScaled(c.outstandingScaled)}</strong><small>{name[c.status]??c.status}</small></span>
      </button>)}
    </div>
    <footer className="pagination">
     <span>Página {caseInfo.page} · {caseInfo.total} casos</span>
     <button type="button" className="secondary" disabled={loading||casePage<=1} onClick={()=>setCasePage(p=>p-1)}>Anterior</button>
     <button type="button" className="secondary" disabled={loading||!caseInfo.hasMore} onClick={()=>setCasePage(p=>p+1)}>Próxima</button>
    </footer>
   </section>
  </div>
  {detail&&<section className="cisne-collections-detail" aria-label="Inspeção e histórico de cobrança">
   <ReceivableLifecyclePanel key={detail.case.receivableId} caseId={detail.case.id} receivableId={detail.case.receivableId}
  onOpenOrder={onOpenOrder} onRefresh={()=>{void load();void inspect(detail.case.id);}}/>
   <CollectionWorkflowPanel key={detail.case.id} caseId={detail.case.id} caseStatus={detail.case.status}
   onRefresh={()=>{void load();void inspect(detail.case.id);}}/>
    <header><h3>{detail.case.client} · {detail.case.orderTitle}</h3>
    <span><ShieldCheck size={15}/> {name[detail.case.status]}</span></header>
   <p>Saldo financeiro atual: <strong>{moneyScaled(detail.case.outstandingScaled)}</strong>
    {detail.case.promiseDate&&' · Compromisso informado para '+detail.case.promiseDate}</p>
   <div className="cisne-collections-detail-grid">
    <form onSubmit={e=>void execute(e)}>
     <h4>Registrar providência</h4>
     <label>Tipo de evento<select value={action} onChange={e=>{setAction(e.target.value as typeof action);setActionKey(crypto.randomUUID());}}>
      {detail.case.status==='settled'||detail.case.status==='cancelled'?
       <option value="reopen">Reabrir acompanhamento</option>:
       <><option value="log_contact">Contato documentado</option>
       <option value="record_promise">Promessa de pagamento</option>
       <option value="resolve">Encerrar após quitação comprovada</option>
       <option value="cancel">Encerrar sem liquidação</option></>}
     </select></label>
     {action==='record_promise'&&<label>Data prometida<input type="date" required
      value={promise} onChange={e=>setPromise(e.target.value)}/></label>}
     <label>Registro da providência<textarea required rows={3} minLength={5} maxLength={1200}
      value={note} onChange={e=>setNote(e.target.value)}
      placeholder="Informe o contato, a promessa ou a justificativa; não pressupõe envio externo."/></label>
     <button type="submit" className="primary" disabled={busy}>Gravar evento auditável</button>
    </form>
    <div className="cisne-collections-events"><h4>Histórico imutável</h4>
     {detail.history.map(h=><article key={h.id}>
      <strong>{h.action.replaceAll('_',' ')}</strong><small>{h.createdAt} · correlação {h.correlationId}</small>
      <p>{h.note}</p>{h.promiseDate&&<small>Promessa registrada: {h.promiseDate}</small>}
     </article>)}
    </div>
   </div>
  </section>}
  {error&&<p className="form-error" role="alert">{error}</p>}
  {message&&<p className="linked-info" role="status">{message}</p>}
 </section></div>;
}
