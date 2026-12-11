'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import CommercialActivityWorkbench from './components/enterprise/CommercialActivityWorkbench';
import {requireCrmReceipt} from '../lib/domain/crm-receipt';
import { ArrowRight, CheckCircle2, CircleAlert, Plus, RefreshCw, Search, Users, X } from 'lucide-react';

type Lead = {
  id:string; contactName:string; companyName:string; contactEmail:string|null;
  source:string; status:'new'|'qualified'|'disqualified'; clientId:string|null;
  rowVersion:number; createdAt:string;
};
type Opportunity = {
  id:string; leadId:string; clientId:string|null; title:string; amountCents:string;
  stage:'discovery'|'proposal'|'negotiation'|'won'|'lost'; rowVersion:number; createdAt:string;
  proposalId:string|null;proposalStatus:string|null;leadCompanyName:string;leadContactName:string;leadRowVersion:number;leadStatus:Lead["status"];leadClientId:string|null;
};
type Client = {id:string;legalName:string};
type Snapshot = {
  leads:Lead[]; opportunities:Opportunity[]; clients:Client[];
  totals:{leads:number;opportunities:number;qualified:number;open:number;won:number;clients:number}; limits:{leads:number;opportunities:number};
  error?:string;code?:string;
};
type PageInfo={page:number;pageSize:number;total:number;hasMore:boolean};
type CRMPage=Snapshot&{pageInfo:PageInfo};
/** Reject a valid-looking CRM page from a different query/page before state is presented.
 * Each of the three independent portfolios remains scoped to its exact server page.
 */
export function validateCrmPages(data:CRMPage[],expectedPages?:readonly [number,number,number]){
  if(data.length!==3||data.some((page,i)=>{
    const info=page?.pageInfo,items=i===0?page?.leads:i===1?page?.opportunities:page?.clients;
    if(!Array.isArray(items)||!info||!Number.isSafeInteger(info.page)||info.page<1||
      !Number.isSafeInteger(info.pageSize)||info.pageSize<1||
      !Number.isSafeInteger(info.total)||info.total<items.length||typeof info.hasMore!=='boolean')
      return true;
    if(!expectedPages)return false;
    const expected=expectedPages[i],remaining=Math.max(0,info.total-(expected-1)*25);
    return info.page!==expected||info.pageSize!==25||
      info.hasMore!==(expected*25<info.total)||
      items.length!==Math.min(25,remaining)||
      items.some(item=>!item||typeof item.id!=='string'||!item.id)||
      new Set(items.map(item=>item.id)).size!==items.length;
  }))throw Error('Contrato de paginação do CRM inválido ou resposta de outra página.');
  return data;
}
type Notice = {message:string;error:boolean};
type OpportunityProjection = {
  id:string; leadId:string; title:string; amountCents:string; stage:string;
  rowVersion:number; createdAt:string; updatedAt:string;
  lead:{contactName:string;companyName:string;contactEmail:string|null;status:string};
  client:{id:string;legalName:string}|null;
  proposal:{id:string;status:string;total:string;validUntil:string}|null;
  history:{action:string;createdAt:string;result:string}[];
};
const stages:Opportunity['stage'][]=['discovery','proposal','negotiation','won','lost'];
const stageLabel:Record<Opportunity['stage'],string>={
  discovery:'Diagnóstico',proposal:'Proposta',negotiation:'Negociação',won:'Ganha',lost:'Perdida',
};
const sourceLabel:Record<string,string>={manual:'Manual',referral:'Indicação',web:'Site',event:'Evento'};
const nextStage:Record<Opportunity['stage'],Opportunity['stage']|null>={
  discovery:'proposal',proposal:'negotiation',negotiation:'won',won:null,lost:null,
};
function normalizeLeadValue(value:string){return value.trim().toLocaleLowerCase('pt-BR').replace(/\s+/g,' ');}
function money(cents:string){return new Intl.NumberFormat('pt-BR',{style:'currency',currency:'BRL'}).format(Number(cents)/100);}
function moneyScaled4(value:string){return new Intl.NumberFormat('pt-BR',{style:'currency',currency:'BRL'}).format(Number(value)/10000);}
function parseMoney(input:string):number{
  if(!/^\d{1,10}(?:[,.]\d{1,2})?$/.test(input.trim()))throw new Error('Informe o valor em reais (ex.: 1250,50).');
  const cents=Math.round(Number(input.replace(',','.'))*100);
  if(!Number.isSafeInteger(cents)||cents<0)throw new Error('Valor monetário inválido.');
  return cents;
}

