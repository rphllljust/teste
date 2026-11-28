'use client';
import {useEffect,useState} from 'react';
type Event={id:string;kind:'start'|'stop';assignmentId:string;startEventId:string|null;
 employeeId:string;occurredAt:string;elapsedSeconds:string|null;reviewDecision:string|null;reviewReason:string|null};
type D={ownerCanReview:boolean;events:Event[];assignments:Array<{id:string;professionalName:string}>;
 summary:{totalSeconds:string;reviewedSeconds:string;pendingReviews:number};caution:string};
export default function ServiceFieldTimePanel({tenantId,needId,assignmentId,revision=0}:{
 tenantId:string;needId:string;assignmentId?:string;revision?:number;
}){
 const [data,setData]=useState<D|null>(null),[error,setError]=useState(''),
  [busy,setBusy]=useState(false),[reload,setReload]=useState(0);
 const url='/api/enterprise/tenants/'+encodeURIComponent(tenantId)+'/service-needs/'+encodeURIComponent(needId)+'/field-time';
 useEffect(()=>{const c=new AbortController();
  void fetch(url+(assignmentId?'?assignmentId='+encodeURIComponent(assignmentId):''),
   {signal:c.signal,credentials:'same-origin',cache:'no-store'}).then(async r=>{
   const j=await r.json() as D&{error?:string};if(!r.ok)throw Error(j.error??'Jornadas indisponíveis');
   if(!c.signal.aborted){setData(j);setError('');}
  }).catch(e=>{if(!c.signal.aborted){setError(e instanceof Error?e.message:'Falha na jornada');setData(null);}});
  return()=>c.abort();
 },[url,assignmentId,revision,reload]);
 async function command(payload:Record<string,unknown>){
  setBusy(true);setError('');
  try{const r=await fetch(url,{method:'POST',credentials:'same-origin',
   headers:{'content-type':'application/json'},body:JSON.stringify({commandKey:crypto.randomUUID(),...payload})});
   const j=await r.json() as D&{error?:string};
   if(!r.ok)throw Error(j.error??'Comando recusado');
   setReload(x=>x+1);
  }catch(e){setError(e instanceof Error?e.message:'Comando de jornada recusado');}
  finally{setBusy(false);}
 }
 const mine=assignmentId?data?.events.filter(x=>x.assignmentId===assignmentId):data?.events;
 const active=mine?.find(x=>x.kind==='start'&&!mine.some(s=>s.kind==='stop'&&s.startEventId===x.id));
 return <section className="enterprise-governance-panel" aria-label="Apontamentos de tempo autenticados">
  <h3>Jornada por empregado · início, fim e conferência</h3>
  {error&&<p role="alert">{error}</p>}
  {data&&<>
   <p>Tempo apurado: {Math.round(Number(data.summary.totalSeconds)/60)} minutos · conferidos: {Math.round(Number(data.summary.reviewedSeconds)/60)} minutos · pendências: {data.summary.pendingReviews}</p>
   {assignmentId&&<button type="button" disabled={busy} onClick={()=>void command(
    active?{action:'stop',assignmentId,startEventId:active.id}:{action:'start',assignmentId})}>
    {active?'Finalizar jornada':'Iniciar jornada'}</button>}
   {data.events.filter(x=>x.kind==='stop').map(x=><div key={x.id}>
    <p>Empregado {x.employeeId.slice(0,8)} · {Math.round(Number(x.elapsedSeconds??'0')/60)} minutos · {x.reviewDecision??'Conferência pendente'}</p>
    {data.ownerCanReview&&!x.reviewDecision&&<div className="form-row">
     <button type="button" className="secondary" disabled={busy} onClick={()=>void command({action:'review',stopEventId:x.id,decision:'accepted',reason:'Jornada e evidências conferidas'})}>Aceitar jornada</button>
     <button type="button" className="secondary" disabled={busy} onClick={()=>void command({action:'review',stopEventId:x.id,decision:'returned',reason:'Conferência operacional requer correção'})}>Devolver</button>
    </div>}
   </div>)}
   <p>{data.caution}</p>
  </>}
 </section>;
}
