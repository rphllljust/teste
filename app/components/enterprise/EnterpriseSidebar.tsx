'use client';
import Link from 'next/link';
import type {LucideIcon} from 'lucide-react';
import {Building2,ClipboardCheck,Command} from 'lucide-react';

/** Business-navigation surface. Modules and permission-aware contents come from the ERP shell. */
const referenceGroupNames:Record<string,string>={
 'INÍCIO E OPERAÇÃO':'Início e operação',
 'COMERCIAL E RELACIONAMENTO':'Comercial e relacionamento',
 'CONTRATOS E SUPRIMENTOS':'Contratos e suprimentos',
 'RECURSOS E LOGÍSTICA':'Recursos e logística',
 'FINANCEIRO E CONTROLADORIA':'Financeiro e controladoria',
 'ADMINISTRAÇÃO E GOVERNANÇA':'Administração e governança',
};

export type EnterpriseSidebarGroup={group:string;items:[string,LucideIcon][]};
export type EnterpriseSidebarProps={
 groups:readonly EnterpriseSidebarGroup[];page:string;open:boolean;
 ordersLoading:boolean;ordersError:boolean;orderTotal:number;
 onNavigate:(module:string)=>void;onClose:()=>void;onOpenPalette:()=>void;
};
export default function EnterpriseSidebar({
 groups,page,open,ordersLoading,ordersError,orderTotal,onNavigate,onClose,onOpenPalette,
}:EnterpriseSidebarProps){
 return <>
      {open && (
        <button
          className="sidebar-scrim"
          aria-label="Fechar navegação"
          onClick={onClose}
        />
      )}
      <aside className={"sidebar " + (open ? "mobile-open" : "")}>
        <Link prefetch={false} className="brand" href="/" aria-label="Cisne início" title="CISNE Rondônia">
          <span className="brand-mark">
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M5 17c0-5 4-6 7-6s4-2 4-4 2-3 3-2-1 3-1 5-1 7-8 7-5 0-5 0Z"/><path d="M5 17 3 20"/></svg>
          </span>
          <span>
            CISNE<small>ERP RONDÔNIA</small>
          </span>
        </Link>
        <div className="company">
          <Building2 size={18} />
          <span>
            Gestão empresarial<small>Dados sob controle de acesso</small>
          </span>
        </div>
        <nav aria-label="Módulos empresariais">
          {groups.map((g) => (
            <div className="nav-group" key={g.group}>
              <p>{referenceGroupNames[g.group]??g.group}</p>
              {g.items.map(([name, Icon]) => (
                <button
                  key={name}
                  onClick={() => onNavigate(name)}
                  className={page === name ? "active" : ""}
                  title={name}
                  aria-label={name}
                  aria-current={page === name ? "page" : undefined}
                >
                  <Icon size={18} />
                  <span>{name}</span>
                  {name === "Ordens de serviço" && (
                    <span className="nav-count">
                      {ordersLoading || ordersError ? "—" : orderTotal}
                    </span>
                  )}
                </button>
              ))}
            </div>
          ))}
        </nav>
        <div className="sidebar-bottom">
          <button type="button" onClick={() => onNavigate("Governança empresarial")} className="enterprise-structure-link" style={{display:"flex",alignItems:"center",gap:8,padding:"10px 12px"}}><Building2 size={17}/> Governança e empresas</button>
          <Link prefetch={false} href="/approvals" className="enterprise-structure-link enterprise-approvals-link"><ClipboardCheck size={17}/> Aprovações</Link>
          <span className="version">
            <span />
            Cisne · Plataforma empresarial
          </span>
          <button
            onClick={onOpenPalette}
          >
            <Command size={17} /> Navegação rápida <kbd>Ctrl K</kbd>
          </button>
        </div>
      </aside>

 </>;
}
