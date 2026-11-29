'use client';
import {useEffect,useMemo,useState,type CSSProperties,type FormEvent} from 'react';
import {AlertTriangle,ArrowRight,ClipboardCheck,RefreshCw,ShieldAlert} from 'lucide-react';

type Action='acknowledge'|'assign'|'mitigation_started'|'evidence_submitted'|'reopened';
type Event={id:string;ruleCode:string;action:Action;assignedActorId:string|null;dueDate:string|null;
 reason:string;evidenceReference:string|null;actorId:string;createdAt:string};
type Finding={code:string;domain:string;severity:'critical'|'warning';title:string;affected:number;lastAction:Event|null};
type Probe={id:string;domain:string;label:string;count:number;observed:boolean;limitation:string};
type Gate={id:string;domain:string;label:string;status:'NOT_VERIFIED'};
type Readiness={status:string;internalStatus:string;canIssueProductionGo:boolean;
 audit:{findings:Finding[]};processEvidence:Probe[];externalAcceptance:Gate[];
 remediationEvents:Event[];summary:{integrityRules:number;criticalFindings:number;warningFindings:number;
 processSteps:number;stepsWithRecords:number;stepsWithoutRecords:number;externalProofsMissing:number};
 segregationMode:string;caution:string;checkedAt:string;error?:string};
type Choice={code:string;label:string;affected?:number};
const actionNames:Record<Action,string>={
 acknowledge:'Reconhecer impedimento',assign:'Atribuir responsável',mitigation_started:'Registrar ação corretiva',
 evidence_submitted:'Registrar referência de evidência',reopened:'Reabrir acompanhamento',
};
const classes:Record<string,string>={commercial:'Comercial',operations:'Operações',procurement:'Suprimentos',inventory:'Estoque',
 finance:'Financeiro',treasury:'Tesouraria',accounting:'Contabilidade',fiscal:'Fiscal',
 security:'Segurança',platform:'Plataforma',enterprise:'Aceite empresarial'};
