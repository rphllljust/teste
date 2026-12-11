'use client';

import { Building2, ChevronDown } from 'lucide-react';
import Link from 'next/link';
import { moduleGroups } from '../../../lib/navigation/catalog';

/** Shared source of truth with the shell and command palette. */
const domainLabels: Record<string,string> = {
 operations:'Operações',
 commercial:'Comercial',
 supply:'Contratos e compras',
 resources:'Recursos e logística',
 finance:'Financeiro e contábil',
 admin:'Governança',
};
const domains=moduleGroups.map(group=>({
 id:group.id,
 label:domainLabels[group.id]??group.label,
 items:group.items.map(item=>item.label),
}));

export default function EnterpriseGlobalDomainNav({currentPage,navigate}:{
 currentPage:string;navigate:(module:string)=>void
}){
 return <nav className="cisne-enterprise-global-domains" aria-label="Domínios de negócio">
  <div className="cisne-enterprise-global-domains-label"><Building2 size={14} aria-hidden="true"/> ERP Empresarial</div>
  <div className="cisne-enterprise-domain-scroll">
   {domains.map(domain=>{
    const active=domain.items.includes(currentPage);
    return domain.items.length===1?
     <button type="button" className={active?'is-active':''}
      key={domain.id} aria-current={active?'page':undefined}
      onClick={()=>navigate(domain.items[0])}>{domain.label}</button>
      :<details className={active?'is-active':''} key={domain.id}>
        <summary>{domain.label}<ChevronDown size={12} aria-hidden="true"/></summary>
        <div className="cisne-enterprise-domain-dropdown" role="group" aria-label={'Módulos de '+domain.label}>
         {domain.items.map(item=><button key={item} type="button"
          aria-current={currentPage===item?'page':undefined} onClick={e=>{
            e.currentTarget.closest('details')?.removeAttribute('open');navigate(item);
          }}>{item}</button>)}
        </div>
       </details>;
   })}
   <Link href="/approvals" className="cisne-enterprise-approval-direct" aria-label="Fila de aprovações">Aprovações</Link>
  </div>
 </nav>;
}
