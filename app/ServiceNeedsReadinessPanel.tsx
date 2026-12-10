'use client';
import {useEffect,useState,type FormEvent} from 'react';
import ServiceHmlFinancialSetup from './ServiceHmlFinancialSetup';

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
 const [professionalSaving,setProfessionalSaving]=useState(false),[professionalError,setProfessionalError]=useState(''),[professionalNotice,setProfessionalNotice]=useState('');
 useEffect(()=>{
  if(!tenantId)return;
  const controller=new AbortController();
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
  void fetch('/api/enterprise/tenants/'+encodeURIComponent(tenantId)+'/employee-links',{
   credentials:'same-origin',cache:'no-store',signal:controller.signal,
  }).then(async r=>{
   const data=await r.json() as Choices;
   if(!r.ok)throw Error(data.error??'Vínculos indisponíveis.');
   if(!controller.signal.aborted){setChoices(data);setChoicesError('');}
  }).catch(e=>{if(!controller.signal.aborted){setChoicesError(e instanceof Error?e.message:'Vínculos indisponíveis.');setChoices(null);}});
  return()=>controller.abort();
 },[tenantId,revision]);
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
 async function createProfessional(e:FormEvent<HTMLFormElement>){
  e.preventDefault();
  const form=e.currentTarget;
  const data=new FormData(form);
  setProfessionalSaving(true);setProfessionalError('');setProfessionalNotice('');
  try{
   const response=await fetch('/api/professionals',{
    method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json'},
    body:JSON.stringify({id:crypto.randomUUID(),data:{
     name:String(data.get('name')??'').trim(),
     registration:String(data.get('registration')??'').trim(),
     specialty:String(data.get('specialty')??'').trim(),
     department:String(data.get('department')??'').trim(),
     phone:null,hourlyCost:null,
    }}),
   });
   const payload=await response.json() as {error?:string};
   if(!response.ok)throw Error(payload.error??'Cadastro de profissional recusado.');
   form.reset();
   setProfessionalNotice('Profissional cadastrado com rastreabilidade na sua identidade. Revalidando vínculos.');
   setRevision(x=>x+1);
  }catch(err){setProfessionalError(err instanceof Error?err.message:'Não foi possível cadastrar.');}
  finally{setProfessionalSaving(false);}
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
   <details>
    <summary>Cadastrar profissional real para vincular ao operador</summary>
    <p>Este comando grava um cadastro efetivo da pessoa informada no módulo Profissionais; não cria profissional fictício automaticamente.</p>
    <form onSubmit={e=>void createProfessional(e)}>
     <div className="form-row">
      <label>Nome completo<input required name="name" minLength={2} maxLength={160}/></label>
      <label>Matrícula ou registro<input required name="registration" minLength={1} maxLength={80}/></label>
      <label>Especialidade<input required name="specialty" minLength={2} maxLength={120}/></label>
      <label>Departamento<input required name="department" minLength={2} maxLength={120}/></label>
     </div>
     <button type="submit" className="primary" disabled={professionalSaving}>Cadastrar profissional e atualizar vínculos</button>
    </form>
    {professionalError&&<p role="alert">{professionalError}</p>}
    {professionalNotice&&<p role="status">{professionalNotice}</p>}
   </details>
  </div>
  <p>Para resolver a pendência contábil, cada controlador deve entrar com seu próprio login em Contabilidade, cadastrar contas reais ativas quando necessário e ativar as regras <strong>Faturamento (ativo/receita)</strong> e <strong>Recebimento (ativo/ativo)</strong>. A configuração de apenas um controlador não libera a homologação.</p>
  <ServiceHmlFinancialSetup onSaved={()=>setRevision(v=>v+1)}/>
  <button type="button" disabled={saving||professionalSaving} onClick={()=>setRevision(v=>v+1)}>Revalidar prontidão</button>
 </details>;
}
