'use client';
import Link from 'next/link';
import {Building2,LockKeyhole,RefreshCw,ShieldAlert} from 'lucide-react';

export type AccessMode='authentication'|'membership'|'failure';
type Props={mode:AccessMode;title:string;description:string;onRetry?:()=>void};

/** Presentation only: a failed read is never interpreted as zero memberships or zero business data. */
export default function EnterpriseAccessNotice({mode,title,description,onRetry}:Props){
 const Icon=mode==='membership'?Building2:mode==='authentication'?LockKeyhole:ShieldAlert;
 const eyebrow=mode==='membership'?'CONTEXTO EMPRESARIAL AUSENTE':
   mode==='authentication'?'AUTENTICAÇÃO NECESSÁRIA':'CONSULTA NÃO CONFIRMADA';
 return <section className={'cisne-access-notice cisne-access-'+mode}
   role={mode==='failure'?'alert':'status'} aria-label={title}>
   <span className="cisne-access-notice-icon"><Icon size={21} aria-hidden="true"/></span>
   <div className="cisne-access-notice-copy"><span className="eyebrow">{eyebrow}</span><h3>{title}</h3><p>{description}</p></div>
   <div className="cisne-access-notice-actions">
    {mode==='authentication'&&<Link href="/staging-login" className="cisne-access-primary">Entrar no CISNE HML</Link>}
    {mode==='membership'&&<Link href="/#Governan%C3%A7a%20empresarial" className="cisne-access-primary">Consultar empresas e permissões</Link>}
    {onRetry&&<button type="button" className="secondary" onClick={onRetry}><RefreshCw size={15} aria-hidden="true"/> Tentar novamente</button>}
   </div>
 </section>;
}
