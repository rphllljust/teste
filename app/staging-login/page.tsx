'use client';
import {useEffect,useState,type FormEvent} from 'react';

export default function StagingLogin(){
 // Do not pre-render a false "individual mode disabled" notice: readiness
 // is resolved from the canonical GET endpoint after client hydration.
 const [mode,setMode]=useState<'loading'|'shared'|'individual'>('loading');
 const [configured,setConfigured]=useState<boolean|null>(null);
 const [refresh,setRefresh]=useState(0);
 const [login,setLogin]=useState(''),[passphrase,setPassphrase]=useState('');
 const [busy,setBusy]=useState(false),[error,setError]=useState('');
 useEffect(()=>{
  let mounted=true;
  const abort=new AbortController();
  void fetch('/api/auth/staging-login',{cache:'no-store',credentials:'same-origin',signal:abort.signal})
   .then(async r=>{
    if(!r.ok)throw Error('Falha ao consultar disponibilidade do login (HTTP '+r.status+').');
    return r.json();
   })
   .then((data:unknown)=>{
    const x=data as {authenticated?:boolean;authMode?:string;configured?:boolean};
    if(!mounted)return;
    setMode(x.authMode==='individual'?'individual':'shared');
    setConfigured(x.configured===true);
    if(x.authenticated)window.location.replace('/');
   }).catch(()=>{if(mounted){setConfigured(false);setError('Autenticação de homologação indisponível.');}});
  return()=>{mounted=false;abort.abort();};
 },[refresh]);
 function recheck(){
  setConfigured(null);setMode('loading');setError('');
  setRefresh(n=>n+1);
 }
 async function submit(e:FormEvent<HTMLFormElement>){
  e.preventDefault();if(busy)return;
  setBusy(true);setError('');
  try{
   const payload=mode==='individual'?{login,passphrase}:{passphrase};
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
 return <main style={{minHeight:'100dvh',display:'grid',placeItems:'center',background:'#f1f5f9',padding:20}}>
  <section style={{background:'#fff',maxWidth:450,width:'100%',padding:30,borderRadius:12,border:'1px solid #d3dfea'}} aria-label="Login homologação">
   <strong style={{letterSpacing:2,color:'#24526c'}}>CISNE ERP · HOMOLOGAÇÃO</strong>
   <h1>Acesso ao sistema</h1>
   <p role="status" aria-live="polite">{configured===null?'Verificando disponibilidade da autenticação individual…':mode==='shared'?'O modo de conta individual está desativado. Solicite ao administrador a ativação do modo individual e o provisionamento da sua conta.':configured===false?'A autenticação individual de homologação não está configurada. Solicite ao administrador que conclua a configuração e o provisionamento da sua conta.':'Entre com sua conta individual. Proprietários e empregados recebem apenas as permissões atribuídas.'}</p>
   {error&&<p role="alert" style={{color:'#a32627'}}>{error}</p>}
   {configured===false&&<button type="button" onClick={recheck}>Reverificar disponibilidade</button>}
   {configured===true&&mode==='individual'&&<form onSubmit={e=>void submit(e)}>
    <label style={{display:'block',marginBottom:12}}>Identificador pessoal
     <input required autoComplete="username" value={login} onChange={e=>setLogin(e.target.value)} minLength={3} maxLength={80} style={{width:'100%'}}/>
    </label>
    <label style={{display:'block',marginBottom:12}}>Credencial de acesso
     <input required autoComplete="current-password" type="password" value={passphrase} onChange={e=>setPassphrase(e.target.value)} minLength={32} maxLength={160} style={{width:'100%'}}/>
    </label>
    <button disabled={busy} type="submit">{busy?'Autenticando…':'Entrar'}</button>
   </form>}
   <p style={{fontSize:12,color:'#6b7280'}}>As permissões são validadas no servidor. Acesso de homologação não equivale à produção.</p>
  </section>
 </main>;
}
