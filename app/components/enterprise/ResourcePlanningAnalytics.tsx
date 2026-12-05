"use client";
import {useMemo,useState} from "react";
import {Search} from "lucide-react";

export type PlanningResource={id:string;type:"professional"|"asset";name:string;reference:string;detail:string;status:string};
export type PlanningAllocation={id:string;resourceId:string;resourceType:"professional"|"asset";orderId:string;orderTitle:string;startsAt:string;endsAt:string};
export type PlanningOrder={id:string;title:string;status:string};
export type PlanningTab="all"|"booked"|"unbooked"|"professionals"|"assets"|"calendar";
type Props={
 resources:PlanningResource[];
 allocations:PlanningAllocation[];
 orders:PlanningOrder[];
 ready:boolean;
 loading:boolean;
 limited:boolean;
 error:string;
 notice:string;
 week:Date;
 days:Date[];
 tab:PlanningTab;
 onTabChange:(value:PlanningTab)=>void;
 onOpenOrder:(id:string)=>void;
 onNavigate:(module:string)=>void;
 onRetry:()=>void;
};

const DAY=86_400_000;
const tabs:readonly {value:PlanningTab;label:string}[]=[
 {value:"all",label:"Todos"},
 {value:"booked",label:"Alocados"},
 {value:"unbooked",label:"Sem alocação"},
 {value:"professionals",label:"Profissionais"},
 {value:"assets",label:"Frota e ativos"},
 {value:"calendar",label:"Agenda detalhada"},
];

function Trend({values}:{values:number[]}){
 const line=values.map((value,index)=>((index*100/6).toFixed(1))+","+((39-value*33).toFixed(1))).join(" ");
 return <svg className="planning-analytical-trend" viewBox="0 0 100 45" preserveAspectRatio="none" aria-label="Participação diária de recursos alocados na semana" role="img">
  <polyline points={line} fill="none" stroke="currentColor" strokeWidth="1.3" vectorEffect="non-scaling-stroke"/>
 </svg>;
}

