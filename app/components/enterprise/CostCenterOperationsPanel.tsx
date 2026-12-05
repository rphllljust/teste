'use client';
import {useCallback,useEffect,useState,type FormEvent} from 'react';
import {enterpriseApi,useEnterpriseCommand} from './useEnterpriseCommand';

type Center={id:string;code:string;name:string;status:'active'|'inactive';rowVersion:number;
 debitScaled:string;creditScaled:string;journalCount:number};
type Cost={id:string;orderId:string;costCenterId:string;centerCode:string;
 sourceKind:'rental'|'transport';sourceId:string;amountScaled:string;effectiveOn:string;
 reversed:boolean;journalId:string|null};
type Source={id:string;orderId:string;status:string};
type Journal={id:string;sourceReference:string;effectiveDate:string;status:string;debitScaled:string;creditScaled:string};
type Page<T>={items:T[];pageInfo:{total?:number;hasMore:boolean}};
const money=(s:string)=>new Intl.NumberFormat('pt-BR',{style:'currency',currency:'BRL'}).format(Number(s)/10000);
export default function CostCenterOperationsPanel({onOpenOrder,onChange}:{onOpenOrder?:(id:string)=>void;onChange?:()=>void}){
 const {run}=useEnterpriseCommand();
 const [centerPage,setCenterPage]=useState(1),[costPage,setCostPage]=useState(1),[sourcePage,setSourcePage]=useState(1),[revision,setRevision]=useState(0);
 const [centers,setCenters]=useState<Page<Center>|null>(null),[costs,setCosts]=useState<Page<Cost>|null>(null);
 const [rentals,setRentals]=useState<Source[]>([]),[transport,setTransport]=useState<Source[]>([]);
 const [rentalMore,setRentalMore]=useState(false),[transportMore,setTransportMore]=useState(false);
 const [journals,setJournals]=useState<Journal[]>([]);
 const [loading,setLoading]=useState(true),[busy,setBusy]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState('');
 const [action,setAction]=useState<'new'|'allocate'|'reverse'|'link'|null>(null);
 const [centerId,setCenterId]=useState(()=>crypto.randomUUID()),[selected,setSelected]=useState<Center|null>(null);
 const [selectedCost,setSelectedCost]=useState<Cost|null>(null),[sourceKind,setSourceKind]=useState<'rental'|'transport'>('rental');
 const [renaming,setRenaming]=useState<Center|null>(null),[newName,setNewName]=useState('');
 const load=useCallback(async(signal?:AbortSignal)=>{
  const [centers,costs,rentals,trips,journals]=await Promise.all([
   enterpriseApi<Page<Center>>('/api/accounting/cost-centers?page='+centerPage,{signal}),
   enterpriseApi<Page<Cost>>('/api/accounting/operational-costs?page='+costPage,{signal}),
   enterpriseApi<Page<Source>>('/api/rentals?page='+sourcePage,{signal}),
   enterpriseApi<Page<Source>>('/api/transport?page='+sourcePage,{signal}),
   enterpriseApi<Page<Journal>>('/api/accounting/journals?page=1',{signal}),
  ]);
  if(signal?.aborted)return;
  setCenters(centers);setCosts(costs);setRentals(rentals.items);setTransport(trips.items);setJournals(journals.items);
  setRentalMore(rentals.pageInfo.hasMore);setTransportMore(trips.pageInfo.hasMore);
 },[centerPage,costPage,sourcePage]);
 useEffect(()=>{const c=new AbortController();queueMicrotask(()=>{if(c.signal.aborted)return;setLoading(true);setError('');
  void load(c.signal).catch(e=>{if(!c.signal.aborted)setError(e instanceof Error?e.message:'Custos indisponíveis.');})
   .finally(()=>{if(!c.signal.aborted)setLoading(false);});});return()=>c.abort();
 },[load,revision]);
 const mutate=async(url:string,body:Record<string,unknown>)=>{
  if(busy)return false;setBusy(true);setError('');setNotice('');
  try{
   const result=await run<{ok?:boolean}>(url,body);
   if(!result.ok)throw Error('Transação não confirmada.');
   setNotice('Transação confirmada, com vínculo documental e histórico persistidos.');
   setRevision(v=>v+1);onChange?.();return true;
  }catch(e){setError(e instanceof Error?e.message:'Transação recusada.');return false;}
  finally{setBusy(false);}
 };
 async function create(e:FormEvent<HTMLFormElement>){
  e.preventDefault();const f=new FormData(e.currentTarget);
  const done=await mutate('/api/accounting/cost-centers',{
   action:'create',id:centerId,code:String(f.get('code')),name:String(f.get('name'))});
  if(done){setCenterId(crypto.randomUUID());setAction(null);}
 }
 async function change(center:Center,act:'revise'|'activate'|'deactivate',name?:string){
  const done=await mutate('/api/accounting/cost-centers',{
   action:act,id:center.id,expectedVersion:center.rowVersion,...(act==='revise'?{name}:{} )});
  if(done)setSelected(null);
  return done;
 }
 async function allocate(e:FormEvent<HTMLFormElement>){
  e.preventDefault();const f=new FormData(e.currentTarget);
  const done=await mutate('/api/accounting/operational-costs',{
   action:'allocate',sourceKind:f.get('kind'),sourceId:f.get('sourceId'),
   costCenterId:f.get('costCenterId'),effectiveOn:f.get('effectiveOn')});
  if(done)setAction(null);
 }
 async function reverse(e:FormEvent<HTMLFormElement>){
  e.preventDefault();if(!selectedCost)return;
  const f=new FormData(e.currentTarget);
  const done=await mutate('/api/accounting/operational-costs',{
   action:'reverse',allocationId:selectedCost.id,effectiveOn:f.get('effectiveOn'),reason:f.get('reason')});
  if(done){setAction(null);setSelectedCost(null);}
 }
 async function link(e:FormEvent<HTMLFormElement>){
  e.preventDefault();if(!selectedCost)return;
  const f=new FormData(e.currentTarget);
  const done=await mutate('/api/accounting/operational-costs',{
   action:'linkJournal',allocationId:selectedCost.id,journalId:f.get('journalId')});
  if(done){setAction(null);setSelectedCost(null);}
 }
 return <section className="linked-info" aria-label="Centros de custo e apropriação operacional">
  <div className="list-title"><div><h2>Centros de custo e operações</h2>
   <p>Contabilização por centro, apropriação documentada e vinculação a diário publicado.</p></div>
   <div className="worklist-tools"><button type="button" className="secondary" onClick={()=>setRevision(v=>v+1)} disabled={busy}>Atualizar</button>
    <button type="button" className="primary" disabled={busy} onClick={()=>setAction('new')}>Novo centro</button></div></div>
  {loading&&<p role="status">Consultando custos registrados…</p>}
  {error&&<p role="alert" className="form-error">{error}</p>}{notice&&<p role="status">{notice}</p>}
  <h3>Centros autorizados</h3>
  {!loading&&!centers?.items.length&&<p>Nenhum centro de custo cadastrado.</p>}
  {centers?.items.map(c=><article className="event-row" key={c.id}>
   <button type="button" className="text-button" onClick={()=>setSelected(c)}>{c.code} · {c.name} ({c.status})</button>
   <small>Débitos {money(c.debitScaled)} · créditos {money(c.creditScaled)} · {c.journalCount} diários publicados</small>
   {selected?.id===c.id&&<div className="worklist-tools">
    <button type="button" className="secondary" disabled={busy} onClick={()=>{
     setRenaming(c);setNewName(c.name);
    }}>Revisar nome</button>
    <button type="button" disabled={busy} onClick={()=>void change(c,c.status==='active'?'deactivate':'activate')}>
     {c.status==='active'?'Desativar':'Ativar'}</button>
   </div>}
  </article>)}
  {renaming&&<form className="linked-info" onSubmit={e=>{e.preventDefault();void change(renaming,'revise',newName.trim()).then(done=>{if(done)setRenaming(null);});}}>
    <h4>Revisar denominação · {renaming.code}</h4>
    <label>Nome do centro<input required minLength={3} maxLength={160}
     value={newName} onChange={e=>setNewName(e.target.value)}/></label>
    <footer><button type="button" className="secondary" onClick={()=>setRenaming(null)}>Cancelar</button>
     <button className="primary" disabled={busy}>Registrar alteração</button></footer>
   </form>}
  <div className="pagination"><span>Centros · página {centerPage}</span>
   <button type="button" className="secondary" disabled={centerPage===1||loading} onClick={()=>setCenterPage(n=>n-1)}>Anterior</button>
   <button type="button" className="secondary" disabled={!centers?.pageInfo.hasMore||loading} onClick={()=>setCenterPage(n=>n+1)}>Próxima</button></div>
  <h3>Apropriações rastreáveis por origem</h3>
  <button type="button" className="primary" disabled={busy||!centers?.items.some(c=>c.status==='active')}
   onClick={()=>{setSelectedCost(null);setAction('allocate');}}>Apropriar custo operacional</button>
  {!loading&&!costs?.items.length&&<p>Sem custo operacional atribuído por esta jornada.</p>}
  {costs?.items.map(c=><article key={c.id} className="event-row">
   <strong>{c.sourceKind==='rental'?'Locação':'Transporte'} · {money(c.amountScaled)} · centro {c.centerCode}</strong>
   <small>OS {c.orderId.slice(0,8)} · competência {c.effectiveOn} · {c.reversed?'Estornada':c.journalId?'Diário vinculado':'Pendente de vínculo contábil'}</small>
   <div className="worklist-tools">
    {onOpenOrder&&<button type="button" className="secondary" onClick={()=>onOpenOrder(c.orderId)}>Abrir OS</button>}
    {!c.reversed&&!c.journalId&&<><button type="button" onClick={()=>{setAction('link');setSelectedCost(c);}}>Vincular diário publicado</button>
     <button type="button" className="secondary" onClick={()=>{setAction('reverse');setSelectedCost(c);}}>Estornar apropriação</button></>}
   </div>
  </article>)}
  <div className="pagination"><span>Custos · página {costPage}</span>
   <button type="button" className="secondary" disabled={costPage===1||loading} onClick={()=>setCostPage(n=>n-1)}>Anterior</button>
   <button type="button" className="secondary" disabled={!costs?.pageInfo.hasMore||loading} onClick={()=>setCostPage(n=>n+1)}>Próxima</button></div>
  {action==='new'&&<form onSubmit={e=>void create(e)} className="linked-info">
   <h4>Cadastrar centro de custo</h4>
   <label>Código<input name="code" required minLength={2} maxLength={32} pattern="[A-Za-z0-9._-]+"/></label>
   <label>Denominação<input name="name" required minLength={3} maxLength={160}/></label>
   <footer><button type="button" className="secondary" onClick={()=>setAction(null)}>Voltar</button>
    <button className="primary" disabled={busy}>Cadastrar</button></footer>
  </form>}
  {action==='allocate'&&<form className="linked-info" onSubmit={e=>void allocate(e)}>
   <h4>Custos realizados de locação ou transporte</h4>
   <label>Centro ativo<select name="costCenterId" required defaultValue=""><option value="" disabled>Selecione</option>
    {centers?.items.filter(c=>c.status==='active').map(c=><option key={c.id} value={c.id}>{c.code} · {c.name}</option>)}</select></label>
   <label>Origem<select name="kind" required value={sourceKind} onChange={e=>{setSourceKind(e.target.value as typeof sourceKind);setSourcePage(1);}}><option value="rental">Locação devolvida</option>
    <option value="transport">Transporte concluído</option></select></label>
   <label>Documento operacional<select name="sourceId" key={sourceKind} required defaultValue=""><option value="" disabled>Selecione</option>
    {sourceKind==='rental'?rentals.filter(r=>r.status==='returned').map(r=><option key={r.id} value={r.id}>Locação {r.id.slice(0,8)} · OS {r.orderId.slice(0,8)}</option>):
    transport.filter(r=>r.status==='completed').map(r=><option key={r.id} value={r.id}>Transporte {r.id.slice(0,8)} · OS {r.orderId.slice(0,8)}</option>)}</select></label>
   <div className="pagination"><span>Documentos operacionais · página {sourcePage}</span>
    <button type="button" className="secondary" disabled={loading||sourcePage<=1}
     onClick={()=>setSourcePage(p=>p-1)}>Anteriores</button>
    <button type="button" className="secondary" disabled={loading||!(sourceKind==='rental'?rentalMore:transportMore)}
     onClick={()=>setSourcePage(p=>p+1)}>Próximos</button></div>
   <label>Data de competência<input type="date" name="effectiveOn" required/></label>
   <p>O servidor apura o valor do documento concluído, impede duplicações e verifica competência aberta.</p>
   <footer><button type="button" className="secondary" onClick={()=>setAction(null)}>Voltar</button>
    <button className="primary" disabled={busy}>Registrar apropriação</button></footer>
  </form>}
  {action==='reverse'&&selectedCost&&<form onSubmit={e=>void reverse(e)} className="linked-info">
   <h4>Estorno administrativo · {selectedCost.id.slice(0,8)}</h4>
   <label>Competência aberta<input type="date" name="effectiveOn" required/></label>
   <label>Justificativa<textarea name="reason" minLength={8} maxLength={1200} required/></label>
   <footer><button type="button" className="secondary" onClick={()=>setAction(null)}>Voltar</button><button className="primary" disabled={busy}>Registrar estorno</button></footer>
  </form>}
  {action==='link'&&selectedCost&&<form onSubmit={e=>void link(e)} className="linked-info">
   <h4>Vincular apropriação a diário publicado</h4>
   <p>Valor e centro de custo serão conferidos no PostgreSQL; nenhum diário será criado.</p>
   <label>Diário<select name="journalId" required defaultValue=""><option value="" disabled>Selecione</option>
    {journals.filter(j=>j.status==='posted').map(j=><option key={j.id} value={j.id}>
     {j.sourceReference} · {money(j.debitScaled)} · {j.effectiveDate}</option>)}</select></label>
   <footer><button type="button" className="secondary" onClick={()=>setAction(null)}>Voltar</button><button className="primary" disabled={busy}>Conferir vínculo</button></footer>
  </form>}
 </section>;
}