const inp:CSSProperties={border:'1px solid #64748b6b',borderRadius:7,padding:'8px 11px',minWidth:170,maxWidth:'100%',color:'inherit',background:'transparent'};
function when(value:string|null){if(!value)return 'Não definido';const d=new Date(value);return Number.isNaN(d.valueOf())?value:d.toLocaleString('pt-BR');}
export default function EnterpriseTier1ReadinessCenter(){
 const [open,setOpen]=useState(false),[revision,setRevision]=useState(0);
 const [data,setData]=useState<Readiness|null>(null),[loading,setLoading]=useState(false),[saving,setSaving]=useState(false);
 const [error,setError]=useState(''),[notice,setNotice]=useState(''),[domain,setDomain]=useState('all'),[onlyOpen,setOnlyOpen]=useState(true);
 const [chosen,setChosen]=useState(''),[action,setAction]=useState<Action>('acknowledge');
 const [reason,setReason]=useState(''),[assigned,setAssigned]=useState(''),[dueDate,setDueDate]=useState(''),[evidenceRef,setEvidenceRef]=useState('');
 useEffect(()=>{
  if(!open)return;
  const controller=new AbortController();
  void fetch('/api/enterprise/tier1-readiness',{credentials:'same-origin',cache:'no-store',signal:controller.signal})
   .then(async response=>{
    const body=await response.json() as Readiness;
    if(!response.ok||!body.summary)throw Error(body.error||'A auditoria ERP não está disponível.');
    return body;
   })
   .then(body=>{if(!controller.signal.aborted){setData(body);setError('');}})
   .catch(e=>{if(!controller.signal.aborted){setError(e instanceof Error?e.message:'Auditoria indisponível.');setData(null);}})
   .finally(()=>{if(!controller.signal.aborted)setLoading(false);});
  return()=>controller.abort();
 },[open,revision]);
 const findings=useMemo(()=>data?.audit.findings
  .filter(f=>(domain==='all'||domain===f.domain)&&(!onlyOpen||f.affected>0))
  .sort((a,b)=>b.affected-a.affected||a.code.localeCompare(b.code))??[],[data,domain,onlyOpen]);
 const selected=useMemo(()=>data?.audit.findings.find(f=>f.code===chosen)||
  data?.externalAcceptance.find(f=>f.id===chosen),[chosen,data]);
 function refresh(){setLoading(true);setRevision(n=>n+1);}
 async function submit(event:FormEvent<HTMLFormElement>){
  event.preventDefault();if(!chosen)return;
  setSaving(true);setNotice('');setError('');
  try{
   const response=await fetch('/api/enterprise/tier1-readiness',{
    method:'POST',credentials:'same-origin',
    headers:{'Content-Type':'application/json'},
    body:JSON.stringify({key:crypto.randomUUID(),ruleCode:chosen,action,reason:reason.trim(),
     assignedActorId:assigned.trim()||null,dueDate:dueDate||null,evidenceReference:evidenceRef.trim()||null}),
   });
   const body=await response.json() as {result?:{id:string};error?:string};
   if(!response.ok)throw Error(body.error||'Não foi possível registrar a decisão.');
   setNotice('Ação registrada e imutável. A divergência permanecerá aberta até que os dados reais comprovem a correção.');
   setReason('');setEvidenceRef('');refresh();
  }catch(e){setError(e instanceof Error?e.message:'Erro de registro.');}
  finally{setSaving(false);}
 }
 return <section className="enterprise-exception-center" aria-label="Homologação ERP Tier 1 ponta a ponta">
  <header className="enterprise-exception-heading">
   <div><span className="eyebrow">GOVERNANÇA · HOMOLOGAÇÃO · PROCESSOS TRANSVERSAIS</span>
    <h2><ShieldAlert size={17}/> Matriz de prontidão ERP Tier 1</h2>
    <p>Verificações transacionais reais, evidências por módulo e responsáveis por impedimentos. A ausência de falhas detectadas não libera produção.</p>
   </div>
   <div style={{display:'flex',gap:8,alignItems:'center'}}>
    <button type="button" className="secondary" aria-expanded={open} onClick={()=>{if(!open)setLoading(true);setOpen(v=>!v);}}>
     {open?'Fechar matriz':'Inspecionar prontidão'} <ArrowRight size={14}/>
    </button>
    {open&&<button type="button" className="secondary" disabled={loading} onClick={refresh} aria-label="Revalidar matriz"><RefreshCw size={15}/></button>}
   </div>
  </header>
  {open&&<div className="enterprise-exception-body">
   {loading&&<p role="status">Verificando documentos, livros e segurança no PostgreSQL…</p>}
   {error&&<p className="form-error" role="alert">{error}</p>}
   {notice&&<p role="status">{notice}</p>}
   {data&&<>
    <p role="status"><strong>GO para produção: NÃO AUTORIZADO</strong> · {data.internalStatus} · Consulta {when(data.checkedAt)}</p>
    <div style={{display:'grid',gridTemplateColumns:'repeat(auto-fit,minmax(170px,1fr))',gap:12,marginBlock:15}}>
     {[
      ['Divergências críticas',data.summary.criticalFindings],
      ['Alertas transacionais',data.summary.warningFindings],
      ['Etapas com registros',data.summary.stepsWithRecords+' / '+data.summary.processSteps],
      ['Provas externas pendentes',data.summary.externalProofsMissing],
     ].map(([label,value])=><div key={String(label)} style={{border:'1px solid #64748b55',borderRadius:10,padding:13}}>
      <span style={{display:'block',fontSize:12,opacity:.83}}>{label}</span><strong style={{fontSize:21}}>{value}</strong>
     </div>)}
    </div>
    {data.segregationMode==='shared_no_personal_approval'&&<p role="alert"><AlertTriangle size={16}/> A sessão compartilhada de staging não permite atribuição auditável de ações nem comprovação de execução individual.</p>}
    <div style={{display:'flex',gap:9,alignItems:'center',flexWrap:'wrap',marginBlock:12}}>
     <label>Domínio <select style={inp} value={domain} onChange={e=>setDomain(e.target.value)}>
      <option value="all">Todos</option>{Object.entries(classes).map(([key,label])=><option key={key} value={key}>{label}</option>)}
     </select></label>
     <label style={{display:'flex',gap:6,alignItems:'center'}}><input type="checkbox" checked={onlyOpen} onChange={e=>setOnlyOpen(e.target.checked)}/> Somente divergências</label>
    </div>
    <h3><ClipboardCheck size={15}/> Regras de integridade — {findings.length} exibidas de {data.summary.integrityRules}</h3>
    <div className="table-wrap"><table>
     <thead><tr><th>Domínio</th><th>Controle</th><th>Constatações</th><th>Tratativa mais recente</th><th>Ação</th></tr></thead>
     <tbody>{findings.map(f=><tr key={f.code}>
      <td>{classes[f.domain]??f.domain}</td>
      <td><strong>{f.title}</strong><small>{f.code} · {f.severity==='critical'?'Crítico':'Atenção'}</small></td>
      <td>{f.affected===0?'Sem divergência detectada':<><AlertTriangle size={14}/> {f.affected}</>}</td>
      <td>{f.lastAction?<><strong>{actionNames[f.lastAction.action]??f.lastAction.action}</strong><small>{when(f.lastAction.createdAt)} · responsável: {f.lastAction.assignedActorId??'Não atribuído'}</small></>:'Não registrada'}</td>
      <td><button type="button" className="secondary" onClick={()=>{setChosen(f.code);setNotice('');}}>Tratar</button></td>
     </tr>)}</tbody>
    </table>{findings.length===0&&<p>Nenhum impedimento neste filtro. Verifique também os controles externos não avaliados.</p>}</div>
    <details><summary><strong>Evidências dos processos canônicos ({data.summary.processSteps} etapas)</strong></summary>
     <div className="table-wrap"><table><thead><tr><th>Domínio</th><th>Etapa</th><th>Registros</th><th>Limitação</th></tr></thead>
      <tbody>{data.processEvidence.filter(x=>domain==='all'||x.domain===domain).map(p=><tr key={p.id}>
       <td>{classes[p.domain]??p.domain}</td><td>{p.label}</td>
       <td>{p.count} · {p.observed?'documentos identificados':'sem documentos nesta carteira'}</td><td>{p.limitation}</td>
      </tr>)}</tbody></table></div>
    </details>
    <section aria-label="Dependências externas sem validação">
     <h3>Controles externos e aceite humano — não homologados</h3>
     <div className="table-wrap"><table><thead><tr><th>Domínio</th><th>Condição obrigatória</th><th>Evidência</th><th>Tratativa</th></tr></thead>
      <tbody>{data.externalAcceptance.map(g=><tr key={g.id}>
       <td>{classes[g.domain]??g.domain}</td><td><strong>{g.label}</strong><small>{g.id}</small></td>
       <td>Não verificada</td><td><button type="button" className="secondary" onClick={()=>setChosen(g.id)}>Registrar acompanhamento</button></td>
      </tr>)}</tbody></table></div>
    </section>
    {selected&&<form onSubmit={e=>void submit(e)} style={{marginBlock:15,padding:14,border:'1px solid #64748b66',borderRadius:12}}>
     <h3>Acompanhamento auditável — {'code' in selected?selected.code:selected.id}</h3>
     <p>{('label' in selected?selected.label:selected.title)}. Nenhuma ação desse formulário altera o estágio comercial, saldo financeiro, conciliação ou diário contábil.</p>
     <div style={{display:'flex',flexWrap:'wrap',gap:10,alignItems:'end'}}>
      <label>Natureza da ação <select style={inp} value={action} onChange={e=>setAction(e.target.value as Action)}>
       {Object.entries(actionNames).map(([key,label])=><option key={key} value={key}>{label}</option>)}
      </select></label>
      <label>ID do responsável <input style={inp} value={assigned} onChange={e=>setAssigned(e.target.value)} placeholder="Identidade autorizada"/></label>
      <label>Prazo <input style={inp} value={dueDate} type="date" onChange={e=>setDueDate(e.target.value)}/></label>
     </div>
     <label style={{display:'block',marginBlock:8}}>Justificativa
      <textarea style={{...inp,display:'block',width:'100%',minHeight:78}} value={reason} minLength={12} maxLength={1500} required
       onChange={e=>setReason(e.target.value)} placeholder="Descreva a causa, o procedimento corretivo e os documentos necessários."/>
     </label>
     <label style={{display:'block',marginBlock:8}}>Referência de evidência (não validada automaticamente)
      <input style={{...inp,width:'100%'}} value={evidenceRef} onChange={e=>setEvidenceRef(e.target.value)}
       placeholder="ID do teste, artefato, SHA ou documento de aceite" minLength={8} maxLength={300}/>
     </label>
     <div style={{display:'flex',gap:10}}>
      <button type="submit" disabled={saving||reason.trim().length<12||data.segregationMode==='shared_no_personal_approval'}>Registrar evento imutável</button>
      <button type="button" className="secondary" onClick={()=>setChosen('')}>Cancelar</button>
     </div>
    </form>}
    <p style={{fontSize:12,opacity:.84}}>{data.caution}</p>
   </>}
  </div>}
 </section>;
}
