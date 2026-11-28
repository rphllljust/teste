'use client';

import { useCallback, useEffect, useState } from 'react';
import type { FormEvent } from 'react';

type Opportunity = {id:string;title:string;stage:string;rowVersion:number;amountCents:string;clientId:string|null};
type Lead = {id:string;contactName:string;companyName:string};
type View='engagement'|'revenue'|'governance'|'dossier';
type ApiResult={error?:string;code?:string;result?:Record<string,unknown>;[key:string]:unknown};
type Data={engagement:ApiResult|null;revenue:ApiResult|null;governance:ApiResult|null;dossier:ApiResult|null};
const endpoints:Record<View,string>={
 engagement:'/api/crm/tier1/engagement',
 revenue:'/api/crm/tier1/revenue',
 governance:'/api/crm/tier1/governance',
 dossier:'/api/crm/tier1/dossier',
};
const titles:Record<View,string>={engagement:'Atividades e agenda',revenue:'Forecast e metas',governance:'Catálogo e aprovações',dossier:'Integração operacional'};
const array=(x:unknown)=>Array.isArray(x)?x as Array<Record<string,unknown>>:[];
const field=(x:Record<string,unknown>,key:string)=>String(x[key]??'');
const value=(e:FormData,name:string)=>String(e.get(name)??'').trim();
function cents(text:string){
 const n=text.replace(/\./g,'').replace(',','.');
 if(!/^\d{1,11}(?:\.\d{1,2})?$/.test(n))throw Error('Informe reais positivos, ex.: 1250,50');
 const [whole,decimal='']=n.split('.');
 const number=Number(whole)*100+Number((decimal+'00').slice(0,2));
 if(!Number.isSafeInteger(number)||number<0)throw Error('Valor monetário inválido.');
 return number;
}
function money(centsValue:unknown){
 return new Intl.NumberFormat('pt-BR',{style:'currency',currency:'BRL'}).format(Number(centsValue??0)/100);
}
function origin(op:string,lead:string){return {opportunityId:op||null,leadId:op?null:lead||null};}
const textStyle={display:'grid',gap:10} as const;
const fieldStyle={minWidth:170,display:'grid',gap:4} as const;
const h3Style={margin:'14px 0 4px'} as const;
const gridStyle={display:'flex',gap:12,flexWrap:'wrap',alignItems:'end'} as const;
const tableStyle={overflowX:'auto',width:'100%'} as const;

