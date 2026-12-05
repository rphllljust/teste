'use client';
import Link from 'next/link';
import type {LucideIcon} from 'lucide-react';
import {Building2,Command,Layers} from 'lucide-react';

/** Business-navigation surface. Modules and permission-aware contents come from the ERP shell. */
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
            <Layers size={24} />
          </span>
          <span>
            CISNE<small>RONDÔNIA</small>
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
              <p>{g.group}</p>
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