export default function ResourcePlanningAnalytics({
 resources,allocations,orders,ready,loading,limited,error,notice,week,days,tab,onTabChange,onOpenOrder,onNavigate,onRetry
}:Props){
 const [query,setQuery]=useState("");
 const active=useMemo(()=>resources.filter(r=>r.status==="active"),[resources]);
 const bookings=useMemo(()=>{
  const map=new Map<string,PlanningAllocation[]>();
  for(const allocation of allocations){
   const key=allocation.resourceType+":"+allocation.resourceId;
   const group=map.get(key)??[];
   group.push(allocation);map.set(key,group);
  }
  return map;
 },[allocations]);
 const forResource=(resource:PlanningResource)=>bookings.get(resource.type+":"+resource.id)??[];
 const complete=ready&&!limited;
 const rate=complete&&active.length>0
  ?Math.round(active.filter(resource=>forResource(resource).length>0).length/active.length*100):null;
 const eligibleWithoutTeam=complete?orders.filter(order=>!allocations.some(a=>a.orderId===order.id)).length:null;
 const daily=days.map(day=>{
  if(!active.length)return 0;
  const start=day.valueOf(),end=start+DAY;
  return active.filter(resource=>forResource(resource).some(a=>Date.parse(a.startsAt)<end&&Date.parse(a.endsAt)>start)).length/active.length;
 });
 const normalized=query.trim().toLocaleLowerCase("pt-BR");
 const visible=resources.filter(resource=>{
  if(!(resource.name+" "+resource.reference+" "+resource.detail).toLocaleLowerCase("pt-BR").includes(normalized))return false;
  if(tab==="booked"&&!forResource(resource).length)return false;
  if(tab==="unbooked"&&(limited||forResource(resource).length>0))return false;
  if(tab==="professionals"&&resource.type!=="professional")return false;
  if(tab==="assets"&&resource.type!=="asset")return false;
  return true;
 });
 const month=new Intl.DateTimeFormat("pt-BR",{month:"long",timeZone:"UTC"}).format(days[0]);
 const formatted=new Intl.DateTimeFormat("pt-BR",{dateStyle:"short",timeZone:"UTC"});
 return <section className="planning-analytical-workspace" aria-label="Painel de recursos e capacidade">
  <section className="planning-summary" aria-label="Indicadores de planejamento" aria-busy={loading}>
   <div><small>Taxa de alocação</small><strong>{rate===null?"—":rate+"%"}</strong>
    <span>{rate===null?"Cobertura não calculável":"Recursos ativos com reserva na semana"}</span>
    {rate!==null?<Trend values={daily}/>:<div className="planning-analytical-no-trend">Sem série validada</div>}
   </div>
   <div><small>Conflitos de agenda</small><strong>—</strong>
    <span>Validação individual no pré-validador</span><div className="planning-analytical-no-trend">Sem consolidação autorizada</div>
   </div>
   <div><small>Horas livres</small><strong>—</strong>
    <span>Jornada contratual não informada</span><div className="planning-analytical-no-trend">Não há capacidade horária</div>
   </div>
   <div><small>Ordens sem equipe</small><strong>{eligibleWithoutTeam===null?"—":eligibleWithoutTeam.toLocaleString("pt-BR")}</strong>
    <span>{eligibleWithoutTeam===null?"Consulta parcial ou indisponível":"OS sem reserva nesta semana"}</span>
    <div className="planning-analytical-no-trend">{eligibleWithoutTeam===null?"Sem série validada":"Período consultado: 7 dias"}</div>
   </div>
  </section>
  <section className="planning-analytical-card" aria-label="Lista empresarial de recursos">
   <nav className="planning-reference-tabs" aria-label="Visualizações do planejamento">
    {tabs.map(option=><button key={option.value} type="button" className={tab===option.value?"on":""}
     aria-pressed={tab===option.value} disabled={option.value==="unbooked"&&limited}
     onClick={()=>onTabChange(option.value)}>{option.label}</button>)}
   </nav>
   {tab!=="calendar"?<>
    <div className="planning-analytical-toolbar">
     <label><Search size={16}/><input value={query} onChange={event=>setQuery(event.target.value)}
      placeholder="Filtrar resource planning board" aria-label="Filtrar recursos do planejamento"/></label>
     <span role="status">{ready?visible.length.toLocaleString("pt-BR")+" registros":"— registros"}</span>
    </div>
    {error&&<div className="planning-analytical-error" role="alert">
      <span><strong>{ready?"Operação não concluída.":"Dados indisponíveis."}</strong> {error}</span>
      {!ready&&<button type="button" className="secondary" disabled={loading} onClick={onRetry}>Tentar novamente</button>}
     </div>}
    {notice&&<p className="planning-notice" role="status">{notice}</p>}
    <div className="planning-analytical-table-scroll">
     <table className="planning-analytical-table">
      <thead><tr><th>Equipe / recurso</th><th>Responsável</th><th>Alocação em {month}</th><th>Carga</th><th>Situação</th></tr></thead>
      <tbody>
       {!ready?<tr><td colSpan={5} className="planning-analytical-empty">{loading?"Consultando recursos autorizados…":"Os registros só são exibidos após autenticação válida."}</td></tr>:
        visible.length===0?<tr><td colSpan={5} className="planning-analytical-empty">
         <strong>{normalized||tab!=="all"?"Nenhum registro corresponde ao filtro":"Nenhum recurso cadastrado"}</strong>
         <p>Esta consulta não cria disponibilidade fictícia. Cadastre recursos no contexto autorizado.</p>
         <div className="planning-analytical-empty-actions">
          <button type="button" className="secondary" onClick={()=>onNavigate("Profissionais")}>Abrir profissionais</button>
          <button type="button" className="secondary" onClick={()=>onNavigate("Frota e ativos")}>Abrir frota e ativos</button>
         </div>
        </td></tr>:
        visible.map(resource=>{
         const items=forResource(resource);
         const status=items.length?"Alocado":limited?"Não verificado":resource.status==="active"?"Sem alocação":"Inativo";
         return <tr key={resource.type+":"+resource.id}>
          <td><button type="button" className="planning-analytical-entry"
           onClick={()=>items.length?onOpenOrder(items[0].orderId):onNavigate(resource.type==="professional"?"Profissionais":"Frota e ativos")}>
            <strong>{resource.name}</strong><small>{resource.reference} · {resource.type==="professional"?"Profissional":"Frota e ativos"}</small>
          </button></td>
          <td><span className="planning-analytical-owner">{resource.type==="professional"?resource.name:"Não informado"}</span></td>
          <td><div className="planning-analytical-period" role="img"
           aria-label={items.length?items.length+" alocação(ões) confirmadas na semana":"Sem alocações confirmadas nesta página"}>
           {items.map(item=>{
            const begin=Math.max(0,Math.min(7*DAY,Date.parse(item.startsAt)-week.valueOf()));
            const finish=Math.max(begin,Math.min(7*DAY,Date.parse(item.endsAt)-week.valueOf()));
            const width=(finish-begin)/(7*DAY)*100;
            return width>0?<span key={item.id} className="planning-analytical-booking"
             style={{left:begin/(7*DAY)*100+"%",width:width+"%"}}
             title={item.orderTitle+" · "+formatted.format(new Date(item.startsAt))+" a "+formatted.format(new Date(item.endsAt))}/>:null;
           })}
          </div></td>
          <td className="planning-analytical-load"><strong>—</strong><small>Sem jornada cadastrada</small></td>
          <td><span className={"planning-analytical-status "+(items.length?"booked":"unbooked")}>{status}</span></td>
         </tr>;
        })}
      </tbody>
     </table>
    </div>
    <footer className="planning-analytical-footer">
     <span>{!ready?"Consulta indisponível":limited?"Alocações paginadas; informações parciais":"Dados reais consultados no PostgreSQL"}</span>
     <span>{ready?"Selecione um recurso para abrir o registro":"Acesse o ambiente com credencial autorizada"}</span>
    </footer>
   </>:<div className="planning-analytical-calendar-hint">A programação semanal e os comandos de alocação estão disponíveis na agenda detalhada abaixo.</div>}
  </section>
 </section>;
}
