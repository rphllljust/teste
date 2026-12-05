'use client';
import {useCallback,useEffect,useState,type FormEvent} from 'react';
import {enterpriseApi,useEnterpriseCommand} from './useEnterpriseCommand';

type Rental={id:string;orderId:string;contractId:string;assetId:string;status:'reserved'|'delivered'|'returned'|'cancelled';
 rowVersion:number;startsAt:string;endsAt:string;deliveryMeterMilli:string|null;returnMeterMilli:string|null;executionEntryId:string|null};
type Transport={id:string;orderId:string;vehicleId:string;driverId:string;origin:string;destination:string;
 status:'scheduled'|'in_transit'|'completed'|'cancelled';rowVersion:number;
 odometerStartMilli:string|null;odometerEndMilli:string|null;executionEntryId:string|null;operationalCostScaled:string|null};
type Inspection={id:string;rentalId:string;stage:string;condition:string;notes:string;damageEstimateScaled:string;createdAt:string};
type Occurrence={id:string;transportId:string;kind:string;severity:string;description:string;createdAt:string};
type Selectable={id:string;title?:string;name?:string;code?:string;reference?:string;status:string;category?:string;kind?:string};
type Page<T>={items:T[];orders?:T[];pageInfo:{hasMore:boolean;total?:number}};
type Receipt={ok?:boolean;resource?:{id:string};executionEntryId?:string};
type ReferenceKind='orders'|'contracts'|'assets'|'drivers';
const referencePaths:Record<ReferenceKind,string>={orders:'/api/orders',contracts:'/api/contracts',
 assets:'/api/assets',drivers:'/api/professionals'};
