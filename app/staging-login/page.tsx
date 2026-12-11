'use client';
import {useEffect,useState,type FormEvent} from 'react';
import './staging-login-reference.css';

export default function StagingLogin(){
 // Do not pre-render a false "individual mode disabled" notice: readiness
 // is resolved from the canonical GET endpoint after client hydration.
 const [mode,setMode]=useState<'loading'|'shared'|'individual'|'named_shared'>('loading');
 const [configured,setConfigured]=useState<boolean|null>(null);
 const [refresh,setRefresh]=useState(0);
 const [login,setLogin]=useState(''),[passphrase,setPassphrase]=useState('');
 const [busy,setBusy]=useState(false),[error,setError]=useState('');
 const [showPassword,setShowPassword]=useState(false);
 const [ownerAEnabled,setOwnerAEnabled]=useState(false);
 useEffect(()=>{
  let mounted=true;
  const abort=new AbortController();
  void fetch('/api/auth/staging-login',{cache:'no-store',credentials:'same-origin',signal:abort.signal})
   .then(async r=>{
    if(!r.ok)throw Error('Falha ao consultar disponibilidade do login (HTTP '+r.status+').');
    return r.json();
   })
   .then((data:unknown)=>{
    const x=data as {authenticated?:boolean;authMode?:string;configured?:boolean;ownerALoginEnabled?:boolean};
    if(!mounted)return;
    setMode(x.authMode==='individual'?'individual':x.authMode==='named_shared'?'named_shared':'shared');
    if(x.authMode==='named_shared'){setOwnerAEnabled(x.ownerALoginEnabled===true);setLogin('rafael');}
    setConfigured(x.configured===true);
    if(x.authenticated)window.location.replace('/');
   }).catch(()=>{if(mounted){setConfigured(false);setError('Autenticação de homologação indisponível.');}});
  return()=>{mounted=false;abort.abort();};
 },[refresh]);
 function recheck(){
  setConfigured(null);setMode('loading');setError('');setPassphrase('');setShowPassword(false);
  setRefresh(n=>n+1);
 }
 async function submit(e:FormEvent<HTMLFormElement>){
  e.preventDefault();if(busy)return;
  setBusy(true);setError('');
  try{
   const payload=mode==='individual'||mode==='named_shared'?{login,passphrase}:{passphrase};
   const response=await fetch('/api/auth/staging-login',{
    method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json'},
    body:JSON.stringify(payload)
   });
   const data=await response.json() as {authenticated?:boolean;error?:string};
   if(!response.ok||!data.authenticated)throw Error(data.error??'Acesso não autorizado.');
   setPassphrase('');window.location.replace('/');
  }catch(ex){setError(ex instanceof Error?ex.message:'Falha no acesso.');}
  finally{setBusy(false);}
 }
 return <main className="cisne-hml-login">
  <div className="cisne-hml-login-brand" aria-label="CISNE Rondônia">
   <span className="cisne-hml-login-mark" aria-hidden="true">C</span>
   <span><strong>CISNE</strong><small>ERP RONDÔNIA</small></span>
  </div>
  <section className="cisne-hml-login-card" aria-label="Login de homologação">
   <div className="cisne-hml-login-heading">
    <span className="eyebrow">AMBIENTE CONTROLADO · HOMOLOGAÇÃO</span>
    <h1>Acessar o CISNE ERP</h1>
    <p>Identificação exigida para consultar operações, empresas e documentos autorizados.</p>
   </div>
   {configured===null?<p role="status" aria-live="polite" className="cisne-hml-login-status">Verificando disponibilidade da autenticação individual…</p>:
    configured===false?<div className="cisne-hml-login-status" role="status">
     <strong>Login não disponível neste ambiente</strong>
     <p>Solicite ao administrador a configuração da autenticação de homologação.</p>
     <button type="button" className="cisne-hml-login-secondary" onClick={recheck}>Reverificar disponibilidade</button>
    </div>:<div className="cisne-hml-login-mode" role="status">
      {mode==='individual'?'Conta individual · permissões vinculadas à identidade':mode==='named_shared'?(ownerAEnabled?'Proprietários Abrahim e Rafael · identidades individuais verificadas':'Identificador rafael · acesso controlado à homologação'):'Acesso compartilhado de homologação · não substitui conta individual'}
    </div>}
   {error&&<p role="alert" className="cisne-hml-login-error">{error}</p>}
   {configured===true&&<form onSubmit={e=>void submit(e)} className="cisne-hml-login-form">
    {(mode==='individual'||mode==='named_shared')&&<label htmlFor="cisne-hml-identifier">Identificador
     <input id="cisne-hml-identifier" required autoComplete="username" value={login}
       onChange={e=>setLogin(e.target.value)} readOnly={mode==='named_shared'&&!ownerAEnabled}
       minLength={3} maxLength={80} placeholder="Informe seu identificador"/>
    </label>}
    <label htmlFor="cisne-hml-password">Senha
     <span className="cisne-hml-login-password-field">
      <input id="cisne-hml-password" required autoComplete="current-password"
       type={showPassword?'text':'password'} value={passphrase}
       onChange={e=>setPassphrase(e.target.value)} minLength={mode==='individual'?32:24}
       maxLength={160} placeholder="Digite sua senha"/>
      <button type="button" className="cisne-hml-login-password-toggle"
       aria-label={showPassword?'Ocultar senha':'Mostrar senha'}
       aria-pressed={showPassword} disabled={busy}
       onClick={()=>setShowPassword(value=>!value)}>
       {showPassword?'Ocultar':'Mostrar'}
      </button>
     </span>
    </label>
    <button disabled={busy||mode==='loading'} type="submit" className="cisne-hml-login-submit">
      {busy?'Autenticando…':'Entrar'}
    </button>
   </form>}
   <p className="cisne-hml-login-policy">As permissões são validadas no servidor. Acesso compartilhado não concede automaticamente vínculo empresarial nem autorizações individuais.</p>
  </section>
  <footer className="cisne-hml-login-footer">CISNE · Ambiente de homologação · Acesso restrito</footer>
 </main>;
}
