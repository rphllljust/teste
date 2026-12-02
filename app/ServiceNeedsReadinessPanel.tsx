'use client';
import {useEffect,useState,type FormEvent} from 'react';

type Finding={code:string;ok:boolean;detail:string};
type Result={status:'NO_GO'|'READY_FOR_PERSONAL_UAT';findings:Finding[];caution:string;checkedAt:string;error?:string};
type Candidate={actorId:string;loginHandle:string;professionalId:string|null};
type Professional={id:string;name:string;registration:string;ownerKey:string};
type Choices={employees:Candidate[];professionals:Professional[];truncated:boolean;error?:string};

export default function ServiceNeedsReadinessPanel({tenantId}:{tenantId:string}){
 const [result,setResult]=useState<Result|null>(null),[error,setError]=useState(''),[revision,setRevision]=useState(0);
 const [choices,setChoices]=useState<Choices|null>(null),[choicesError,setChoicesError]=useState('');
 const [employee,setEmployee]=useState(''),[professional,setProfessional]=useState('');
 const [saving,setSaving]=useState(false),[saveError,setSaveError]=useState(''),[notice,setNotice]=useState('');
 useEffect(()=>{
  if(!tenantId)return;
  const controller=new AbortController();
  setResult(null);
  void fetch('/api/enterprise/tenants/'+encodeURIComponent(tenantId)+'/service-needs/readiness',{
   credentials:'same-origin',cache:'no-store',signal:controller.signal,
  }).then(async r=>{
   const data=await r.json() as Result;
   if(!r.ok)throw Error(data.error??'Consulta indisponível.');
   if(!controller.signal.aborted){setResult(data);setError('');}
  }).catch(e=>{if(!controller.signal.aborted){setError(e instanceof Error?e.message:'Consulta indisponível.');setResult(null);}});
  return()=>controller.abort();
 },[tenantId,revision]);
 useEffect(()=>{
  if(!tenantId)return;
  const controller=new AbortController();
  setChoices(null);
  void fetch('/api/enterprise/tenants/'+encodeURIComponent(tenantId)+'/employee-links',{
   credentials:'same-origin',cache:'no-store',signal:controller.signal,
  }).then(async r=>{
   const data=await r.json() as Choices;
   if(!r.ok)throw Error(data.error??'Vínculos indisponíveis.');
   if(!controller.signal.aborted){setChoices(data);setChoicesError('');}
  }).catch(e=>{if(!controller.signal.aborted){setChoicesError(e instanceof Error?e.message:'Vínculos indisponíveis.');setChoices(null);}});
  return()=>controller.abort();
 },[tenantId,revision]);
 useEffect(()=>{setEmployee('');setProfessional('');setNotice('');setSaveError('');},[tenantId]);
 async function link(e:FormEvent<HTMLFormElement>){
  e.preventDefault();
  if(!tenantId||!employee||!professional)return;
  setSaving(true);setSaveError('');setNotice('');
  try{
   const response=await fetch('/api/enterprise/tenants/'+encodeURIComponent(tenantId)+'/employee-links',{
    method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json'},
    body:JSON.stringify({commandKey:crypto.randomUUID(),employeeActorId:employee,professionalId:professional}),
   });
   const payload=await response.json() as {error?:string};
   if(!response.ok)throw Error(payload.error??'Não foi possível efetuar o vínculo.');
   setNotice('Vínculo individual auditado e persistido. A prontidão será revalidada.');
   setEmployee('');setProfessional('');setRevision(n=>n+1);
  }catch(err){setSaveError(err instanceof Error?err.message:'Falha ao vincular.');}
  finally{setSaving(false);}
 }
 const availableEmployees=(choices?.employees??[]).filter(x=>!x.professionalId);
 return <details className="enterprise-governance-panel">
  <summary><strong>Prontidão para GO funcional</strong> · verificação de configurações reais</summary>
  {error&&<p role="alert">{error}</p>}
  {!result&&!error&&<p role="status">Verificando pré-condições no PostgreSQL…</p>}
  {result&&<>
   <p><strong>{result.status==='NO_GO'?'NO-GO: pendências de implantação ou identidades':'Apto à homologação individual de campo'}</strong></p>
   <ul>{result.findings.map(f=><li key={f.code}>{f.ok?'Conforme':'Pendente'} · {f.detail}</li>)}</ul>
   <p>{result.caution}</p>
   <p>Verificado: {result.checkedAt}</p>
  </>}
  <div className="enterprise-governance-panel">
   <h3>Preparação de identidades de campo</h3>
   <p>Vincule um operador com login pessoal já habilitado a um profissional ativo desta empresa. Apenas controladores verificados podem gravar o vínculo; a operação é auditada e não cria credenciais ou profissionais fictícios.</p>
   {choicesError&&<p role="alert">{choicesError}</p>}
   {!choices&&!choicesError&&<p role="status">Consultando operadores e profissionais elegíveis…</p>}
   {choices&&<>
    {choices.truncated&&<p role="alert">Listagem limitada a 100 operadores/profissionais. Refine os cadastros antes de homologar vínculos fora desta lista.</p>}
    {!choices.employees.length&&<p role="status">Nenhum operador ativo com credencial pessoal habilitada. É necessário provisionar a identidade individual e o vínculo empresarial antes desta etapa.</p>}
    {!choices.professionals.length&&<p role="status">Nenhum profissional ativo cadastrado por controlador verificado desta empresa. Cadastre e ative um profissional no módulo Profissionais.</p>}
    {choices.employees.some(e=>Boolean(e.professionalId))&&<p>Operadores vinculados: {choices.employees.filter(e=>Boolean(e.professionalId)).length}. O cadastro já vinculado não pode ser duplicado.</p>}
    <form onSubmit={e=>void link(e)}>
     <div className="form-row">
      <label>Operador autenticado
       <select required value={employee} onChange={e=>setEmployee(e.target.value)} disabled={saving}>
        <option value="">Selecione o operador</option>
        {availableEmployees.map(x=><option key={x.actorId} value={x.actorId}>{x.loginHandle}</option>)}
       </select>
      </label>
      <label>Profissional ativo
       <select required value={professional} onChange={e=>setProfessional(e.target.value)} disabled={saving}>
        <option value="">Selecione o profissional</option>
        {choices.professionals.map(x=><option key={x.id} value={x.id}>{x.name} · {x.registration} ({x.ownerKey})</option>)}
       </select>
      </label>
     </div>
     <button type="submit" className="primary" disabled={saving||!employee||!professional}>Vincular empregado e registrar auditoria</button>
    </form>
   </>}
   {saveError&&<p role="alert">{saveError}</p>}
   {notice&&<p role="status">{notice}</p>}
  </div>
  <p>Para resolver a pendência contábil, cada controlador deve entrar com seu próprio login em Contabilidade, cadastrar contas reais ativas quando necessário e ativar as regras <strong>Faturamento (ativo/receita)</strong> e <strong>Recebimento (ativo/ativo)</strong>. A configuração de apenas um controlador não libera a homologação.</p>
  <button type="button" disabled={saving} onClick={()=>setRevision(v=>v+1)}>Revalidar prontidão</button>
 </details>;
}
