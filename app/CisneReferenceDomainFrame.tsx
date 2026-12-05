'use client';

import type {ReactNode} from 'react';
import {ArrowUpRight} from 'lucide-react';

type Props={
 page:string;
 description?:string; // compatível com o shell; o título permanece no workspace real
 navigate:(module:string)=>void;
 children:ReactNode;
};

/**
 * Página empresarial REAL. Este frame utiliza a mesma composição do HTML
 * de referência (page > workarea), mas NÃO carrega dados ou títulos.
 * Cada módulo permanece responsável por seu único título e respectivas ações;
 * a navegação global e as abas internas já existentes não são duplicadas.
 * Não utiliza simulações, mocks nem substitui os workspaces React existentes.
 * Todos os filhos continuam donos de suas consultas, formulários e comandos.
 */
export default function CisneReferenceDomainFrame({page,navigate,children}:Props){
 if(page==='Visão operacional')return <>{children}</>;
 return <div id="cisne-reference-domain" className="cisne-reference-domain-page">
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
