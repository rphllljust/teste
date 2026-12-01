'use client';
import {useEffect,useState} from 'react';
type Finding={id:string;category:string;code:string;title:string};
type Tenant={id:string;name:string;role:string};
type Member={actorId:string;role:string;status:string};
type Case={id:string;ownerId:string;category:string;ruleCode:string;entityId:string;
 status:'assigned'|'in_progress'|'submitted'|'verified'|'closed';assigneeActorId:string;
 rowVersion:number;dueOn:string;submittedBy:string|null;verifiedBy:string|null;evidenceReference:string|null};
type Page={items:Case[];pageInfo:{page:number;hasMore:boolean};error?:string};
const next:Record<Case['status'],string>={assigned:'start',in_progress:'submit',submitted:'verify',verified:'close',closed:'reopen'};
export default function EnterpriseExceptionGovernance({findings}:{findings:Finding[]}){
 const [tenants,setTenants]=useState<Tenant[]>([]),[tenantId,setTenantId]=useState('');
 const [members,setMembers]=useState<Member[]>([]),[items,setItems]=useState<Case[]>([]);
 const [selected,setSelected]=useState(''),[assignee,setAssignee]=useState(''),[dueOn,setDueOn]=useState('');
 const [evidence,setEvidence]=useState(''),[revision,setRevision]=useState(0);
 const [error,setError]=useState(''),[notice,setNotice]=useState(''),[busy,setBusy]=useState(false);
 const [page,setPage]=useState(1),[hasMore,setHasMore]=useState(false);
 const role=tenants.find(t=>t.id===tenantId)?.role,owner=role==='owner';
 useEffect(()=>{
  const controller=new AbortController();
  void fetch('/api/enterprise/tenants',{credentials:'same-origin',cache:'no-store',signal:controller.signal})
   .then(async r=>{if(!r.ok)throw Error('Membros empresariais indisponíveis.');return r.json() as Promise<{items:Tenant[]}>;})
   .then(d=>{if(!controller.signal.aborted){setTenants(d.items);setTenantId(old=>d.items.some(t=>t.id===old)?old:(d.items[0]?.id??''));}})
   .catch(e=>{if(!controller.signal.aborted)setError(e instanceof Error?e.message:'Empresas indisponíveis.');});
  return()=>controller.abort();
 },[]);
 useEffect(()=>{
  if(!tenantId)return;
  const controller=new AbortController();
  const uri='/api/enterprise/exception-treatments?'+new URLSearchParams({tenantId,page:String(page)});
  void fetch(uri,{credentials:'same-origin',cache:'no-store',signal:controller.signal})
   .then(async r=>{const d=await r.json() as Page;if(!r.ok)throw Error(d.error??'Tratamentos indisponíveis.');return d;})
   .then(d=>{if(!controller.signal.aborted){setItems(d.items);setHasMore(d.pageInfo.hasMore);setError('');}})
   .catch(e=>{if(!controller.signal.aborted)setError(e instanceof Error?e.message:'Tratamentos indisponíveis.');});
  if(owner)void fetch('/api/enterprise/tenants/'+encodeURIComponent(tenantId)+'/members',
     {credentials:'same-origin',cache:'no-store',signal:controller.signal})
   .then(async r=>{if(!r.ok)throw Error('Equipe não disponível.');return r.json() as Promise<{items:Member[]}>;})
   .then(d=>{if(!controller.signal.aborted){const active=d.items.filter(m=>m.status==='active');setMembers(active);
     setAssignee(v=>active.some(m=>m.actorId===v)?v:active[0]?.actorId??'');}})
   .catch(()=>{if(!controller.signal.aborted)setMembers([]);});
  return()=>controller.abort();
 },[tenantId,owner,page,revision]);
 async function submit(action:string,existing?:Case){
  if(!tenantId||busy)return;
  const finding=findings.find(f=>[f.category,f.code,f.id].join(':')===selected);
  if(action==='assign'&&(!finding||!assignee||!dueOn))return;
  const payload=existing?{action,key:crypto.randomUUID(),tenantId,id:existing.id,expectedVersion:existing.rowVersion,
     ...(action==='submit'?{evidenceReference:evidence}:{})}
    :{action:'assign',key:crypto.randomUUID(),tenantId,id:crypto.randomUUID(),
      category:finding?.category,ruleCode:finding?.code,entityId:finding?.id,
      assigneeActorId:assignee,dueOn};
  setBusy(true);setError('');setNotice('');
  try{
   const r=await fetch('/api/enterprise/exception-treatments',{method:'POST',credentials:'same-origin',
    headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)});
   const data=await r.json() as {error?:string};
   if(!r.ok)throw Error(data.error??'Não foi possível registrar o comando.');
   setNotice('Tratamento registrado com evento persistente. Atualize a fila após regularizar o documento.');
   setRevision(v=>v+1);setEvidence('');
  }catch(e){setError(e instanceof Error?e.message:'Comando indisponível.');}
  finally{setBusy(false);}
 }
 return <section className="linked-info" aria-label="Tratamento rastreável de exceções">
  <h3>Tratamento e revalidação das pendências</h3>
  <p>Cada ação gera evento persistente. A verificação somente é autorizada quando a divergência desaparece dos dados reais; a própria pessoa que apresentou a evidência não pode aprová-la.</p>
  <div className="filters"><label>Empresa
   <select value={tenantId} onChange={e=>{setTenantId(e.target.value);setPage(1);}}>
    {tenants.map(t=><option key={t.id} value={t.id}>{t.name}</option>)}
   </select></label>
   <button type="button" className="secondary" disabled={busy||!tenantId} onClick={()=>setRevision(v=>v+1)}>Atualizar tratamentos</button>
  </div>
  {error&&<p role="alert">{error}</p>}{notice&&<p role="status">{notice}</p>}
  {owner&&findings.length>0&&<>
   <div className="filters"><label>Ocorrência
    <select value={selected} onChange={e=>setSelected(e.target.value)}>
     <option value="">Selecione a pendência</option>
     {findings.map(f=><option key={[f.category,f.code,f.id].join(':')} value={[f.category,f.code,f.id].join(':')}>
      {f.code} · {f.title}</option>)}
    </select></label>
    <label>Responsável
     <select aria-label="Atribuir responsável" value={assignee} onChange={e=>setAssignee(e.target.value)}>
      {members.map(m=><option key={m.actorId} value={m.actorId}>{m.role} · {m.actorId.slice(0,12)}</option>)}
     </select></label>
    <label>Prazo<input type="date" value={dueOn} onChange={e=>setDueOn(e.target.value)}/></label>
    <button type="button" className="secondary" disabled={busy||!selected||!assignee||!dueOn}
     onClick={()=>void submit('assign')}>Atribuir pendência</button>
   </div>
  </>}
  <div className="table-wrap"><table aria-label="Tratamentos empresariais">
   <thead><tr><th>Regra / documento</th><th>Estado</th><th>Responsável / prazo</th><th>Ação</th></tr></thead>
   <tbody>{items.map(c=><tr key={c.id}>
    <td><strong>{c.ruleCode}</strong><small>{c.entityId.slice(0,16)}</small></td>
    <td>{c.status}</td><td>{c.assigneeActorId.slice(0,12)} · {c.dueOn}</td>
    <td>{c.status==='in_progress'&&<label>Evidência
      <input aria-label={'Evidência do tratamento '+c.id} value={evidence}
       placeholder="Referência documental verificável" onChange={e=>setEvidence(e.target.value)}/></label>}
     <button type="button" className="secondary"
       disabled={busy||((c.status==='verified'||c.status==='submitted'||c.status==='closed')&&!owner)||
        (c.status==='in_progress'&&evidence.trim().length<4)}
       onClick={()=>void submit(next[c.status],c)}>
       {next[c.status]==='start'?'Iniciar':next[c.status]==='submit'?'Submeter':
        next[c.status]==='verify'?'Revalidar fonte':next[c.status]==='close'?'Encerrar':'Reabrir'}
     </button>
    </td>
   </tr>)}</tbody></table></div>
  <footer className="table-footer"><span>Página {page} · somente registros autorizados</span>
   <div className="pagination"><button disabled={page===1} onClick={()=>setPage(x=>x-1)}>Anterior</button>
    <button disabled={!hasMore} onClick={()=>setPage(x=>x+1)}>Próxima</button></div>
  </footer>
 </section>;
}
