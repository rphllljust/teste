'use client';

import type {ReactNode} from 'react';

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
 * a navegação global, as abas e os rodapés dos módulos não são duplicados.
 * Não utiliza simulações, mocks nem substitui os workspaces React existentes.
 * Todos os filhos continuam donos de suas consultas, formulários e comandos.
 */
export default function CisneReferenceDomainFrame({page,children}:Props){
 if(page==='Visão operacional')return <>{children}</>;
 return <div id="cisne-reference-domain" className="cisne-reference-domain-page">
   <section className="cisne-reference-domain-workarea" aria-label={'Área de trabalho: '+page}>
    {children}
   </section>
  </div>;
}