const initialReferencePages=():Record<ReferenceKind,number>=>({orders:1,contracts:1,assets:1,drivers:1});
const initialReferenceHasMore=():Record<ReferenceKind,boolean>=>({orders:false,contracts:false,assets:false,drivers:false});
const money4=(value:string)=>new Intl.NumberFormat('pt-BR',{style:'currency',currency:'BRL'}).format(Number(value)/10000);
const meter=(s:string)=>{const n=Number(s.replace(',','.'));if(!Number.isFinite(n)||n<0||n*1000>1e12)throw Error('Informe leitura válida, em milésimos.');return Math.round(n*1000);};
const nonnegativeCost=(s:string)=>{const n=Number(s.replace(',','.'));if(!Number.isFinite(n)||n<0||n*10000>2147483647)throw Error('Valor de avaria inválido.');return Math.round(n*10000);};
const rate=(s:string)=>{const n=Number(s.replace(',','.'));if(!Number.isFinite(n)||n<=0||n*10000>1e9)throw Error('Taxa contratual inválida.');return Math.round(n*10000);};
const iso=(s:string)=>{const d=new Date(s);if(Number.isNaN(d.getTime()))throw Error('Data ou hora inválida.');return d.toISOString();};
export default function FleetLogisticsWorkbench({onOpenOrder}:{onOpenOrder?:(id:string)=>void}){
 const {run}=useEnterpriseCommand();
 const [mode,setMode]=useState<'rental'|'transport'>('rental');
 const [page,setPage]=useState(1),[revision,setRevision]=useState(0),[loading,setLoading]=useState(true);
 const [rental,setRental]=useState<Page<Rental>|null>(null),[trips,setTrips]=useState<Page<Transport>|null>(null);
 const [orders,setOrders]=useState<Selectable[]>([]),[contracts,setContracts]=useState<Selectable[]>([]);
 const [assets,setAssets]=useState<Selectable[]>([]),[drivers,setDrivers]=useState<Selectable[]>([]);
 const [referencePages,setReferencePages]=useState(initialReferencePages);
 const [referenceHasMore,setReferenceHasMore]=useState(initialReferenceHasMore);
 const [referenceBusy,setReferenceBusy]=useState<ReferenceKind|null>(null);
 const [selectedRental,setSelectedRental]=useState<string|null>(null),[selectedTrip,setSelectedTrip]=useState<string|null>(null);
 const [inspections,setInspections]=useState<Inspection[]>([]),[occurrences,setOccurrences]=useState<Occurrence[]>([]);
 const [action,setAction]=useState<'reserve'|'schedule'|'deliver'|'return'|'cancel'|'inspect'|'depart'|'arrive'|'incident'|null>(null);
 const [inspectionStage,setInspectionStage]=useState<'delivery'|'return'>('delivery');
 const [busy,setBusy]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState('');
 const [draft,setDraft]=useState(()=>({id:crypto.randomUUID(),allocation:crypto.randomUUID(),driverAllocation:crypto.randomUUID()}));
 const refresh=()=>setRevision(n=>n+1);
 const activeRental=rental?.items.find(r=>r.id===selectedRental)??null;
 const activeTrip=trips?.items.find(t=>t.id===selectedTrip)??null;
 const load=useCallback(async(signal?:AbortSignal)=>{
  const [list,sourceOrders,sourceContracts,sourceAssets,sourceDrivers]=await Promise.all([
   enterpriseApi<Page<Rental>|Page<Transport>>('/api/'+(mode==='rental'?'rentals':'transport')+'?page='+page,{signal}),
   enterpriseApi<Page<Selectable>>('/api/orders?page=1&pageSize=50',{signal}),
   enterpriseApi<Page<Selectable>>('/api/contracts?page=1&pageSize=50',{signal}),
   enterpriseApi<Page<Selectable>>('/api/assets?page=1&pageSize=50',{signal}),
   enterpriseApi<Page<Selectable>>('/api/professionals?page=1&pageSize=50',{signal}),
  ]);
  if(signal?.aborted)return;
  if(mode==='rental')setRental(list as Page<Rental>);
  else setTrips(list as Page<Transport>);
  setOrders(sourceOrders.items??sourceOrders.orders??[]);
  setContracts(sourceContracts.items);setAssets(sourceAssets.items);setDrivers(sourceDrivers.items);
  setReferencePages(initialReferencePages());
  setReferenceHasMore({orders:sourceOrders.pageInfo.hasMore,contracts:sourceContracts.pageInfo.hasMore,
   assets:sourceAssets.pageInfo.hasMore,drivers:sourceDrivers.pageInfo.hasMore});
 },[mode,page]);
 useEffect(()=>{const c=new AbortController();queueMicrotask(()=>{if(c.signal.aborted)return;setLoading(true);setError('');
  void load(c.signal).catch(e=>{if(!c.signal.aborted)setError(e instanceof Error?e.message:'Operação de frota indisponível.');})
   .finally(()=>{if(!c.signal.aborted)setLoading(false);});});
  return()=>c.abort();
 },[load,revision]);
 useEffect(()=>{const c=new AbortController();
  if(mode==='rental'&&selectedRental)void enterpriseApi<Page<Inspection>>('/api/rentals/inspections?rentalId='+selectedRental,{signal:c.signal})
   .then(x=>{if(!c.signal.aborted)setInspections(x.items);}).catch(()=>{if(!c.signal.aborted)setInspections([]);});
  if(mode==='transport'&&selectedTrip)void enterpriseApi<Page<Occurrence>>('/api/transport/occurrences?transportId='+selectedTrip,{signal:c.signal})
   .then(x=>{if(!c.signal.aborted)setOccurrences(x.items);}).catch(()=>{if(!c.signal.aborted)setOccurrences([]);});
  return()=>c.abort();
 },[mode,selectedRental,selectedTrip,revision]);
 // Fetch more authorised reference records when the chosen object is not on page one.
 const loadMoreReference=async(kind:ReferenceKind)=>{
  if(referenceBusy||loading||busy||!referenceHasMore[kind])return;
  setReferenceBusy(kind);setError('');
  try{
   const next=referencePages[kind]+1;
   const result=await enterpriseApi<Page<Selectable>>(referencePaths[kind]+'?page='+next+'&pageSize=50');
   const rows=result.items??result.orders??[];
   const append=(prev:Selectable[])=>[...prev,...rows.filter(x=>!prev.some(old=>old.id===x.id))];
   if(kind==='orders')setOrders(append);
   else if(kind==='contracts')setContracts(append);
   else if(kind==='assets')setAssets(append);
   else setDrivers(append);
   setReferencePages(prev=>({...prev,[kind]:next}));
   setReferenceHasMore(prev=>({...prev,[kind]:result.pageInfo.hasMore}));
  }catch(e){setError(e instanceof Error?e.message:'Não foi possível carregar mais opções.');}
  finally{setReferenceBusy(null);}
 };
 const request=async(path:string,body:Record<string,unknown>,createId=false)=>{
  if(busy)return false;setBusy(true);setError('');setNotice('');
  try{
   const receipt=await run<Receipt>(path,body,{createId});
   if(!receipt.ok)throw Error('O servidor não confirmou a operação.');
   setNotice('Transição registrada e confirmada no PostgreSQL.');
   setAction(null);refresh();
   return true;
  }catch(e){setError(e instanceof Error?e.message:'Comando não executado.');return false;}
  finally{setBusy(false);}
 };
 async function submit(e:FormEvent<HTMLFormElement>){
  e.preventDefault();if(!action||busy)return;
  const f=new FormData(e.currentTarget),val=(name:string)=>String(f.get(name)||'');
  try{
   if(action==='reserve'){
    const done=await request('/api/rentals',{action:'reserve',id:draft.id,allocationId:draft.allocation,
     contractId:val('contractId'),orderId:val('orderId'),assetId:val('assetId'),
     startsAt:iso(val('startsAt')),endsAt:iso(val('endsAt')),hourlyRateScaled:rate(val('hourlyRate'))});
    if(done){setSelectedRental(draft.id);setDraft({id:crypto.randomUUID(),allocation:crypto.randomUUID(),driverAllocation:crypto.randomUUID()});}
   }else if(action==='schedule'){
    const done=await request('/api/transport',{action:'schedule',id:draft.id,orderId:val('orderId'),
     vehicleId:val('vehicleId'),driverId:val('driverId'),vehicleAllocationId:draft.allocation,
     driverAllocationId:draft.driverAllocation,origin:val('origin'),destination:val('destination'),
     plannedStartAt:iso(val('startsAt')),plannedEndAt:iso(val('endsAt')),costPerKmScaled:rate(val('costPerKm'))});
    if(done){setSelectedTrip(draft.id);setDraft({id:crypto.randomUUID(),allocation:crypto.randomUUID(),driverAllocation:crypto.randomUUID()});}
   }else if(['deliver','return'].includes(action)&&activeRental){
    await request('/api/rentals',{action,id:activeRental.id,expectedVersion:activeRental.rowVersion,meterMilli:meter(val('meter'))});
   }else if(action==='inspect'&&activeRental){
    await request('/api/rentals/inspections',{rentalId:activeRental.id,expectedRentalVersion:activeRental.rowVersion,
     stage:inspectionStage,condition:val('condition'),
     notes:val('notes'),damageEstimateScaled:val('condition')==='damaged'?nonnegativeCost(val('damageCost')):0});
   }else if(['depart','arrive'].includes(action)&&activeTrip){
    await request('/api/transport',{action,id:activeTrip.id,expectedVersion:activeTrip.rowVersion,odometerMilli:meter(val('meter'))});
   }else if(action==='incident'&&activeTrip){
    await request('/api/transport/occurrences',{transportId:activeTrip.id,expectedVersion:activeTrip.rowVersion,
     kind:val('kind'),severity:val('severity'),description:val('notes'),
     estimatedCostScaled:nonnegativeCost(val('damageCost')||'0')});
   }else if(action==='cancel'){
    const row=mode==='rental'?activeRental:activeTrip;
    if(row)await request('/api/'+(mode==='rental'?'rentals':'transport'),{action:'cancel',id:row.id,expectedVersion:row.rowVersion});
   }
  }catch(e){setError(e instanceof Error?e.message:'Preencha os dados corretamente.');}
 }
 const source=mode==='rental'?rental:trips,items=source?.items??[];
 return <section className="linked-info" aria-label="Locações e despachos transacionais">
  <div className="list-title"><div><h2>Locações e transporte</h2>
   <p>Programações e execuções reais vinculadas à OS. Reservas de ativos e motoristas são verificadas no servidor.</p></div>
   <button type="button" className="secondary" disabled={loading||busy} onClick={refresh}>Atualizar</button></div>
  <nav className="tabs" aria-label="Operação de frota">
   <button type="button" className={mode==='rental'?'active':''} onClick={()=>{setMode('rental');setPage(1);setAction(null);}}>Locações</button>
   <button type="button" className={mode==='transport'?'active':''} onClick={()=>{setMode('transport');setPage(1);setAction(null);}}>Transportes</button>
  </nav>
  <button type="button" className="primary" disabled={busy} onClick={()=>setAction(mode==='rental'?'reserve':'schedule')}>
   {mode==='rental'?'Programar locação':'Programar transporte'}</button>
  {loading&&<p role="status">Consultando operações da frota…</p>}
  {error&&<p className="form-error" role="alert">{error}</p>}
  {notice&&<p role="status">{notice}</p>}
  {!loading&&items.length===0&&<p>Nenhuma {mode==='rental'?'locação':'viagem'} cadastrada nesta página.</p>}
  {!loading&&mode==='rental'&&rental?.items.map(r=><article className="event-row" key={r.id}>
   <button type="button" className="text-button" aria-current={selectedRental===r.id?'true':undefined}
    onClick={()=>{setSelectedRental(r.id);setAction(null);}}>Locação {r.id.slice(0,8)} · {r.status}</button>
   <small>OS {r.orderId.slice(0,8)} · contrato {r.contractId.slice(0,8)} · {r.startsAt.slice(0,10)} a {r.endsAt.slice(0,10)}</small>
   {onOpenOrder&&<button type="button" className="secondary" onClick={()=>onOpenOrder(r.orderId)}>Abrir OS e medição</button>}
   {selectedRental===r.id&&<div className="worklist-tools">
    {r.status==='reserved'&&<button type="button" disabled={busy} onClick={()=>setAction('deliver')}>Registrar entrega</button>}
    {r.status==='delivered'&&inspections.some(i=>i.rentalId===r.id&&i.stage==='delivery')&&
     <button type="button" disabled={busy} onClick={()=>setAction('return')}>Registrar devolução</button>}
    {r.status==='delivered'&&!inspections.some(i=>i.rentalId===r.id&&i.stage==='delivery')&&
     <small>Registre a vistoria de entrega para prosseguir com a devolução nesta jornada.</small>}
    {r.status==='reserved'&&<button type="button" className="secondary" disabled={busy} onClick={()=>setAction('cancel')}>Cancelar reserva</button>}
    {(r.status==='delivered'||r.status==='returned')&&!inspections.some(i=>i.rentalId===r.id&&i.stage==='delivery')&&
     <button type="button" className="secondary" onClick={()=>{setInspectionStage('delivery');setAction('inspect');}}>
      {r.status==='delivered'?'Registrar vistoria de entrega':'Documentar vistoria de entrega anterior'}</button>}
    {r.status==='returned'&&inspections.some(i=>i.rentalId===r.id&&i.stage==='delivery')&&
      !inspections.some(i=>i.rentalId===r.id&&i.stage==='return')&&
     <button type="button" className="secondary" onClick={()=>{setInspectionStage('return');setAction('inspect');}}>
      Registrar vistoria de devolução</button>}
    {r.executionEntryId&&<small>Apontamento real: {r.executionEntryId.slice(0,8)}</small>}
    <details><summary>Vistorias documentadas</summary>
     {inspections.filter(i=>i.rentalId===r.id).map(i=><p key={i.id}>{i.stage} · {i.condition} · {i.notes}</p>)}
     {!inspections.some(i=>i.rentalId===r.id)&&<p>Sem vistoria registrada.</p>}
    </details>
   </div>}
  </article>)}
  {!loading&&mode==='transport'&&trips?.items.map(t=><article className="event-row" key={t.id}>
   <button type="button" className="text-button" aria-current={selectedTrip===t.id?'true':undefined}
    onClick={()=>{setSelectedTrip(t.id);setAction(null);}}>{t.origin} → {t.destination} · {t.status}</button>
   <small>OS {t.orderId.slice(0,8)} · veículo {t.vehicleId.slice(0,8)} · motorista {t.driverId.slice(0,8)}
    {t.operationalCostScaled?' · custo operacional '+money4(t.operationalCostScaled):''}</small>
   {onOpenOrder&&<button type="button" className="secondary" onClick={()=>onOpenOrder(t.orderId)}>Abrir OS e medição</button>}
   {selectedTrip===t.id&&<div className="worklist-tools">
    {t.status==='scheduled'&&<button type="button" disabled={busy} onClick={()=>setAction('depart')}>Registrar partida</button>}
    {t.status==='in_transit'&&<button type="button" disabled={busy} onClick={()=>setAction('arrive')}>Concluir transporte</button>}
    {t.status==='scheduled'&&<button type="button" className="secondary" disabled={busy} onClick={()=>setAction('cancel')}>Cancelar programação</button>}
    {t.status!=='cancelled'&&<button type="button" className="secondary" onClick={()=>setAction('incident')}>Ocorrência</button>}
    {t.executionEntryId&&<small>Apontamento: {t.executionEntryId.slice(0,8)}</small>}
    <details><summary>Ocorrências persistidas</summary>
     {occurrences.filter(o=>o.transportId===t.id).map(o=><p key={o.id}>{o.kind} · {o.severity} · {o.description}</p>)}
     {!occurrences.some(o=>o.transportId===t.id)&&<p>Nenhuma ocorrência.</p>}</details>
   </div>}
  </article>)}
  <footer className="pagination"><span>Página {page}</span>
   <button type="button" className="secondary" disabled={loading||page===1} onClick={()=>setPage(p=>p-1)}>Anterior</button>
   <button type="button" className="secondary" disabled={loading||!source?.pageInfo.hasMore} onClick={()=>setPage(p=>p+1)}>Próxima</button></footer>
  {action&&<form className="linked-info" onSubmit={e=>void submit(e)} aria-label="Comando de frota">
   <h3>{({reserve:'Reserva contratual',schedule:'Programação logística',deliver:'Entrega de equipamento',
    return:'Devolução',cancel:'Cancelar programação',inspect:'Vistoria',depart:'Início da viagem',
    arrive:'Conclusão da viagem',incident:'Ocorrência operacional'} as Record<string,string>)[action]}</h3>
   {(action==='reserve'||action==='schedule')&&<>
    <label>Ordem de serviço autorizada<select name="orderId" required defaultValue="">
     <option value="" disabled>Selecione OS</option>
     {orders.filter(o=>o.category===(action==='reserve'?'Locação':'Transporte')&&['authorized','executing'].includes(o.status))
      .map(o=><option value={o.id} key={o.id}>{o.title??o.id} · {o.status}</option>)}</select></label>
    {referenceHasMore.orders&&<button type="button" className="secondary" disabled={referenceBusy!==null}
     onClick={()=>void loadMoreReference('orders')}>Carregar mais ordens de serviço</button>
    {action==='reserve'&&<><label>Contrato ativo<select name="contractId" required defaultValue="">
     <option value="" disabled>Selecione contrato</option>
     {contracts.filter(c=>c.status==='active').map(c=><option key={c.id} value={c.id}>{c.reference??c.id}</option>)}</select></label>
     {referenceHasMore.contracts&&<button type="button" className="secondary" disabled={referenceBusy!==null}
      onClick={()=>void loadMoreReference('contracts')}>Carregar mais contratos</button>
     <label>Equipamento ativo<select name="assetId" required defaultValue="">
      <option value="" disabled>Selecione equipamento</option>
      {assets.filter(a=>a.status==='active').map(a=><option value={a.id} key={a.id}>{a.code} · {a.name}</option>)}</select></label>
      {referenceHasMore.assets&&<button type="button" className="secondary" disabled={referenceBusy!==null}
       onClick={()=>void loadMoreReference('assets')}>Carregar mais equipamentos</button>
     <label>Tarifa por hora (R$)<input name="hourlyRate" required inputMode="decimal" placeholder="50,0000"/></label></>}
    {action==='schedule'&&<><label>Veículo<select name="vehicleId" required defaultValue="">
     <option value="" disabled>Selecione veículo</option>
     {assets.filter(a=>a.status==='active'&&a.kind==='vehicle').map(a=><option value={a.id} key={a.id}>{a.code} · {a.name}</option>)}</select></label>
     {referenceHasMore.assets&&<button type="button" className="secondary" disabled={referenceBusy!==null}
      onClick={()=>void loadMoreReference('assets')}>Carregar mais veículos</button>
     <label>Motorista<select name="driverId" required defaultValue="">
     <option value="" disabled>Selecione responsável</option>
     {drivers.filter(d=>d.status==='active').map(d=><option value={d.id} key={d.id}>{d.name??d.id}</option>)}</select></label>
     {referenceHasMore.drivers&&<button type="button" className="secondary" disabled={referenceBusy!==null}
      onClick={()=>void loadMoreReference('drivers')}>Carregar mais motoristas</button>
     <label>Origem<input name="origin" required minLength={3} maxLength={200}/></label>
     <label>Destino<input name="destination" required minLength={3} maxLength={200}/></label>
     <label>Tarifa por km (R$)<input name="costPerKm" required inputMode="decimal" placeholder="85,0000"/></label></>}
    <label>Início previsto<input type="datetime-local" name="startsAt" required/></label>
    <label>Fim previsto<input type="datetime-local" name="endsAt" required/></label>
   </>}
   {['deliver','return','depart','arrive'].includes(action)&&
    <label>{mode==='rental'?'Leitura horímetro':'Leitura odômetro'}<input name="meter" inputMode="decimal" placeholder="125,000" required/></label>}
   {action==='inspect'&&<><p>Vistoria de {inspectionStage==='delivery'?'entrega':'devolução'}.
   {inspectionStage==='delivery'&&activeRental?.status==='returned'?' Registro documental retrospectivo: a data de criação permanecerá auditável.':''}</p><label>Condição<select name="condition">
    <option value="good">Boa</option><option value="worn">Desgaste</option><option value="damaged">Avariado</option></select></label>
    <label>Descrição da vistoria<textarea name="notes" minLength={8} maxLength={2000} required/></label>
    <label>Valor estimado de avaria, somente se avariado (R$)<input name="damageCost" inputMode="decimal" defaultValue="0"/></label></>}
   {action==='incident'&&<><label>Tipo<select name="kind"><option value="delay">Atraso</option>
    <option value="breakdown">Avaria mecânica</option><option value="safety">Segurança</option>
    <option value="route_change">Mudança de rota</option><option value="other">Outra</option></select></label>
    <label>Severidade<select name="severity"><option value="low">Baixa</option><option value="medium">Média</option>
     <option value="high">Alta</option><option value="critical">Crítica</option></select></label>
    <label>Ocorrência<textarea name="notes" minLength={10} maxLength={2000} required/></label>
    <label>Custo estimado (R$)<input name="damageCost" inputMode="decimal" defaultValue="0"/></label></>}
   {action==='cancel'&&<p>O cancelamento será recusado caso o recurso já esteja em uso.</p>}
   <footer><button type="button" className="secondary" disabled={busy} onClick={()=>setAction(null)}>Voltar</button>
    <button className="primary" disabled={busy}>{busy?'Registrando…':'Confirmar no servidor'}</button></footer>
  </form>}
 </section>;
}