function CRMWorkspace({onClients,onProposals}:{onClients:(clientId?:string)=>void;onProposals:(proposalId?:string)=>void}){
  const [snapshot,setSnapshot]=useState<Snapshot|null>(null);
  const [loading,setLoading]=useState(true),[sending,setSending]=useState(false);
  const [error,setError]=useState(''),[notice,setNotice]=useState<Notice|null>(null);
  const [needsAuth,setNeedsAuth]=useState(false);
  const [tab,setTab]=useState<'leads'|'opportunities'>('leads');
  const [query,setQuery]=useState('');
  const [leadStatus,setLeadStatus]=useState<'all'|'new'|'qualified'|'disqualified'>('all');
  const [opportunityStage,setOpportunityStage]=useState<'all'|Opportunity['stage']>('all');
  const [sortMode,setSortMode]=useState<'recent'|'value'>('recent');
  const [leadPage,setLeadPage]=useState(1),[opportunityPage,setOpportunityPage]=useState(1),[clientPage,setClientPage]=useState(1);
  const [clientQuery,setClientQuery]=useState('');
  const [pages,setPages]=useState<{leads:PageInfo;opportunities:PageInfo;clients:PageInfo}|null>(null);
  const [newLeadOpen,setNewLeadOpen]=useState(false);
  const [leadDraft,setLeadDraft]=useState({contactName:'',companyName:'',contactEmail:''});
  const [qualifyLead,setQualifyLead]=useState<Lead|null>(null);
  const [linkClientLead,setLinkClientLead]=useState<Lead|null>(null);
  const [opportunityLead,setOpportunityLead]=useState<Lead|null>(null);
  const [proposalOpportunity,setProposalOpportunity]=useState<Opportunity|null>(null);
  const [selectedOpportunity,setSelectedOpportunity]=useState<OpportunityProjection|null>(null);
  const [opportunityLoading,setOpportunityLoading]=useState(false);
  const [qualifyClient,setQualifyClient]=useState('');
  const [attempt,setAttempt]=useState<{key:string;encoded:string}|null>(null);
  const busy=useRef(false),opportunityRequest=useRef<AbortController|null>(null),listRequest=useRef<AbortController|null>(null),listGeneration=useRef(0);
  // Prevent visible duplicates before submission. The authenticated API is paginated;
  // this only checks the currently loaded result page, not global uniqueness.
  const duplicateLead=snapshot?.leads.find(l=>
    leadDraft.contactName.trim().length>=2&&leadDraft.companyName.trim().length>=2&&
    normalizeLeadValue(l.contactName)===normalizeLeadValue(leadDraft.contactName)&&
    normalizeLeadValue(l.companyName)===normalizeLeadValue(leadDraft.companyName)
  );
  const matchingEmailLead=!duplicateLead&&leadDraft.contactEmail.trim()?snapshot?.leads.find(l=>
    Boolean(l.contactEmail&&normalizeLeadValue(l.contactEmail)===normalizeLeadValue(leadDraft.contactEmail))
  ):undefined;
  function invalidateList(){listRequest.current?.abort();listGeneration.current++;setSnapshot(null);setPages(null);setLoading(true);setError('');}
  useEffect(()=>()=>opportunityRequest.current?.abort(),[]);
  async function openOpportunity(id:string){
    opportunityRequest.current?.abort();
    const controller=new AbortController();opportunityRequest.current=controller;
    setOpportunityLoading(true);setNotice(null);
    try{
      const response=await fetch('/api/crm/opportunities/'+encodeURIComponent(id),
        {signal:controller.signal,cache:'no-store'});
      const body=await response.json() as {projection?:OpportunityProjection;error?:string};
      if(!response.ok||!body.projection)throw new Error(body.error||'Ficha da oportunidade indisponível.');
      if(!controller.signal.aborted)setSelectedOpportunity(body.projection);
    }catch(e){
      if(!controller.signal.aborted)setNotice({message:e instanceof Error?e.message:'Ficha da oportunidade indisponível.',error:true});
    }finally{if(!controller.signal.aborted)setOpportunityLoading(false);}
  }
  const load=useCallback(async(signal?:AbortSignal)=>{
    const generation=++listGeneration.current;
    if(!signal?.aborted){setSnapshot(null);setPages(null);setLoading(true);setError('');}
    try{
      const url=(view:string,page:number,filters:Record<string,string>)=>
       '/api/crm?'+new URLSearchParams({view,page:String(page),pageSize:'25',...filters});
      const responses=await Promise.all([
       fetch(url('leads',leadPage,{q:query,status:leadStatus,sort:sortMode}),{cache:'no-store',signal}),
       fetch(url('opportunities',opportunityPage,{q:query,stage:opportunityStage,sort:sortMode}),{cache:'no-store',signal}),
       fetch(url('clients',clientPage,{q:clientQuery}),{cache:'no-store',signal}),
      ]);
      const data=await Promise.all(responses.map(response=>response.json() as Promise<CRMPage>));
      const failed=responses.findIndex(response=>!response.ok);
      if(failed!==-1){
       if(responses[failed].status===401||responses[failed].status===403){
        if(signal?.aborted||generation!==listGeneration.current)return;
        setNeedsAuth(true);
        // A sessao ERP expirou; nao abrir um segundo formulario no CRM.
       }
       throw Error(data[failed]?.error||'CRM indisponível.');
      }
      validateCrmPages(data,[leadPage,opportunityPage,clientPage]);
      if(!signal?.aborted&&generation===listGeneration.current){
       setNeedsAuth(false);
       setSnapshot({leads:data[0].leads,opportunities:data[1].opportunities,clients:data[2].clients,
        totals:data[0].totals,limits:data[0].limits});
       setPages({leads:data[0].pageInfo,opportunities:data[1].pageInfo,clients:data[2].pageInfo});
      }
    }catch(e){if(!signal?.aborted&&generation===listGeneration.current)setError(e instanceof Error?e.message:'Consulta CRM indisponível.');}
    finally{if(!signal?.aborted&&generation===listGeneration.current)setLoading(false);}
  },[leadPage,opportunityPage,clientPage,query,leadStatus,opportunityStage,sortMode,clientQuery]);
  useEffect(()=>{
   const controller=new AbortController();
   listRequest.current=controller;
   const timer=window.setTimeout(()=>{void load(controller.signal);},250);
   return ()=>{window.clearTimeout(timer);controller.abort();};
  },[load]);

  const send=useCallback(async(payload:Record<string,unknown>)=>{
    if(busy.current)return false;
    busy.current=true;setSending(true);setNotice(null);
    const encoded=JSON.stringify(payload);
    const id=String(payload.key);
    if(attempt&&attempt.encoded!==encoded){
      setNotice({message:'O comando mudou após uma tentativa. Feche e reabra o formulário para continuar com segurança.',error:true});
      busy.current=false;setSending(false);return false;
    }
    setAttempt({key:id,encoded});
    try{
      const response=await fetch('/api/crm',{method:'POST',headers:{'Content-Type':'application/json'},body:encoded});
      const result=await response.json() as {result?:{id?:string;action?:string;state?:string;rowVersion?:number;resourceType?:string};error?:string;retryable?:boolean;correlationId?:string;diagnostic?:{type?:string;sqlState?:string;constraint?:string;parameter?:string;position?:string;operation?:string}};
      if(!response.ok){
        // Keep the exact idempotent payload only when the server says the
        // outcome may be unknown. Definitive validation/conflict responses
        // must let the user correct the form and issue a fresh command.
        if(!result.retryable)setAttempt(null);
        const diagnostic=result.diagnostic;
        const diagnosticDetails=diagnostic?[
          result.correlationId?`ref ${result.correlationId}`:undefined,
          diagnostic.type&&diagnostic.type!=='Error'?`tipo ${diagnostic.type}`:undefined,
          diagnostic.sqlState?`SQLSTATE ${diagnostic.sqlState}`:undefined,
          diagnostic.parameter?`parâmetro ${diagnostic.parameter}`:undefined,
          diagnostic.constraint?`restrição ${diagnostic.constraint}`:undefined,
        ].filter(Boolean).join(' · '):'';
        const message=result.error||'O comando não foi confirmado.';
        throw new Error(diagnosticDetails?`${message} (Diagnóstico HML: ${diagnosticDetails}).`:message);
      }
      const receipt=requireCrmReceipt(payload,result.result);
      setAttempt(null);
      await load();
      setNotice({message:'Operação confirmada: '+receipt.resourceType+' '+receipt.id.slice(0,8)+' · '+receipt.state+' · versão '+receipt.rowVersion+'.',error:false});
      return true;
    }catch(e){setNotice({message:e instanceof Error?e.message:'Falha no comando comercial.',error:true});return false;}
    finally{busy.current=false;setSending(false);}
  },[attempt,load]);
  function resetForms(){
    if(sending)return;
    setNewLeadOpen(false);setQualifyLead(null);setLinkClientLead(null);setOpportunityLead(null);setProposalOpportunity(null);setQualifyClient('');
    setAttempt(null);setLeadDraft({contactName:'',companyName:'',contactEmail:''});
  }

  async function submitLead(e:React.FormEvent<HTMLFormElement>){
    e.preventDefault();
    if(duplicateLead){
      setNotice({message:'Este contato e empresa já constam na lista de leads. Revise o cadastro existente.',error:true});
      return;
    }
    const f=new FormData(e.currentTarget);
    const email=String(f.get('contactEmail')||'').trim();
    const command={
      action:'createLead',key:attempt?.key??crypto.randomUUID(),
      lead:{id:crypto.randomUUID(),contactName:String(f.get('contactName')||'').trim(),
        companyName:String(f.get('companyName')||'').trim(),contactEmail:email||null,
        source:String(f.get('source')||'manual')},
    };
    // Preserve identical IDs and payload across retries of a timed-out request.
    const payload=attempt?JSON.parse(attempt.encoded) as Record<string,unknown>:command;
    if(await send(payload))resetForms();
  }
  async function submitQualification(e:React.FormEvent<HTMLFormElement>){
    e.preventDefault();if(!qualifyLead)return;
    const data={
      action:'qualifyLead',key:attempt?.key??crypto.randomUUID(),
      leadId:qualifyLead.id,expectedVersion:qualifyLead.rowVersion,
      outcome:String(new FormData(e.currentTarget).get('outcome')||'qualified'),
      clientId:qualifyClient||null,
    };
    if(await send(attempt?JSON.parse(attempt.encoded) as Record<string,unknown>:data))resetForms();
  }
  async function submitClientLink(e:React.FormEvent<HTMLFormElement>){
    e.preventDefault();if(!linkClientLead)return;
    const clientId=String(new FormData(e.currentTarget).get('clientId')||'');
    if(!clientId){setNotice({message:'Selecione um cliente ativo do ERP.',error:true});return;}
    const data={action:'linkLeadClient',key:attempt?.key??crypto.randomUUID(),leadId:linkClientLead.id,
      expectedVersion:linkClientLead.rowVersion,clientId};
    if(await send(attempt?JSON.parse(attempt.encoded) as Record<string,unknown>:data))resetForms();
  }
  async function submitOpportunity(e:React.FormEvent<HTMLFormElement>){
    e.preventDefault();if(!opportunityLead)return;
    const f=new FormData(e.currentTarget);
    try{
      const payload={
        action:'createOpportunity',key:attempt?.key??crypto.randomUUID(),
        opportunity:{id:crypto.randomUUID(),leadId:opportunityLead.id,
          title:String(f.get('title')||'').trim(),
          amountCents:parseMoney(String(f.get('amount')||''))},
      };
      if(await send(attempt?JSON.parse(attempt.encoded) as Record<string,unknown>:payload)){
        resetForms();setTab('opportunities');
      }
    }catch(e){setNotice({message:e instanceof Error?e.message:'Valor inválido.',error:true});}
  }
  async function submitDraftProposal(e:React.FormEvent<HTMLFormElement>){
    e.preventDefault();
    if(!proposalOpportunity)return;
    const fields=new FormData(e.currentTarget);
    const command={
      action:'createDraftProposal',key:attempt?.key??crypto.randomUUID(),
      opportunityId:proposalOpportunity.id,proposalId:crypto.randomUUID(),
      expectedVersion:proposalOpportunity.rowVersion,
      scope:String(fields.get('scope')||'').trim(),
      validUntil:String(fields.get('validUntil')||''),
    };
    if(await send(attempt?JSON.parse(attempt.encoded) as Record<string,unknown>:command)){
      resetForms();setTab('opportunities');
    }
  }
  async function moveOpportunity(op:Opportunity,stage:Opportunity['stage']){
    const data={action:'changeStage',key:crypto.randomUUID(),
      opportunityId:op.id,expectedVersion:op.rowVersion,stage};
    await send(data);
  }
  const leads=snapshot?.leads??[],opportunities=snapshot?.opportunities??[];
  const visibleCount=pages?.[tab].total??0,selectedPage=tab==='leads'?leadPage:opportunityPage;
  const setSelectedPage=tab==='leads'?setLeadPage:setOpportunityPage;
  const currentPage=pages?.[tab];
  const clientPager=<div role="group" aria-label="Páginas de clientes">
   <span>{pages?.clients.total??0} cliente(s) · página {clientPage}</span>
   <button type="button" className="secondary" disabled={clientPage<=1||loading} onClick={()=>{invalidateList();setClientPage(p=>Math.max(1,p-1))}}>Anteriores</button>
   <button type="button" className="secondary" disabled={!pages?.clients.hasMore||loading} onClick={()=>{invalidateList();setClientPage(p=>p+1)}}>Mais clientes</button>
  </div>;
  const asLead=(op:Opportunity):Lead=>({
   id:op.leadId,contactName:op.leadContactName,companyName:op.leadCompanyName,
   contactEmail:null,source:'manual',status:op.leadStatus,clientId:op.leadClientId,
   rowVersion:op.leadRowVersion,createdAt:op.createdAt,
  });
  return <section className="cisne-crm" aria-label="CRM nativo do CISNE">
    <header className="cisne-crm-heading">
      <div>
        <span className="eyebrow">GESTÃO COMERCIAL · CISNE RONDÔNIA</span>
        <h2>CRM e Vendas</h2>
        <p>Leads, oportunidades e relacionamento no mesmo workspace do ERP, com dados persistidos no Field.</p>
      </div>
      <div className="cisne-crm-actions">
        <button className="secondary" type="button" onClick={()=>onClients()}
          title="Gerenciar os perfis NextCRM no cadastro de clientes do CISNE ERP">
          Contas NextCRM no ERP <ArrowRight size={16} aria-hidden="true"/>
        </button>
        <button className="secondary" onClick={()=>void load()} disabled={loading||sending}><RefreshCw size={16}/> Atualizar</button>
        <button className="primary" onClick={()=>{resetForms();setNewLeadOpen(true);}} disabled={sending||loading||Boolean(error)||!snapshot}><Plus size={17}/> Novo lead</button>
      </div>
    </header>

    {error&&<div role="alert" className="cisne-crm-alert">
      <CircleAlert size={19}/><span><strong>Dados do CRM não disponíveis.</strong> {error}
      <small>Os registros só são exibidos após autenticação válida. Nenhum dado é inventado durante a falha de acesso.</small>
      {needsAuth&&<div className="cisne-crm-login" role="status">
        <p>Sua sessão do CISNE ERP não está autorizada ou expirou. O NextCRM utiliza
          exclusivamente o acesso autenticado ao ERP, sem outra senha ou OTP neste módulo.</p>
      </div>}</span>
    </div>}
    {notice&&<div className={'cisne-crm-notice '+(notice.error?'is-error':'is-success')} role={notice.error?'alert':'status'}>
      {notice.error?<CircleAlert size={17}/>:<CheckCircle2 size={17}/>}<span>{notice.message}</span>
      <button aria-label="Dispensar aviso" onClick={()=>setNotice(null)}><X size={16}/></button>
    </div>}

    <div className="cisne-crm-metrics">
      <div><span>Leads registrados</span><strong>{snapshot?snapshot.totals.leads:'—'}</strong><small>Cadastro comercial</small></div>
      <div><span>Leads qualificados</span><strong>{snapshot?snapshot.totals.qualified:'—'}</strong><small>Prontos para oportunidades</small></div>
      <div><span>Oportunidades abertas</span><strong>{snapshot?snapshot.totals.open:'—'}</strong><small>Funil comercial</small></div>
      <div><span>Oportunidades ganhas</span><strong>{snapshot?snapshot.totals.won:'—'}</strong><small>Concluídas</small></div>
    </div>

    <div className="cisne-crm-toolbar">
      <div className="cisne-crm-tabs" role="tablist" aria-label="Áreas comerciais">
        <button role="tab" aria-selected={tab==='leads'} className={tab==='leads'?'selected':''}
          onClick={()=>setTab('leads')}>Leads <span>{snapshot?.totals.leads??'—'}</span></button>
        <button role="tab" aria-selected={tab==='opportunities'} className={tab==='opportunities'?'selected':''}
          onClick={()=>setTab('opportunities')}>Oportunidades <span>{snapshot?.totals.opportunities??'—'}</span></button>
      </div>
      <label className="cisne-crm-search"><Search size={16}/><input aria-label="Buscar registros comerciais"
        placeholder="Buscar por nome ou empresa..." value={query} onChange={e=>{invalidateList();setQuery(e.target.value);setLeadPage(1);setOpportunityPage(1);}}/></label>
      <label className="cisne-crm-filter">Estado
        <select aria-label="Filtrar por estado" value={tab==='leads'?leadStatus:opportunityStage}
          onChange={e=>{invalidateList();if(tab==='leads'){setLeadStatus(e.target.value as typeof leadStatus);setLeadPage(1);}else{setOpportunityStage(e.target.value as typeof opportunityStage);setOpportunityPage(1);}}}>
          {tab==='leads'?<><option value="all">Todos</option><option value="new">Novo</option><option value="qualified">Qualificado</option><option value="disqualified">Descartado</option></>:<><option value="all">Todas as etapas</option>{stages.map(stage=><option key={stage} value={stage}>{stageLabel[stage]}</option>)}</>}
        </select>
      </label>
      <label className="cisne-crm-filter">Ordenar
        <select aria-label="Ordenar registros" value={sortMode} onChange={e=>{invalidateList();setSortMode(e.target.value as typeof sortMode);setLeadPage(1);setOpportunityPage(1);}}>
          <option value="recent">Mais recentes</option><option value="value">{tab==='leads'?'Empresa (A–Z)':'Maior valor'}</option>
        </select>
      </label>
      <span className="cisne-crm-result-count">{visibleCount} {tab==='leads'?'leads':'oportunidades'}</span>
    </div>

    {loading&&!snapshot?<div className="cisne-crm-state" role="status">Consultando registros comerciais…</div>:
      snapshot&&tab==='leads'?<div className="cisne-crm-table" role="tabpanel" aria-label="Leads comerciais">
        <div className="cisne-crm-table-head"><span>Contato / empresa</span><span>Origem</span><span>Estado</span><span>Última criação</span><span>Ações</span></div>
        {leads.length?leads.map(l=><div className="cisne-crm-row" key={l.id}>
          <div><strong>{l.contactName}</strong><small>{l.companyName}{l.contactEmail?' · '+l.contactEmail:''}</small></div>
          <span>{sourceLabel[l.source]??l.source}</span>
          <span className={'cisne-crm-status '+l.status}>{l.status==='new'?'Novo':l.status==='qualified'?'Qualificado':'Descartado'}</span>
          <time dateTime={l.createdAt}>{new Date(l.createdAt).toLocaleDateString('pt-BR')}</time>
          <div className="cisne-crm-row-actions">
            {l.status==='new'&&<button className="secondary" disabled={sending}
              onClick={()=>{resetForms();setQualifyLead(l);}}>Classificar</button>}
            {l.status==='qualified'&&<button className="secondary" disabled={sending}
              onClick={()=>{resetForms();setOpportunityLead(l);}}>Nova oportunidade <ArrowRight size={14}/></button>}
            {l.status==='qualified'&&!l.clientId&&<button className="text-button" disabled={sending}
              onClick={()=>{resetForms();setLinkClientLead(l);}}>Vincular cliente ERP</button>}
            {l.clientId&&<button className="text-button cisne-crm-owner" type="button" onClick={()=>onClients(l.clientId!)}>Abrir cliente vinculado <ArrowRight size={12}/></button>}
          </div>
        </div>):<div className="cisne-crm-state">Nenhum lead para o filtro atual.</div>}
        {pages?.leads.hasMore&&<p className="cisne-crm-footnote">Mais leads disponíveis nas páginas seguintes.</p>}
      </div>:
      snapshot&&<div role="tabpanel" aria-label="Funil de oportunidades" className="cisne-crm-pipeline">
        {stages.map(stage=><div className="cisne-crm-column" key={stage}>
          <header><strong>{stageLabel[stage]}</strong><span>{opportunities.filter(o=>o.stage===stage).length}</span></header>
          {opportunities.filter(o=>o.stage===stage).map(o=><article className="cisne-crm-deal" key={o.id}>
            <button className="cisne-crm-deal-title" onClick={()=>void openOpportunity(o.id)} disabled={opportunityLoading}>{o.title}</button>
            <small>{o.leadCompanyName??'Lead de origem'}</small>
            <b>{money(o.amountCents)}</b>
            {o.clientId&&<button className="text-button" type="button" onClick={()=>onClients(o.clientId!)}>Abrir cliente ERP <ArrowRight size={12}/></button>}
             {o.proposalId&&<small className="cisne-crm-proposal-linked">
              Proposta ERP: {o.proposalId.slice(0,8)} · {o.proposalStatus==='draft'?'Rascunho':o.proposalStatus??'Vinculada'}
              <button className="text-button" onClick={()=>onProposals(o.proposalId!)}>Abrir proposta no CISNE <ArrowRight size={12}/></button>
            </small>}
            {stage==='proposal'&&!o.proposalId&&!o.clientId&&<small className="cisne-crm-proposal-warning">
              Vincule um cliente ativo do ERP ao lead antes de gerar a proposta
              <button className="text-button" disabled={sending} onClick={()=>{resetForms();setLinkClientLead(asLead(o));}}>Vincular cliente</button>
            </small>}
            <div className="cisne-crm-deal-actions">
              <button className="text-button" disabled={opportunityLoading} onClick={()=>void openOpportunity(o.id)}>Abrir ficha</button>
              {stage==='proposal'&&!o.proposalId&&o.clientId&&
                <button className="secondary" disabled={sending}
                  onClick={()=>{resetForms();setProposalOpportunity(o);}}>
                  Gerar proposta <ArrowRight size={13}/>
                </button>}
              {nextStage[stage]&&<button className="secondary" disabled={sending}
                onClick={()=>void moveOpportunity(o,nextStage[stage]!)}>
                {nextStage[stage]==='won'?'Marcar ganha':'Avançar'} <ArrowRight size={13}/>
              </button>}
              {stage!=='won'&&stage!=='lost'&&<button className="text-button" disabled={sending}
                onClick={()=>void moveOpportunity(o,'lost')}>Perdida</button>}
            </div>
          </article>)}
          {!opportunities.some(o=>o.stage===stage)&&<p className="cisne-crm-empty">Sem oportunidades</p>}
        </div>)}
      </div>}

    {snapshot&&currentPage&&<nav aria-label="Paginação comercial" className="cisne-crm-toolbar">
     <span role="status">Página {selectedPage} de {Math.max(1,Math.ceil(currentPage.total/currentPage.pageSize))} · {currentPage.total} registros</span>
     <button className="secondary" type="button" disabled={selectedPage<=1||loading} onClick={()=>{invalidateList();setSelectedPage(p=>Math.max(1,p-1))}}>Anterior</button>
     <button className="secondary" type="button" disabled={!currentPage.hasMore||loading} onClick={()=>{invalidateList();setSelectedPage(p=>p+1)}}>Próxima</button>
    </nav>}
    <footer className="cisne-crm-footer">
      <span><Users size={15}/> O CRM utiliza o mesmo proprietário e o PostgreSQL do Field.</span>
      <div><button className="text-button" onClick={()=>onClients()}>Clientes do ERP <ArrowRight size={14}/></button>
      <button className="text-button" onClick={()=>onProposals()}>Propostas e pedidos <ArrowRight size={14}/></button></div>
    </footer>

    {selectedOpportunity&&<div className="overlay" onClick={()=>setSelectedOpportunity(null)}>
      <aside className="drawer cisne-crm-opportunity-drawer" role="dialog" aria-modal="true" aria-label="Ficha da oportunidade"
        onClick={e=>e.stopPropagation()}>
        <header><div><span className="eyebrow">OBJECT PAGE · OPORTUNIDADE</span><h2>{selectedOpportunity.title}</h2></div>
          <button className="icon-button" aria-label="Fechar ficha da oportunidade" onClick={()=>setSelectedOpportunity(null)}><X size={19}/></button>
        </header>
        <div className="cisne-crm-object-status"><span className={'cisne-crm-status '+selectedOpportunity.stage}>{stageLabel[selectedOpportunity.stage as Opportunity['stage']]??selectedOpportunity.stage}</span>
          <strong>{money(selectedOpportunity.amountCents)}</strong></div>
        <section><h3>Relacionamentos</h3><dl className="cisne-crm-object-grid">
          <div><dt>Lead de origem</dt><dd>{selectedOpportunity.lead.companyName}<small>{selectedOpportunity.lead.contactName}{selectedOpportunity.lead.contactEmail?' · '+selectedOpportunity.lead.contactEmail:''}</small></dd></div>
          <div><dt>Cliente ERP</dt><dd>{selectedOpportunity.client?.legalName??'Sem cliente vinculado'}<small>{selectedOpportunity.client?'Vínculo ativo no ERP':'Necessário para gerar proposta'}</small>{selectedOpportunity.client&&<button type="button" className="text-button" onClick={()=>onClients(selectedOpportunity.client!.id)}>Abrir cadastro do cliente <ArrowRight size={12}/></button>}</dd></div>
        </dl></section>
        <section><h3>Proposta</h3>{selectedOpportunity.proposal?<div className="cisne-crm-linked-object"><strong>{selectedOpportunity.proposal.status==='draft'?'Rascunho':selectedOpportunity.proposal.status}</strong><small>{moneyScaled4(selectedOpportunity.proposal.total)} · validade {selectedOpportunity.proposal.validUntil}</small><button className="text-button" onClick={()=>onProposals(selectedOpportunity.proposal!.id)}>Abrir proposta no CISNE <ArrowRight size={12}/></button></div>:<p className="muted">Nenhuma proposta vinculada. Avance a oportunidade para “Proposta” e use a ação de geração.</p>}</section>
        <CommercialActivityWorkbench key={selectedOpportunity.id} opportunityId={selectedOpportunity.id} stage={selectedOpportunity.stage}/>
        <section><h3>Histórico de comandos</h3>{selectedOpportunity.history.length?selectedOpportunity.history.map((event,index)=><div className="cisne-crm-history-row" key={event.createdAt+'-'+index}><strong>{event.action}</strong><small>{new Date(event.createdAt).toLocaleString('pt-BR')}</small></div>):<p className="muted">Nenhum comando registrado.</p>}</section>
      </aside>
    </div>}

    {(newLeadOpen||qualifyLead||linkClientLead||opportunityLead||proposalOpportunity)&&<div className="overlay modal-overlay" onClick={resetForms}>
      <section className="modal cisne-crm-modal" role="dialog" aria-modal="true" aria-labelledby="cisne-crm-action-title"
        onKeyDown={e=>{if(e.key==='Escape'&&!sending){e.stopPropagation();resetForms();}}}
        onClick={e=>e.stopPropagation()}>
        <header><h2 id="cisne-crm-action-title">{newLeadOpen?'Novo lead':qualifyLead?'Classificar lead':linkClientLead?'Vincular cliente ERP':opportunityLead?'Nova oportunidade':'Rascunho de proposta'}</h2>
          <button className="icon-button" aria-label="Fechar" disabled={sending} onClick={resetForms}><X size={19}/></button>
        </header>
        {newLeadOpen&&<form onSubmit={e=>void submitLead(e)} aria-label="Cadastro de lead">
          <p className="cisne-crm-form-hint">Campos marcados com <strong aria-hidden="true">*</strong> são obrigatórios.</p>
          <label><span>Nome do contato <strong className="cisne-crm-required" aria-hidden="true">*</strong></span>
            <input name="contactName" autoFocus autoComplete="name" required minLength={2} maxLength={120}
              value={leadDraft.contactName} aria-invalid={Boolean(duplicateLead)}
              aria-describedby={duplicateLead?'cisne-crm-duplicate-warning':undefined}
              onChange={e=>setLeadDraft(prev=>({...prev,contactName:e.target.value}))}/>
          </label>
          <label><span>Empresa <strong className="cisne-crm-required" aria-hidden="true">*</strong></span>
            <input name="companyName" autoComplete="organization" required minLength={2} maxLength={160}
              value={leadDraft.companyName} aria-invalid={Boolean(duplicateLead)}
              aria-describedby={duplicateLead?'cisne-crm-duplicate-warning':undefined}
              onChange={e=>setLeadDraft(prev=>({...prev,companyName:e.target.value}))}/>
          </label>
          <label><span>E-mail <small className="cisne-crm-optional">(opcional)</small></span>
            <input name="contactEmail" type="email" autoComplete="email" maxLength={254}
              value={leadDraft.contactEmail}
              aria-describedby={matchingEmailLead?'cisne-crm-email-warning':undefined}
              onChange={e=>setLeadDraft(prev=>({...prev,contactEmail:e.target.value}))}/>
          </label>
          {duplicateLead&&<p id="cisne-crm-duplicate-warning" className="cisne-crm-duplicate" role="alert">
            Este contato já está cadastrado para <strong>{duplicateLead.companyName}</strong>.
            Consulte o registro existente antes de criar outro lead.
          </p>}
          {matchingEmailLead&&<p id="cisne-crm-email-warning" className="cisne-crm-duplicate" role="status">
            O e-mail já aparece no lead de <strong>{matchingEmailLead.companyName}</strong>.
            Confirme se é um contato diferente.
          </p>}
          <label>Origem<select name="source" defaultValue="manual" required>
            <option value="manual">Cadastro manual</option><option value="referral">Indicação</option>
            <option value="web">Site</option><option value="event">Evento</option>
          </select></label>
          <p className="cisne-crm-form-hint">A verificação de duplicidade considera somente os leads carregados nesta página.</p>
          <footer><button type="button" className="secondary" disabled={sending} onClick={resetForms}>Cancelar</button>
            <button className="primary" disabled={sending||Boolean(duplicateLead)||Boolean(error)||!snapshot}>
              {sending?'Salvando…':'Registrar lead'}
            </button></footer>
        </form>}
        {qualifyLead&&<form onSubmit={e=>void submitQualification(e)}>
          <p>{qualifyLead.contactName} · {qualifyLead.companyName}</p>
          <label>Resultado<select name="outcome" defaultValue="qualified">
            <option value="qualified">Qualificado</option><option value="disqualified">Descartado</option>
          </select></label>
          <label>Pesquisar cliente ERP<input aria-label="Pesquisar clientes para qualificação" value={clientQuery} onChange={e=>{invalidateList();setClientQuery(e.target.value);setClientPage(1);}}/></label>
           <label>Vincular a cliente existente (opcional)<select value={qualifyClient} onChange={e=>setQualifyClient(e.target.value)}>
            <option value="">Ainda não vincular</option>
            {snapshot?.clients.map(c=><option key={c.id} value={c.id}>{c.legalName}</option>)}
          </select></label>
          {clientPager}<p className="muted">O vínculo é validado pelo servidor e não cria um cliente duplicado.</p>
          <footer><button type="button" className="secondary" onClick={resetForms}>Cancelar</button>
            <button className="primary" disabled={sending}>{sending?'Registrando…':'Confirmar'}</button></footer>
        </form>}
        {linkClientLead&&<form onSubmit={e=>void submitClientLink(e)}>
          <p>{linkClientLead.companyName} · {linkClientLead.contactName}</p>
          <label>Pesquisar cliente ERP<input aria-label="Pesquisar clientes para vincular" value={clientQuery} onChange={e=>{invalidateList();setClientQuery(e.target.value);setClientPage(1);}}/></label>
           <label>Cliente ativo<select name="clientId" defaultValue="" required>
            <option value="" disabled>Selecione um cliente</option>
            {snapshot?.clients.map(c=><option key={c.id} value={c.id}>{c.legalName}</option>)}
          </select></label>
          {clientPager}<p className="muted">O vínculo será registrado no lead e nas oportunidades ainda sem cliente, com controle de versão e histórico de comando.</p>
          <footer><button type="button" className="secondary" onClick={resetForms}>Cancelar</button>
            <button className="primary" disabled={sending||!snapshot?.clients.length}>{sending?'Registrando…':'Vincular cliente'}</button></footer>
        </form>}
        {proposalOpportunity&&<form onSubmit={e=>void submitDraftProposal(e)}>
          <p><strong>{proposalOpportunity.title}</strong></p>
          <p className="muted">Valor estimado: {money(proposalOpportunity.amountCents)}. A conversão cria somente um rascunho; não registra aceite nem cria ordem de serviço.</p>
          <label>Escopo dos serviços<textarea name="scope" required minLength={3} maxLength={4000}
            rows={5} placeholder="Descreva os serviços da proposta a revisar."/></label>
          <label>Validade da proposta<input name="validUntil" type="date" required aria-describedby="crm-proposal-date-help"/></label>
          <small id="crm-proposal-date-help" className="muted">Selecione a data no calendário. A validade não pode estar no passado.</small>
          <p className="muted">Requer cliente ativo vinculado. Cada oportunidade admite uma proposta nesta etapa.</p>
          <footer><button type="button" className="secondary" disabled={sending} onClick={resetForms}>Cancelar</button>
            <button className="primary" disabled={sending}>{sending?'Registrando…':'Criar rascunho'}</button></footer>
        </form>}
        {opportunityLead&&<form onSubmit={e=>void submitOpportunity(e)}>
          <p>Lead de origem: {opportunityLead.companyName}</p>
          <label>Oportunidade<input name="title" required minLength={3} maxLength={160}
            defaultValue={'Negociação · '+opportunityLead.companyName}/></label>
          <label>Valor estimado (R$)<input name="amount" inputMode="decimal"
            placeholder="1250,50" pattern="[0-9]{1,10}([,.][0-9]{1,2})?" required/></label>
          <footer><button type="button" className="secondary" onClick={resetForms}>Cancelar</button>
            <button className="primary" disabled={sending}>{sending?'Registrando…':'Criar oportunidade'}</button></footer>
        </form>}
      </section>
    </div>}
  </section>;
}

export default function EnterpriseCRMWorkspace(props: Parameters<typeof CRMWorkspace>[0]) {
 return <CRMWorkspace {...props}/>;
}
