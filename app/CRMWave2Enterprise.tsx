'use client';
import {useState} from 'react';
import type {FormEvent,CSSProperties} from 'react';

type Panel='integrity'|'qualification'|'quality'|'performance';
type Rec=Record<string,unknown>;
const routes:Record<Panel,string>={
 integrity:'/api/crm/tier1/state-assurance',
 qualification:'/api/crm/tier1/lead-qualification',
 quality:'/api/crm/tier1/customer-quality',
 performance:'/api/crm/tier1/performance',
};
const labels:Record<Panel,string>={
 integrity:'Integridade do funil',qualification:'Qualificação avançada',quality:'Qualidade cadastral',performance:'Gestão e riscos',
};
function obj(value:unknown):Rec{return value&&typeof value==='object'&&!Array.isArray(value)?value as Rec:{};}
function rows(value:unknown):Rec[]{return Array.isArray(value)?value.map(obj):[];}
function label(x:unknown){return x===null||x===undefined?'':String(x);}
function cash(value:unknown,scale=100){const amount=Number(value??0);return Number.isFinite(amount)?new Intl.NumberFormat('pt-BR',{style:'currency',currency:'BRL'}).format(amount/scale):'—';}
function dateInput(value:unknown){if(!value)return '';const d=new Date(String(value));if(Number.isNaN(d.getTime()))return '';const t=new Date(d.getTime()-d.getTimezoneOffset()*60000).toISOString();return t.slice(0,16);}
const line:CSSProperties={display:'flex',gap:10,alignItems:'center',flexWrap:'wrap',marginBlock:8};
const table:CSSProperties={width:'100%',borderCollapse:'separate',borderSpacing:'0 8px',fontSize:13};
const field:CSSProperties={padding:8,borderRadius:7,border:'1px solid #64748b66',background:'var(--surface,transparent)',color:'inherit',minWidth:180};
const cell:CSSProperties={padding:'9px 10px',borderBlock:'1px solid #64748b44'};
export default function CRMWave2Enterprise(){
 const [opened,setOpened]=useState(false);
 const [tab,setTab]=useState<Panel>('integrity');
 const [data,setData]=useState<Partial<Record<Panel,Rec>>>({});
 const [loading,setLoading]=useState(false),[saving,setSaving]=useState(false);
 const [notice,setNotice]=useState(''),[error,setError]=useState('');
 const [leadId,setLeadId]=useState(''),[candidateId,setCandidateId]=useState(''),[reason,setReason]=useState('');
 async function load(target:Panel){
  setLoading(true);setError('');
  try{
   const result=await fetch(routes[target],{cache:'no-store',credentials:'same-origin'});
   const body=obj(await result.json());
   if(!result.ok)throw Error(label(body.error)||'A consulta empresarial não foi concluída.');
   setData(old=>({...old,[target]:body}));
   if(target==='qualification')setLeadId(old=>old||label(rows(body.leads)[0]?.id));
   if(target==='quality')setCandidateId(old=>old||(rows(body.candidates)[0]?label(rows(body.candidates)[0].clientAId)+'|'+label(rows(body.candidates)[0].clientBId):''));
  }catch(e){setError(e instanceof Error?e.message:'Não foi possível consultar os dados.');}
  finally{setLoading(false);}
 }
 function switchTab(target:Panel){setTab(target);void load(target);}
 async function send(target:Panel,payload:Rec){
  setSaving(true);setNotice('');setError('');
  try{
   const response=await fetch(routes[target],{method:'POST',credentials:'same-origin',headers:{'content-type':'application/json'},body:JSON.stringify({key:crypto.randomUUID(),...payload})});
   const body=obj(await response.json());
   if(!response.ok)throw Error(label(body.error)||'Operação não autorizada.');
   setNotice('Comando confirmado e persistido. Identificador: '+label(obj(body.result).id||obj(body.result).opportunityId||obj(body.result).leadId));
   await load(target);
  }catch(e){setError(e instanceof Error?e.message:'Falha de persistência.');}
  finally{setSaving(false);}
 }
 const integrity=obj(data.integrity),qualification=obj(data.qualification),quality=obj(data.quality),performance=obj(data.performance);
 const lead=rows(qualification.leads).find(x=>label(x.id)===leadId);
 const candidate=rows(quality.candidates).find(x=>label(x.clientAId)+'|'+label(x.clientBId)===candidateId);
 const individual=integrity.individualSessionRequiredForRepair!==true;
 async function saveLead(e:FormEvent<HTMLFormElement>){
  e.preventDefault();if(!lead)return;
  const form=new FormData(e.currentTarget);
  const v=(name:string)=>String(form.get(name)??'').trim();
  const nullable=(name:string)=>v(name)||null;
  const dt=(name:string)=>{const x=v(name);return x?new Date(x).toISOString():null;};
  const numeric=(name:string)=>{const x=v(name);return x===''?null:Number(x);};
  const profile={
   contactPhone:nullable('contactPhone'),jobTitle:nullable('jobTitle'),sellerActorId:nullable('sellerActorId'),
   teamId:nullable('teamId'),territoryId:nullable('territoryId'),segment:nullable('segment'),
   companySize:nullable('companySize'),potentialCents:numeric('potentialCents'),leadScore:numeric('leadScore'),
   temperature:v('temperature'),consentStatus:v('consentStatus'),consentBasis:nullable('consentBasis'),
   sourceDetail:nullable('sourceDetail'),campaign:nullable('campaign'),productInterest:nullable('productInterest'),
   nextActionAt:dt('nextActionAt'),slaDueAt:dt('slaDueAt'),
  };
  await send('qualification',{action:'upsertProfile',leadId,expectedVersion:Number(lead.profileVersion??0),profile});
 }
 return <section aria-label="Superlote CRM — Integridade e Qualidade" style={{marginBlock:18,padding:16,border:'1px solid #64748b55',borderRadius:14}}>
  <div style={{...line,justifyContent:'space-between'}}>
   <div><strong>Governança transversal CRM → ERP</strong><p style={{margin:'4px 0',fontSize:13}}>Estados sincronizados por documentos, cadastro qualificado, qualidade de dados e indicadores verificáveis.</p></div>
   <button className="secondary" onClick={()=>{setOpened(!opened);if(!opened)void load(tab);}}>{opened?'Fechar governança':'Abrir governança avançada'}</button>
  </div>
  {opened&&<div>
   <nav style={line} aria-label="Frentes de governança CRM">{(Object.keys(labels) as Panel[]).map(k=><button key={k} className={tab===k?'primary':'secondary'} onClick={()=>switchTab(k)} aria-pressed={tab===k}>{labels[k]}</button>)}</nav>
   {loading&&<p role="status">Consultando dados reais do PostgreSQL...</p>}
   {error&&<p role="alert" style={{color:'#c2410c'}}>{error}</p>}
   {notice&&<p role="status">{notice}</p>}
   {tab==='integrity'&&<div>
    <h3>Confronto automático entre estágios comerciais e documentos</h3>
    <p>O estágio indicado pelos documentos é calculado a partir de propostas aceitas, PO, contratos, OS e faturas. Registros históricos divergentes aparecem como exceções auditáveis, sem correção silenciosa.</p>
    <p><strong>Inconsistências encontradas: {label(integrity.driftCount||0)}</strong>. {individual?'Correções exigem justificativa e versão atual.':'Correções históricas bloqueadas: habilite sessão individual na homologação.'}</p>
    <div style={{overflowX:'auto'}}><table style={table}><thead><tr>{['Oportunidade','Estágio CRM','Estado comprovado','PO / contratos / faturas','Faturamento / recebimento','Pendências'].map(x=><th style={cell} key={x}>{x}</th>)}</tr></thead><tbody>
    {rows(integrity.opportunities).map(x=><tr key={label(x.id)}>
     <td style={cell}><strong>{label(x.title)}</strong><div style={{fontSize:11}}>{label(x.id).slice(0,8)}</div></td>
     <td style={cell}>{label(x.stage)} {x.drift===true?'⚠':''}</td>
     <td style={cell}>{label(x.verifiedStage)||'Sem evidência suficiente'}</td>
     <td style={cell}>{label(x.activePos||0)} / {label(x.liveContracts||0)} / {label(x.invoiceCount||0)}</td>
     <td style={cell}>{cash(x.invoicedScaled,10000)} / {cash(x.receiptsScaled,10000)}<div><small>Saldo: {cash(x.openReceivableScaled,10000)}</small></div></td>
     <td style={cell}><small>{Array.isArray(x.blockers)?x.blockers.join(', ')||'Nenhuma apurada':'—'}</small></td>
    </tr>)}</tbody></table></div>
    <div style={line}><input value={reason} onChange={e=>setReason(e.target.value)} style={{...field,flex:1}} placeholder="Justificativa auditável da reconciliação (mín. 12 caracteres)" aria-label="Motivo da reconciliação"/></div>
    {rows(integrity.opportunities).filter(x=>x.drift===true).map(x=><div key={label(x.id)} style={line}>
      <span>{label(x.title)}: {label(x.stage)} → {label(x.verifiedStage)}</span>
      <button className="secondary" disabled={!individual||saving||reason.trim().length<12} onClick={()=>void send('integrity',{action:'reconcileStage',opportunityId:x.id,expectedVersion:x.rowVersion,reason:reason.trim()})}>Reconciliar com prova e auditoria</button>
    </div>)}
    <h3>Eventos de alteração automática</h3>{rows(integrity.events).slice(0,12).map(e=><p key={label(e.id)}><small>{label(e.priorStage)} → {label(e.nextStage)} · origem: {label(e.originTable)} · {label(e.recordedAt)}</small></p>)}
    <p><small>Recebíveis, conciliação e contabilidade não são presumidos concluídos. O fechamento de período continua sujeito às regras próprias da gestão financeira.</small></p>
   </div>}
   {tab==='qualification'&&<div>
    <h3>Qualificação operacional e LGPD</h3>
    <div style={line}><label>Lead <select value={leadId} onChange={e=>setLeadId(e.target.value)} style={field}>{rows(qualification.leads).map(x=><option key={label(x.id)} value={label(x.id)}>{label(x.contactName)} · {label(x.companyName)}</option>)}</select></label><small>SLA vencido: {label(qualification.overdueSla||0)}</small></div>
    {lead&&<form key={leadId+'-'+label(lead.profileVersion)} onSubmit={e=>void saveLead(e)} style={{display:'grid',gridTemplateColumns:'repeat(auto-fit,minmax(190px,1fr))',gap:10}}>
     {([
       ['contactPhone','Telefone','tel'],['jobTitle','Cargo','text'],['segment','Segmento','text'],
       ['potentialCents','Potencial (centavos)','number'],['leadScore','Score (0–100)','number'],
       ['sellerActorId','ID vendedor autenticado','text'],['teamId','ID equipe','text'],['territoryId','ID território','text'],
       ['sourceDetail','Origem detalhada','text'],['campaign','Campanha','text'],['productInterest','Interesse','text'],
       ['consentBasis','Base/registro do consentimento','text'],
     ] as const).map(([k,l,t])=><label key={k} style={{display:'grid',gap:4,fontSize:12}}>{l}<input name={k} type={t} defaultValue={label(lead[k])} style={{...field,minWidth:0,width:'100%'}}/></label>)}
     {([
       ['companySize','Porte',[['','Não informado'],['micro','Micro'],['small','Pequeno'],['medium','Médio'],['large','Grande'],['unknown','Desconhecido']]],
       ['temperature','Temperatura',[['unrated','Sem avaliação'],['cold','Frio'],['warm','Morno'],['hot','Quente']]],
       ['consentStatus','LGPD',[['not_recorded','Não registrado'],['granted','Consentimento registrado'],['refused','Recusado'],['revoked','Revogado']]],
     ] as const).map(([k,l,options])=><label key={k} style={{display:'grid',gap:4,fontSize:12}}>{l}<select name={k} defaultValue={label(lead[k])|| (k==='temperature'?'unrated':k==='consentStatus'?'not_recorded':'')} style={{...field,width:'100%',minWidth:0}}>{options.map(([v,t])=><option key={v} value={v}>{t}</option>)}</select></label>)}
     <label style={{display:'grid',gap:4,fontSize:12}}>Próxima atividade<input style={field} type="datetime-local" name="nextActionAt" defaultValue={dateInput(lead.nextActionAt)}/></label>
     <label style={{display:'grid',gap:4,fontSize:12}}>Prazo SLA<input style={field} type="datetime-local" name="slaDueAt" defaultValue={dateInput(lead.slaDueAt)}/></label>
     <div style={{alignSelf:'end'}}><button className="secondary" type="submit" disabled={saving}>Salvar perfil com controle de versão</button></div>
    </form>}
   </div>}
   {tab==='quality'&&<div>
    <h3>Deduplicação assistida e saneamento cadastral</h3>
    <p>A lista detecta indícios por documento, e-mail ou nome legal idênticos. Nenhum cliente é apagado ou mesclado automaticamente; contratos, OS e lançamentos permanecem preservados.</p>
    <p><strong>{rows(quality.candidates).length}</strong> pares potenciais · <strong>{rows(quality.missingClientDocuments).length}</strong> cadastros sem documento (lista limitada) · <strong>{rows(quality.unusualProposalValidity).length}</strong> propostas com validade a partir de 2090.</p>
    <div style={{overflowX:'auto'}}><table style={table}><thead><tr><th style={cell}>Cliente A</th><th style={cell}>Cliente B</th><th style={cell}>Base</th><th style={cell}>Revisão</th></tr></thead><tbody>{rows(quality.candidates).map(x=><tr key={label(x.clientAId)+label(x.clientBId)}><td style={cell}>{label(x.nameA)}</td><td style={cell}>{label(x.nameB)}</td><td style={cell}>{label(x.matchBasis)}</td><td style={cell}>{label(x.latestReview)||'Aguardando'}</td></tr>)}</tbody></table></div>
    {candidate&&<form onSubmit={e=>{e.preventDefault();const f=new FormData(e.currentTarget);void send('quality',{action:'reviewCandidate',id:crypto.randomUUID(),clientAId:candidate.clientAId,clientBId:candidate.clientBId,decision:String(f.get('decision')),reason:String(f.get('reason')??'')});}} style={line}>
     <select style={field} value={candidateId} onChange={e=>setCandidateId(e.target.value)} aria-label="Selecionar par de clientes">{rows(quality.candidates).map(x=><option key={label(x.clientAId)+label(x.clientBId)} value={label(x.clientAId)+'|'+label(x.clientBId)}>{label(x.nameA)} / {label(x.nameB)}</option>)}</select>
     <select name="decision" style={field} defaultValue="needs_research" aria-label="Decisão de duplicidade"><option value="needs_research">Investigar</option><option value="different_entities">Entidades distintas</option><option value="same_entity">Mesma entidade (exige login individual)</option></select>
     <input name="reason" required minLength={8} maxLength={1000} placeholder="Justificativa da revisão" style={{...field,flex:1}}/>
     <button className="secondary" disabled={saving}>Registrar decisão imutável</button>
    </form>}
    <h4>Sem documento obrigatório</h4><p>{rows(quality.missingClientDocuments).slice(0,15).map(x=>label(x.legalName)).join('; ')||'Nenhum na amostra.'}</p>
   </div>}
   {tab==='performance'&&<div>
    <h3>Análise de funil, perdas, SLA e oportunidades em risco</h3>
    <div style={line}><strong>Taxa de ganho sobre oportunidades encerradas: {performance.wonRateClosedPercent===null?'Não calculável':label(performance.wonRateClosedPercent)+'%'}</strong> · <strong>Follow-ups atrasados: {label(obj(performance.activity).overdue||0)}</strong></div>
    <div style={{overflowX:'auto'}}><table style={table}><thead><tr><th style={cell}>Estágio</th><th style={cell}>Quantidade</th><th style={cell}>Valor</th><th style={cell}>Valor ponderado</th></tr></thead><tbody>{rows(performance.funnel).map(x=><tr key={label(x.stage)}><td style={cell}>{label(x.stage)}</td><td style={cell}>{label(x.count)}</td><td style={cell}>{cash(x.valueCents)}</td><td style={cell}>{cash(x.weightedCents)}</td></tr>)}</tbody></table></div>
    <h4>Oportunidades em risco</h4>{rows(performance.risks).filter(x=>rows(x.riskSignals).length>0||Array.isArray(x.riskSignals)&&x.riskSignals.length>0).slice(0,20).map(x=><p key={label(x.id)}>{label(x.title)} · {label(x.daysSinceStageUpdate)} dias · {(x.riskSignals as string[]).join(', ')}</p>)}
    <h4>Conversão por origem</h4>{rows(performance.byLeadSource).map(x=><p key={label(x.source)}>{label(x.source)}: {label(x.opportunities)} oportunidades, {label(x.won)} ganhas, {label(x.lost)} perdidas</p>)}
    <h4>NextCRM — cobertura de vínculos</h4><p>{label(obj(performance.nextcrmMapping).verified||0)} vínculos verificados · {label(obj(performance.nextcrmMapping).pending||0)} pendentes. O vínculo não equivale à sincronização bidirecional.</p>
   </div>}
  </div>}
 </section>;
}
