'use client';

import type {ReactNode} from 'react';
import {ArrowUpRight, ChevronRight} from 'lucide-react';
import {moduleGroups} from '../lib/navigation/catalog';

type Props={
 page:string;
 description?:string;
 navigate:(module:string)=>void;
 children?:ReactNode;
};

/**
 * Página empresarial REAL. Este frame utiliza a mesma composição do HTML
 * de referência (page > hd > tabs > content), mas NÃO carrega dados,
 * simulações, mocks nem substitui os workspaces React existentes.
 * Todos os filhos continuam donos de suas consultas, formulários e comandos.
 */
export default function CisneReferenceDomainFrame({page,description,navigate,children}:Props){
 if(page==='Visão operacional')return <>{children}</>;
 const group=moduleGroups.find(item=>item.items.some(mod=>mod.label===page));
 const groupTitle=group?.label.replace(/\s+E\s+/g,' e ').toLocaleLowerCase('pt-BR')??'Gestão empresarial';
 const links=group?.items??[];
 return <div id="cisne-reference-domain" className="cisne-reference-domain-page" data-reference-module={group?.id??'enterprise'}>
   <div className="cisne-reference-domain-header hd">
    <div className="cisne-reference-domain-heading">
     <span className="cisne-reference-domain-eyebrow">CISNE RONDÔNIA <ChevronRight size={12} aria-hidden="true"/> {groupTitle}</span>
     <h1>{page}</h1>
     <p>{description??'Acesse registros, decisões e documentos do módulo em seu contexto autorizado.'}</p>
    </div>
    <div className="cisne-reference-domain-context" aria-label="Origem dos dados">
     <span className="cisne-reference-domain-context-dot" aria-hidden="true"/>
     Dados do ERP
    </div>
   </div>
   <nav className="cisne-reference-domain-tabs tabs" aria-label={'Navegação de '+groupTitle}>
    {links.map(link=><button key={link.id} type="button"
      aria-current={link.label===page?'page':undefined}
      className={link.label===page?'on':''}
      onClick={()=>navigate(link.label)}>
      {link.label}
      {link.label===page?<span className="sr-only">, módulo atual</span>:null}
    </button>)}
   </nav>
   <section className="cisne-reference-domain-workarea" aria-label={'Área de trabalho: '+page}>
    {children}
   </section>
   <div className="cisne-reference-domain-bottom">
    <span>Documentos e ações disponíveis conforme a sessão autenticada</span>
    <button type="button" onClick={()=>navigate('Visão operacional')}>
     Voltar à visão operacional <ArrowUpRight size={13} aria-hidden="true"/>
    </button>
   </div>
  </div>;
}