export default function CRMTier1Enterprise({opportunities,leads}:{opportunities:Opportunity[];leads:Lead[]}){
 const [view,setView]=useState<View>('engagement');
 const [selection,setSelection]=useState('');
 const [lead,setLead]=useState('');
 const [data,setData]=useState<Data>({engagement:null,revenue:null,governance:null,dossier:null});
 const [busy,setBusy]=useState(false);
 const [message,setMessage]=useState('');
 const [error,setError]=useState('');
 const [refresh,setRefresh]=useState(0);
 const [liveVerify,setLiveVerify]=useState(false);
 const [open,setOpen]=useState(false);
 const selected=opportunities.find(o=>o.id===selection);
 const current=data[view];
 const load=useCallback(async (name:View,id:string,live:boolean)=>{
  const url=endpoints[name]+(name==='dossier'?(id?'?opportunityId='+encodeURIComponent(id)+(live?'&verifyNextcrm=true':''):'?opportunityId=missing'):'');
  const response=await fetch(url,{cache:'no-store',credentials:'same-origin'});
  const body=await response.json() as ApiResult;
  if(!response.ok)throw Error(body.error??'Consulta indisponível.');
  setData(old=>({...old,[name]:body}));
 },[]);
 useEffect(()=>{
  if(!open || (view==='dossier'&&!selection))return;
  let ignore=false;
  const url=endpoints[view]+(view==='dossier'?'?opportunityId='+encodeURIComponent(selection)+(liveVerify?'&verifyNextcrm=true':''):'');
  void fetch(url,{cache:'no-store',credentials:'same-origin'}).then(async r=>{
   const body=await r.json() as ApiResult;
   if(!r.ok)throw Error(body.error??'Consulta indisponível.');
   if(!ignore){setData(d=>({...d,[view]:body}));setError('');}
  }).catch(e=>{if(!ignore)setError(e instanceof Error?e.message:'Erro na consulta.');});
  return ()=>{ignore=true;};
 },[open,view,selection,liveVerify,refresh]);
 async function command(name:Exclude<View,'dossier'>|'dossier',body:Record<string,unknown>){
  setBusy(true);setError('');setMessage('');
  try{
   const res=await fetch(endpoints[name],{method:'POST',headers:{'Content-Type':'application/json'},credentials:'same-origin',body:JSON.stringify({key:crypto.randomUUID(),...body})});
   const response=await res.json() as ApiResult;
   if(!res.ok)throw Error((response.error??'Operação recusada.')+(response.code?' ['+response.code+']':''));
   setMessage('Comando registrado. '+field(response.result??{},'state'));
   setRefresh(x=>x+1);
  }catch(e){setError(e instanceof Error?e.message:'Operação não concluída.');}
  finally{setBusy(false);}
 }
 function submit(name:View,action:string,transform:(f:FormData)=>Record<string,unknown>){
  return (e:FormEvent<HTMLFormElement>)=>{
   e.preventDefault();
   try{void command(name,{action,...transform(new FormData(e.currentTarget))});}
   catch(err){setError(err instanceof Error?err.message:'Formulário inválido.');}
  };
 }
 const noOrigin=!selection&&!lead;
 const selectedOrigin=origin(selection,lead);
 function button(name:string){return <button type="submit" className="secondary" disabled={busy}>{name}</button>;}
 function input(name:string,label:string,opts:{type?:string;required?:boolean;defaultValue?:string;min?:number;max?:number}={}){
  return <label style={fieldStyle}>{label}<input name={name} type={opts.type??'text'} required={opts.required??true} defaultValue={opts.defaultValue} min={opts.min} max={opts.max}/></label>;
 }
 function select(name:string,label:string,choices:Array<[string,string]>,required=true){
  return <label style={fieldStyle}>{label}<select name={name} required={required}>{choices.map(([id,label])=><option key={id} value={id}>{label}</option>)}</select></label>;
 }
 const all=array(current?.activities),followups=array(current?.followups),journal=array(current?.communications);
 const revenueOpportunities=array(current?.opportunities),offers=array(current?.offers),quoteLines=array(current?.lines),revisions=array(current?.revisions);
 return <section aria-label="CRM Tier 1 — operações empresariais" style={{border:'1px solid var(--border, #64748b55)',borderRadius:12,padding:16,marginBlock:16}}>
  <div style={{...gridStyle,justifyContent:'space-between'}}>
   <div><strong>Operações comerciais empresariais</strong><p style={{margin:'4px 0'}}>Atividades, previsões, preços, governança e rastreabilidade — dados reais do PostgreSQL.</p></div>
   <button className="secondary" type="button" onClick={()=>setOpen(v=>!v)} aria-expanded={open}>{open?'Recolher painel':'Abrir operações Tier 1'}</button>
  </div>
  {open&&<div style={textStyle}>
   <div role="tablist" aria-label="Processos comerciais" style={gridStyle}>
    {(Object.keys(titles) as View[]).map(name=><button key={name} type="button" role="tab" aria-selected={view===name} onClick={()=>{setView(name);setError('');setMessage('');}} className={view===name?'primary':'secondary'}>{titles[name]}</button>)}
    <button className="secondary" type="button" onClick={()=>setRefresh(x=>x+1)}>Atualizar dados</button>
   </div>
   <div style={gridStyle}>
    <label style={fieldStyle}>Oportunidade
     <select value={selection} onChange={e=>{setSelection(e.target.value);setLead('');}}>
      <option value="">Selecionar oportunidade</option>
      {opportunities.map(o=><option key={o.id} value={o.id}>{o.title} · {o.stage}</option>)}
     </select>
    </label>
    {view==='engagement'&&<label style={fieldStyle}>Ou lead (sem oportunidade)
     <select value={lead} onChange={e=>{setLead(e.target.value);setSelection('');}}>
      <option value="">Selecionar lead</option>
      {leads.map(l=><option key={l.id} value={l.id}>{l.companyName} · {l.contactName}</option>)}
     </select>
    </label>}
   </div>
   {error&&<p role="alert" style={{color:'var(--color-danger,#c2410c)'}}>{error}</p>}
   {message&&<p role="status">{message}</p>}
   {view==='engagement'&&<div role="tabpanel" style={textStyle}>
    <h3 style={h3Style}>Atividades, agenda e follow-up</h3>
    <p>Registros individuais associados a oportunidade ou lead; notificações na fila interna. Não há envio automático de e-mail externo.</p>
    <form style={gridStyle} onSubmit={submit('engagement','createActivity',f=>({
     id:crypto.randomUUID(),origin:selectedOrigin,kind:value(f,'kind'),title:value(f,'title'),
     description:value(f,'description'),priority:value(f,'priority'),
     dueAt:value(f,'dueAt')?new Date(value(f,'dueAt')).toISOString():null,
     startsAt:value(f,'startsAt')?new Date(value(f,'startsAt')).toISOString():null,
     endsAt:value(f,'endsAt')?new Date(value(f,'endsAt')).toISOString():null,timezone:'America/Sao_Paulo'
    }))}>
     {select('kind','Tipo',[['task','Tarefa'],['call','Ligação'],['meeting','Reunião'],['followup','Follow-up']])}
     {input('title','Título da atividade')}
     {input('description','Descrição',{required:false})}
     {select('priority','Prioridade',[['normal','Normal'],['low','Baixa'],['high','Alta']])}
     {input('dueAt','Prazo',{type:'datetime-local',required:false})}
     {input('startsAt','Início da agenda',{type:'datetime-local',required:false})}
     {input('endsAt','Fim da agenda',{type:'datetime-local',required:false})}
     <button className="secondary" type="submit" disabled={busy||noOrigin}>Registrar atividade</button>
    </form>
    <h3 style={h3Style}>Registrar comunicação</h3>
    <form style={gridStyle} onSubmit={submit('engagement','recordCommunication',f=>({
     id:crypto.randomUUID(),origin:selectedOrigin,activityId:null,channel:value(f,'channel'),direction:value(f,'direction'),
     subject:value(f,'subject'),body:value(f,'body'),occurredAt:new Date().toISOString()
    }))}>
     {select('channel','Canal',[['note','Nota'],['email','E-mail'],['phone','Ligação'],['meeting','Reunião'],['message','Mensagem']])}
     {select('direction','Direção',[['internal','Interna'],['incoming','Recebida'],['outgoing','Enviada']])}
     {input('subject','Assunto')}
     {input('body','Conteúdo')}
     <button className="secondary" type="submit" disabled={busy||noOrigin}>Gravar no histórico</button>
    </form>
    <h3 style={h3Style}>Agenda e pendências reais</h3>
    <div style={tableStyle}><table><thead><tr><th>Atividade</th><th>Tipo</th><th>Prazo</th><th>Estado</th><th>Ação</th></tr></thead><tbody>
     {all.map(a=><tr key={field(a,'id')}><td>{field(a,'title')}</td><td>{field(a,'kind')}</td><td>{a.dueAt?new Date(field(a,'dueAt')).toLocaleString('pt-BR'):'—'}</td><td>{field(a,'status')}</td><td>{a.status==='open'&&<button className="secondary" disabled={busy} onClick={()=>void command('engagement',{action:'finishActivity',id:a.id,expectedVersion:a.rowVersion,outcome:'completed',note:'Concluída pelo operador'})}>Concluir</button>}</td></tr>)}
     {!all.length&&<tr><td colSpan={5}>Nenhuma atividade registrada.</td></tr>}
    </tbody></table></div>
    <div style={tableStyle}><table><thead><tr><th>Follow-up</th><th>Vencimento</th><th>Estado</th><th>Ação</th></tr></thead><tbody>
     {followups.map(f=><tr key={field(f,'id')}><td>{field(f,'title')}</td><td>{f.dueAt?new Date(field(f,'dueAt')).toLocaleString('pt-BR'):'—'}</td><td>{f.overdue?'Vencido':field(f,'state')}</td><td>{f.state==='scheduled'&&<button className="secondary" disabled={busy} onClick={()=>void command('engagement',{action:'finishFollowup',id:f.id})}>Baixar</button>}</td></tr>)}
    </tbody></table></div>
    <h3 style={h3Style}>Histórico de contatos</h3>
    {journal.map(j=><p key={field(j,'id')}><strong>{field(j,'subject')}</strong> · {field(j,'channel')} · {field(j,'direction')} · {field(j,'body')}</p>)}
   </div>}
   {view==='revenue'&&<div role="tabpanel" style={textStyle}>
    <h3 style={h3Style}>Forecast ponderado</h3><p>Forecast baseado em dados persistidos e etapas comerciais; comissões são apenas projeções, não valores a pagar.</p>
    <div style={tableStyle}><table><thead><tr><th>Etapa</th><th>Negócios</th><th>Total</th><th>Ponderado</th></tr></thead><tbody>
     {array(current?.pipeline).map(p=><tr key={field(p,'stage')}><td>{field(p,'stage')}</td><td>{field(p,'deals')}</td><td>{money(p.amountCents)}</td><td>{money(p.weightedCents)}</td></tr>)}
    </tbody></table></div>
    <div style={tableStyle}><table><thead><tr><th>Mês previsto</th><th>Oportunidades</th><th>Receita ponderada</th></tr></thead><tbody>
     {array(current?.monthly).map(m=><tr key={field(m,'month')}><td>{field(m,'month')}</td><td>{field(m,'deals')}</td><td>{money(m.weightedCents)}</td></tr>)}
    </tbody></table></div>
    <form style={gridStyle} onSubmit={submit('revenue','setForecast',f=>({
     opportunityId:selection,expectedVersion:selected?.rowVersion,probabilityBp:Number(value(f,'probability'))*100,
     expectedCloseOn:value(f,'expectedCloseOn')
    }))}>
     {input('probability','Probabilidade %',{type:'number',min:0,max:100})}
     {input('expectedCloseOn','Fechamento estimado',{type:'date'})}
     <button className="secondary" type="submit" disabled={busy||!selected||['lost','won'].includes(selected.stage)}>Atualizar previsão</button>
    </form>
    <h3 style={h3Style}>Encerrar com motivo de perda</h3>
    <form style={gridStyle} onSubmit={submit('revenue','closeLost',f=>({
     opportunityId:selection,expectedVersion:selected?.rowVersion,reasonCode:value(f,'reasonCode'),
     explanation:value(f,'explanation')
    }))}>
     {select('reasonCode','Motivo',array(current?.lossReasons).map(x=>[field(x,'code'),field(x,'label')]))}
     {input('explanation','Justificativa',{required:false})}
     <button className="secondary" type="submit" disabled={busy||!selected||['lost','won'].includes(selected.stage)}>Registrar perda</button>
    </form>
    <h3 style={h3Style}>Metas e remuneração variável</h3>
    <form style={gridStyle} onSubmit={submit('revenue','createDimension',f=>({id:crypto.randomUUID(),kind:value(f,'kind'),label:value(f,'label')}))}>
     {select('kind','Dimensão',[['team','Equipe'],['territory','Território']])}{input('label','Nome da dimensão')}
     {button('Criar equipe/território')}
    </form>
    <form style={gridStyle} onSubmit={submit('revenue','setTarget',f=>({
     id:crypto.randomUUID(),scope:value(f,'scope'),dimensionId:value(f,'dimensionId')||null,
     periodStart:value(f,'period')+'-01',targetCents:cents(value(f,'target'))
    }))}>
     {select('scope','Escopo',[['seller','Vendedor autenticado'],['team','Equipe'],['territory','Território']])}
     {select('dimensionId','Equipe/território',[['','— Selecione para equipe ou território —'],...array(current?.dimensions).map(x=>[field(x,'id'),field(x,'label')])],false)}
     {input('period','Mês da meta',{type:'month'})}{input('target','Meta (R$)')}{button('Definir meta')}
    </form>
    <form style={gridStyle} onSubmit={submit('revenue','setCommissionPolicy',f=>({
     id:crypto.randomUUID(),title:value(f,'title'),rateBp:Number(value(f,'rate'))*100,
     validFrom:value(f,'validFrom'),validUntil:value(f,'validUntil')||null
    }))}>
     {input('title','Política de comissão')}{input('rate','Taxa %',{type:'number',min:0,max:100})}
     {input('validFrom','Válida desde',{type:'date'})}{input('validUntil','Válida até',{type:'date',required:false})}{button('Criar política')}
    </form>
    <div style={tableStyle}><table><thead><tr><th>Oportunidade</th><th>Comissão potencial</th><th>Situação</th></tr></thead><tbody>
     {array(current?.commissions).map(c=><tr key={field(c,'opportunityId')}><td>{field(c,'title')}</td><td>{money(c.projectedCents)}</td><td>Projeção, não exigível</td></tr>)}
    </tbody></table></div>
   </div>}
   {view==='governance'&&<div role="tabpanel" style={textStyle}>
    <h3 style={h3Style}>Catálogo comercial integrado</h3>
    <p>Produtos de estoque exigem item ERP existente. Custos internos e margens devem permanecer restritos a contas autorizadas.</p>
    <form style={gridStyle} onSubmit={submit('governance','createOffer',f=>({
     id:crypto.randomUUID(),kind:value(f,'kind'),inventoryItemId:value(f,'inventoryItemId')||null,
     sku:value(f,'sku'),label:value(f,'label'),unit:value(f,'unit'),priceCents:cents(value(f,'price')),
     costCents:cents(value(f,'cost')),validFrom:value(f,'validFrom'),validUntil:value(f,'validUntil')||null
    }))}>
     {select('kind','Tipo',[['service','Serviço'],['inventory','Estoque ERP']])}
     {input('inventoryItemId','ID do item do estoque',{required:false})}{input('sku','Código')}
     {input('label','Descrição')}{input('unit','Unidade')}
     {input('price','Preço de venda (R$)')}{input('cost','Custo estimado (R$)')}
     {input('validFrom','Início de vigência',{type:'date'})}{input('validUntil','Fim de vigência',{type:'date',required:false})}{button('Cadastrar oferta')}
    </form>
    <h3 style={h3Style}>Itens de orçamento</h3>
    <form style={gridStyle} onSubmit={submit('governance','addQuoteLine',f=>({
     id:crypto.randomUUID(),opportunityId:selection,offerId:value(f,'offerId'),
     quantityMilli:Math.round(Number(value(f,'quantity'))*1000)
    }))}>
     {select('offerId','Oferta',offers.map(o=>[field(o,'id'),field(o,'label')]))}
     {input('quantity','Quantidade',{type:'number',min:1})}
     <button className="secondary" type="submit" disabled={busy||!selection||!offers.length}>Adicionar ao orçamento</button>
    </form>
    <div style={tableStyle}><table><thead><tr><th>Item</th><th>Receita</th><th>Custo interno</th></tr></thead><tbody>
     {quoteLines.filter(l=>!selection||l.opportunityId===selection).map(l=><tr key={field(l,'id')}><td>{field(l,'label')}</td><td>{money(l.priceCents)}</td><td>{money(l.costCents)}</td></tr>)}
    </tbody></table></div>
    <h3 style={h3Style}>Revisão imutável da proposta</h3>
    <form style={gridStyle} onSubmit={submit('governance','snapshotProposalRevision',()=>({
     id:crypto.randomUUID(),opportunityId:selection,proposalId:selected?.['proposalId']
    }))}>
     {input('proposalId','ID da proposta canônica')}
     <button className="secondary" type="submit" disabled={busy||!selection||!quoteLines.length}>Versionar orçamento CRM</button>
    </form>
    <h3 style={h3Style}>Aprovação segregada</h3>
    <p>Exige sessão individual e conta distinta do solicitante. Uma sessão compartilhada não pode aprovar.</p>
    <form style={gridStyle} onSubmit={submit('governance','delegateReviewer',f=>({id:crypto.randomUUID(),reviewerActorId:value(f,'reviewerActorId')}))}>
     {input('reviewerActorId','ID do revisor individual')}{button('Delegar revisor')}
    </form>
    <form style={gridStyle} onSubmit={submit('governance','setApprovalPolicy',f=>({
     reviewerActorId:value(f,'reviewerActorId'),thresholdCents:cents(value(f,'threshold')),
     minimumMarginBp:Number(value(f,'margin'))*100
    }))}>
     {input('reviewerActorId','ID do revisor')}{input('threshold','Teto de autorização (R$)')}
     {input('margin','Margem mínima %',{type:'number',min:0,max:100})}{button('Definir alçada')}
    </form>
    <div style={tableStyle}><table><thead><tr><th>Revisão</th><th>Valor</th><th>Margem</th><th>Submissão</th></tr></thead><tbody>
     {revisions.map(r=><tr key={field(r,'id')}><td>{field(r,'revisionNumber')} · {field(r,'proposalId').slice(0,8)}</td><td>{money(r.grossCents)}</td><td>{(Number(r.marginBp)/100).toFixed(2)}%</td><td><button className="secondary" type="button" disabled={busy} onClick={()=>void command('governance',{action:'requestApproval',id:crypto.randomUUID(),revisionId:r.id})}>Solicitar aprovação</button></td></tr>)}
    </tbody></table></div>
    <h3 style={h3Style}>Caixa de aprovações</h3>
    {array(current?.inbox).map(a=><div key={field(a,'id')} style={gridStyle}><span>{field(a,'revisionId').slice(0,8)} · {field(a,'state')}</span>{a.state==='pending'&&<><button className="secondary" disabled={busy} onClick={()=>void command('governance',{action:'decideApproval',approvalId:a.id,expectedVersion:a.rowVersion,decision:'approved',note:'Revisado e aprovado com registro de responsabilidade'})}>Aprovar</button><button className="secondary" disabled={busy} onClick={()=>void command('governance',{action:'decideApproval',approvalId:a.id,expectedVersion:a.rowVersion,decision:'rejected',note:'Reprovado para revisão comercial'})}>Rejeitar</button></>}</div>)}
   </div>}
   {view==='dossier'&&<div role="tabpanel" style={textStyle}>
    <h3 style={h3Style}>Dossiê CRM → ERP → Faturamento</h3>
    <p>Apenas leitura de documentos canônicos; nenhuma OS, medição, nota ou contabilização é criada pelo dossiê.</p>
    {!selection&&<p>Selecione uma oportunidade para consultar a cadeia de documentos.</p>}
    {selection&&<><label><input type="checkbox" checked={liveVerify} onChange={e=>setLiveVerify(e.target.checked)}/> Consultar NextCRM ao vivo com credenciais e ACL existentes</label>
     {current?.dossier&&<div>
      {(['opportunity','proposal','contract','serviceOrders','measurements','invoices'] as const).map(k=><p key={k}><strong>{k}:</strong> {Array.isArray((current.dossier as Record<string,unknown>)[k])?array((current.dossier as Record<string,unknown>)[k]).map(x=>field(x,'id').slice(0,8)+' · '+field(x,'status')).join('; ')||'Ausente':field((current.dossier as Record<string,Record<string,unknown>>)[k]??{},'id')||'Ausente'}</p>)}
      <p><strong>NextCRM:</strong> {field((current.dossier as Record<string,Record<string,unknown>>).nextcrm??{},'state')}</p>
      <p><strong>Lacunas:</strong> {Array.isArray((current.dossier as Record<string,unknown>).missing)?((current.dossier as Record<string,unknown>).missing as string[]).join(', ')||'Nenhuma':'Sem dados'}</p>
      <p><strong>Identidade da sessão:</strong> {field((current.session as Record<string,unknown>)??{},'mode')}</p>
     </div>}
     <button className="secondary" type="button" disabled={busy} onClick={()=>void command('dossier',{action:'captureDossier',id:crypto.randomUUID(),opportunityId:selection})}>Atestar dossiê com sessão individual</button>
    </>}
   </div>}
   <small>Limitação de habilitação: serviços externos, permissões individuais e documentos não encontrados são indicados como pendentes, sem simulação de sucesso.</small>
  </div>}
 </section>;
