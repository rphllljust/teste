'use client';
import {useEffect,useRef,useState} from 'react';
import Link from 'next/link';
import './approvals.css';
type FilterBox='inbox'|'outbox'|'all';
type FilterState='pending'|'approved'|'rejected'|'all';
type Approval={id:string;entityType:string;entityId:string;command:string;state:string;
 requestedBy:string;approverId:string;rowVersion:number;expectedVersion:number;
 createdAt:string;decidedAt:string|null;canDecide:boolean};
type Report={source:string;items:Approval[];pageInfo:{page:number;pageSize:number;total:number;hasMore:boolean}};
const types:Record<string,string>={finance_period_close:'Fechamento financeiro',
 service_order:'Autorização de OS',measurement:'Aprovação de medição'};
const stamp=(raw:string)=>{const d=new Date(raw);return Number.isNaN(d.getTime())?raw:d.toLocaleString('pt-BR');};

export function confirmedApprovalDecision(value:unknown,requestId:string,version:number,command:'approve'|'reject'):boolean {
 const data=value as {id?:unknown;rowVersion?:unknown;state?:unknown};
 return data?.id===requestId&&data.rowVersion===version+1&&data.state===(command==='approve'?'approved':'rejected');
}
export default function ApprovalsPage(){
 const [box,setBox]=useState<FilterBox>('inbox'),[state,setState]=useState<FilterState>('pending');
 const [page,setPage]=useState(1),[revision,setRevision]=useState(0);
 const [report,setReport]=useState<Report|null>(null),[loading,setLoading]=useState(true);
 const [error,setError]=useState(''),[notice,setNotice]=useState('');
 const [selected,setSelected]=useState<string|null>(null),[reason,setReason]=useState(''),[busy,setBusy]=useState(false);
 const decisionKeys=useRef(new Map<string,string>());
 useEffect(()=>{
  const abort=new AbortController();
  const params=new URLSearchParams({box,state,page:String(page),pageSize:'25'});
  void fetch('/api/workflow/approvals?'+params,{
   cache:'no-store',credentials:'same-origin',signal:abort.signal,
  }).then(async response=>{
   if(!response.ok)throw Error(response.status===403?
    'Sessão de homologação necessária. Acesse sua conta individual.':
    'Fila indisponível (HTTP '+response.status+').');
   return response.json() as Promise<Report>;
  }).then(data=>{
   if(abort.signal.aborted)return;
   if(data.source!=='postgres_actor_scoped_workflow'||!Array.isArray(data.items))
    throw Error('Origem dos dados de aprovação não validada.');
   setReport(data);
  }).catch(err=>{if(!abort.signal.aborted)setError(err instanceof Error?err.message:'Consulta indisponível.');})
   .finally(()=>{if(!abort.signal.aborted)setLoading(false);});
  return()=>abort.abort();
 },[box,state,page,revision]);
 async function decide(item:Approval,command:'approve'|'reject'){
  if(busy||!item.canDecide)return;
  const justification=reason.trim();
  if(justification.length<3){setError('Justificativa mínima: três caracteres.');return;}
  if(!window.confirm(command==='approve'?
   'Confirma a aprovação? Esta decisão poderá executar uma transição empresarial ou financeira.':
   'Confirma a rejeição? A decisão será auditada.'))return;
  const signature=JSON.stringify({id:item.id,version:item.rowVersion,command,reason:justification});
  let key=decisionKeys.current.get(signature);
  if(!key){key=crypto.randomUUID();decisionKeys.current.set(signature,key);}
  setBusy(true);setError('');setNotice('');
  try{
   const response=await fetch('/api/workflow/approvals/'+encodeURIComponent(item.id)+'/commands',{
    method:'POST',credentials:'same-origin',cache:'no-store',
    headers:{'Content-Type':'application/json'},
    body:JSON.stringify({key,version:item.rowVersion,command,reason:justification}),
   });
   const data=await response.json() as {id?:string;rowVersion?:number;state?:string;error?:string};
   if(!response.ok)throw Error(data.error??'Falha no registro da decisão.');
   if(!confirmedApprovalDecision(data,item.id,item.rowVersion,command))
    throw Error('A decisão não confirmou o documento, estado e versão esperados. Consulte o histórico antes de reenviar.');
   decisionKeys.current.delete(signature);
   setSelected(null);setReason('');setNotice('Decisão registrada e auditada: '+data.state+'.');
   setLoading(true);setReport(null);setRevision(n=>n+1);
  }catch(err){setError(err instanceof Error?err.message:'A decisão não foi registrada.');}
  finally{setBusy(false);}
 }
 return <main className="cisne-approvals" aria-label="Caixa empresarial de aprovações">
  <header className="cisne-approvals-hero">
   <Link href="/" className="cisne-approvals-back">CISNE ERP · Voltar ao sistema</Link>
   <p className="cisne-approvals-eyebrow">GOVERNANÇA EMPRESARIAL · WORKLIST</p>
   <h1>Aprovações e decisões</h1>
   <p>Documentos autorizados, segregação de funções e decisões auditáveis. Estado persistido no PostgreSQL.</p>
  </header>
  <section className="cisne-approvals-main" aria-label="Fila autorizada">
   <div className="cisne-approvals-controls">
    <label>Caixa
     <select value={box} aria-label="Caixa de solicitações" onChange={e=>{setBox(e.target.value as FilterBox);setPage(1);setSelected(null);setLoading(true);setReport(null);}}>
      <option value="inbox">Para minha decisão</option><option value="outbox">Solicitadas por mim</option><option value="all">Todas as minhas</option>
     </select>
    </label>
    <label>Estado
     <select value={state} aria-label="Estado da aprovação" onChange={e=>{setState(e.target.value as FilterState);setPage(1);setSelected(null);setLoading(true);setReport(null);}}>
      <option value="pending">Pendentes</option><option value="approved">Aprovadas</option><option value="rejected">Rejeitadas</option><option value="all">Todas</option>
     </select>
    </label>
    <button type="button" disabled={loading||busy} onClick={()=>{setLoading(true);setReport(null);setRevision(n=>n+1);}}>Atualizar</button>
   </div>
   {error&&<p role="alert" className="cisne-approvals-error">{error} <Link href="/staging-login">Login</Link></p>}
   {notice&&<p role="status" className="cisne-approvals-notice">{notice}</p>}
   {loading&&<p role="status">Consultando a caixa autorizada…</p>}
   {!loading&&report&&<>
    <p className="cisne-approvals-summary">{report.pageInfo.total} solicitações no filtro · Página {report.pageInfo.page}</p>
    {!report.items.length&&<p role="status">Não há solicitações nesse filtro.</p>}
    <ul className="cisne-approvals-list">{report.items.map(item=><li key={item.id} className="cisne-approvals-item">
     <div className="cisne-approvals-item-head"><strong>{types[item.entityType]??item.entityType}</strong>
      <span className={'cisne-approvals-state cisne-approvals-state-'+item.state}>
       {item.state==='pending'?'Pendente':item.state==='approved'?'Aprovada':'Rejeitada'}</span></div>
     <p>Comando: {item.command} · Documento: <code>{item.entityId}</code></p>
     <p>Solicitada em {stamp(item.createdAt)} · Versão {item.rowVersion}</p>
     {item.canDecide&&<button type="button" disabled={busy} onClick={()=>{setSelected(old=>old===item.id?null:item.id);setReason('');}}>
      {selected===item.id?'Fechar decisão':'Analisar decisão'}
     </button>}
     {selected===item.id&&item.canDecide&&<div className="cisne-approvals-decision">
      <label htmlFor={'approval-reason-'+item.id}>Justificativa documentada</label>
      <textarea id={'approval-reason-'+item.id} maxLength={500} rows={3} value={reason}
       onChange={e=>setReason(e.target.value)} placeholder="Descreva o fundamento técnico e o documento conferido."/>
      <div className="cisne-approvals-actions">
       <button type="button" disabled={busy||reason.trim().length<3} onClick={()=>void decide(item,'approve')}>Aprovar</button>
       <button type="button" disabled={busy||reason.trim().length<3} onClick={()=>void decide(item,'reject')}>Rejeitar</button>
      </div>
     </div>}
    </li>)}</ul>
    <div className="cisne-approvals-pagination">
     <button type="button" disabled={loading||page<=1} onClick={()=>{setLoading(true);setReport(null);setPage(n=>Math.max(1,n-1));}}>Anterior</button>
     <button type="button" disabled={loading||!report.pageInfo.hasMore} onClick={()=>{setLoading(true);setReport(null);setPage(n=>n+1);}}>Próxima página</button>
    </div>
   </>}
  </section>
 </main>;
}
