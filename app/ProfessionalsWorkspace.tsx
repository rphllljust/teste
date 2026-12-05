"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { Plus, RefreshCw, Search, X } from "lucide-react";
import { EnterpriseSmartGrid, type EnterpriseSmartColumn } from "./components/enterprise/EnterpriseSmartGrid";
import {
  EnterprisePageHeader,
  BusinessStatus,
} from "./components/enterprise/EnterprisePrimitives";
type Professional = {
  id: string;
  name: string;
  registration: string;
  specialty: string;
  department: string;
  phone: string | null;
  hourlyCost: number | null;
  status: "active" | "inactive";
  rowVersion: number;
};
type Context = Professional & {
  history: { command: string; createdAt: string }[];
  availableCommands: { id: string; label: string; expectedVersion: number }[];
};
const money = (c: number | null) =>
  c == null
    ? "Não informado"
    : new Intl.NumberFormat("pt-BR", {
        style: "currency",
        currency: "BRL",
      }).format(c / 100);
export default function ProfessionalsWorkspace() {
  const [items, setItems] = useState<Professional[]>([]),
    [q, setQ] = useState(""),
    [status, setStatus] = useState(""),
    [page, setPage] = useState(1),
    [pageInfo, setPageInfo] = useState({page:1,total:0,hasMore:false}),
    [detailTab, setDetailTab] = useState<"summary"|"history">("summary"),
    [loading, setLoading] = useState(true),
    [error, setError] = useState(""),
    [context, setContext] = useState<Context | null>(null),
    [form, setForm] = useState<Professional | true | false>(false),
    [saving, setSaving] = useState(false),
    [message, setMessage] = useState("");
  const listRequest = useRef<AbortController | null>(null);
  const load = useCallback(async () => {
    listRequest.current?.abort();
    const controller = new AbortController();
    listRequest.current = controller;
    setLoading(true);
    setError("");
    try {
      const r = await fetch(
        "/api/professionals?" +
          new URLSearchParams({ q, status, page: String(page), pageSize: "25" }),
        { signal: controller.signal, cache: "no-store" },
      );
      const d = (await r.json()) as { items: Professional[]; pageInfo?: {page:number;total:number;hasMore:boolean}; error?: string };
      if (!r.ok || !Array.isArray(d.items) || !d.pageInfo) throw new Error(d.error || "Consulta paginada de profissionais indisponível.");
      if (controller.signal.aborted) return;
      setItems(d.items);
      setPageInfo(d.pageInfo);
    } catch (e) {
      if (!controller.signal.aborted) setError(e instanceof Error ? e.message : "Profissionais indisponíveis.");
    } finally {
      if (!controller.signal.aborted) setLoading(false);
    }
  }, [q, status, page]);
  useEffect(() => {
    const t = setTimeout(() => void load(), 150);
    return () => { clearTimeout(t); listRequest.current?.abort(); };
  }, [load]);
  async function open(id: string) {
    try {
      const r = await fetch("/api/professionals/" + id);
      const d = (await r.json()) as { professional: Context; error?: string };
      if (!r.ok) throw new Error(d.error);
      setDetailTab("summary");
      setContext(d.professional);
    } catch (e) {
      setMessage(e instanceof Error ? e.message : "Contexto indisponível.");
    }
  }
  async function save(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (saving) return;
    setSaving(true);
    setMessage("");
    const f = new FormData(e.currentTarget);
    const data = {
      name: String(f.get("name")),
      registration: String(f.get("registration")),
      specialty: String(f.get("specialty")),
      department: String(f.get("department")),
      phone: String(f.get("phone") || "").trim() || null,
      hourlyCost: String(f.get("hourlyCost") || "").trim()
        ? Math.round(
            Number(String(f.get("hourlyCost")).replace(",", ".")) * 100,
          )
        : null,
    };
    try {
      const editing = form && form !== true ? form : null;
      const r = await fetch(
        editing
          ? "/api/professionals/" + editing.id + "/commands"
          : "/api/professionals",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(
            editing
              ? {
                  key: crypto.randomUUID(),
                  version: editing.rowVersion,
                  command: "revise",
                  data,
                }
              : { id: crypto.randomUUID(), data },
          ),
        },
      );
      const d = (await r.json()) as { error?: string };
      if (!r.ok) throw new Error(d.error);
      setForm(false);
      if (editing) await open(editing.id);
      await load();
    } catch (e) {
      setMessage(e instanceof Error ? e.message : "Não foi possível salvar.");
    } finally {
      setSaving(false);
    }
  }
  async function toggle() {
    if (!context || saving) return;
    const c = context.availableCommands[0];
    if (!c) { setMessage("Nenhuma transição de situação autorizada para este profissional."); return; }
    setSaving(true);
    setMessage("");
    try {
      const r = await fetch("/api/professionals/" + context.id + "/commands", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          key: crypto.randomUUID(),
          version: c.expectedVersion,
          command: c.id,
        }),
      });
      const d = (await r.json()) as { error?: string };
      if (!r.ok) throw new Error(d.error);
      await open(context.id);
      await load();
    } catch (e) {
      setMessage(
        e instanceof Error ? e.message : "Não foi possível alterar o estado.",
      );
    } finally {
      setSaving(false);
    }
  }
  return (
    <div className="cisne-reference-resource-stack">
    <section className="cisne-ref-verified-metrics" aria-label="Indicadores de profissionais autorizados">
      {[
        {label:'Profissionais no filtro',value:!loading&&!error?pageInfo.total.toLocaleString('pt-BR'):'—',hint:'Consulta autorizada'},
        {label:'Nesta página',value:!loading&&!error?items.length.toLocaleString('pt-BR'):'—',hint:'Registros apresentados'},
        {label:'Profissionais ativos',value:!loading&&!error?items.filter(x=>x.status==='active').length.toLocaleString('pt-BR'):'—',hint:'Na página atual'},
        {label:'Com especialidade',value:!loading&&!error?items.filter(x=>Boolean(x.specialty)).length.toLocaleString('pt-BR'):'—',hint:'Na página atual'},
      ].map(metric=><div className="cisne-ref-verified-kpi" key={metric.label}><small>{metric.label}</small><strong>{metric.value}</strong><span>{metric.hint}</span></div>)}
    </section>
    <section className="worklist business-workspace cisne-ref-inner-worklist" aria-label="Profissionais">
    <header className="list-title">
        <div>
          <h2>Cadastro mestre de profissionais</h2>
          <p>
            Pessoas autorizadas para alocação e apontamentos de execução. Cada
            registro pertence ao contexto empresarial atual.
          </p>
        </div>
        <div className="command-buttons">
          <button
            className="secondary"
            onClick={() => void load()}
            disabled={loading}
          >
            <RefreshCw size={16} />
            Atualizar
          </button>
          <button className="primary" onClick={() => setForm(true)}>
            <Plus size={16} />
            Cadastrar profissional
          </button>
        </div>
      </header>
      <div className="filters">
        <label className="search-input">
          <Search size={16} />
          <input
            aria-label="Buscar profissionais"
            placeholder="Nome, matrícula, especialidade ou departamento"
            value={q}
            onChange={(e) => {setQ(e.target.value);setPage(1);}}
          />
        </label>
        <select
          className="select-filter"
          aria-label="Situação"
          value={status}
          onChange={(e) => {setStatus(e.target.value);setPage(1);}}
        >
          <option value="">Todas as situações</option>
          <option value="active">Ativos</option>
          <option value="inactive">Inativos</option>
        </select>
      </div>
      {loading ? (
        <div className="empty" role="status">
          Consultando profissionais…
        </div>
      ) : error ? (
        <div className="empty" role="alert">
          <p>{error}</p>
          <button className="secondary" onClick={() => void load()}>
            Tentar novamente
          </button>
        </div>
      ) : items.length ? (
        <EnterpriseSmartGrid<Professional> viewId="enterprise-professionals" caption="Profissionais autorizados"
          rows={items} getRowKey={p=>p.id} onOpen={p=>void open(p.id)}
          openLabel={p=>"Abrir profissional "+p.name}
          columns={[
            {key:"name",title:"Profissional",required:true,
             render:p=><span className="enterprise-smart-primary"><strong>{p.name}</strong><small>{p.phone??"Telefone não informado"}</small></span>,
             text:p=>p.name,sortValue:p=>p.name},
            {key:"registration",title:"Matrícula",render:p=>p.registration,text:p=>p.registration,sortValue:p=>p.registration},
            {key:"specialty",title:"Especialidade",render:p=>p.specialty,text:p=>p.specialty,sortValue:p=>p.specialty},
            {key:"department",title:"Departamento",render:p=>p.department,text:p=>p.department,sortValue:p=>p.department},
            {key:"cost",title:"Custo/hora",render:p=>money(p.hourlyCost),text:p=>money(p.hourlyCost),align:"end" as const,
             sortValue:p=>p.hourlyCost},
            {key:"state",title:"Situação",render:p=><span className={"badge status-"+p.status}>{p.status==="active"?"Ativo":"Inativo"}</span>,
             text:p=>p.status==="active"?"Ativo":"Inativo",sortValue:p=>p.status},
          ] satisfies EnterpriseSmartColumn<Professional>[]}/>
      ) : (
        <div className="empty">
          <h3>{page===1?"Nenhum profissional cadastrado":"Nenhum profissional nesta página"}</h3>
          <p>{page===1?"Cadastre a primeira pessoa autorizada para execução.":"Retorne à página anterior ou refine os filtros."}</p>
          <button className="primary" onClick={() => setForm(true)}>
            <Plus size={16} />
            Cadastrar profissional
          </button>
        </div>
      )}
      <footer className="table-footer">
        <span>{items.length} de {pageInfo.total} profissionais autorizados · página {pageInfo.page}</span>
        <span>Dados persistidos · controle por empresa</span>
        <nav className="pagination" aria-label="Páginas de profissionais">
          <button type="button" className="secondary" disabled={loading||page===1}
            onClick={()=>setPage(value=>Math.max(1,value-1))}>Anterior</button>
          <button type="button" className="secondary" disabled={loading||!pageInfo.hasMore}
            onClick={()=>setPage(value=>value+1)}>Próxima</button>
        </nav>
      </footer>
      {context && (
        <div className="overlay">
          <aside
            className="drawer"
            role="dialog"
            aria-modal="true"
            aria-label="Object Page do profissional"
          >
            <header>
              <span className="eyebrow">OBJECT PAGE · PROFISSIONAL</span>
              <button
                className="icon-button"
                aria-label="Fechar"
                onClick={() => setContext(null)}
              >
                <X size={20} />
              </button>
            </header>
            <BusinessStatus status={context.status === "active" ? "approved" : "blocked"} label={context.status === "active" ? "Ativo" : "Inativo"} />
            <h2>{context.name}</h2>
            <p className="muted">Matrícula {context.registration}</p>
            <nav className="tabs" aria-label="Seções do profissional">
              <button type="button" className={detailTab==="summary"?"selected":""}
                aria-current={detailTab==="summary"?"page":undefined} onClick={()=>setDetailTab("summary")}>Resumo</button>
              <button type="button" className={detailTab==="history"?"selected":""}
                aria-current={detailTab==="history"?"page":undefined} onClick={()=>setDetailTab("history")}>Histórico</button>
            </nav>
            {detailTab==="summary" && <dl>
              <div>
                <dt>Especialidade</dt>
                <dd>{context.specialty}</dd>
              </div>
              <div>
                <dt>Departamento</dt>
                <dd>{context.department}</dd>
              </div>
              <div>
                <dt>Telefone</dt>
                <dd>{context.phone ?? "Não informado"}</dd>
              </div>
              <div>
                <dt>Custo operacional</dt>
                <dd>{money(context.hourlyCost)}</dd>
              </div>
            </dl>}
            <div className="command-buttons">
              <button
                className="secondary"
                disabled={saving}
                onClick={() => setForm(context)}
              >
                Editar cadastro
              </button>
              <button
                className="secondary"
                disabled={saving || !context.availableCommands.length}
                onClick={() => void toggle()}
              >
                {context.availableCommands[0]?.label ?? "Sem ação autorizada"}
              </button>
            </div>
            {detailTab==="history" && <section className="drawer-section">
            <h3 className="drawer-section-title">Histórico auditável</h3>
            {context.history.length ? (
              context.history.map((h, i) => (
                <div className="event-row" key={i}>
                  <span>
                    {h.command === "register"
                      ? "Cadastro registrado"
                      : h.command === "revise"
                        ? "Cadastro atualizado"
                        : h.command === "activate"
                          ? "Profissional ativado"
                          : "Profissional desativado"}
                  </span>
                  <small>
                    {new Intl.DateTimeFormat("pt-BR", {
                      dateStyle: "short",
                      timeStyle: "short",
                    }).format(new Date(h.createdAt))}
                  </small>
                </div>
              ))
            ) : (
              <p className="muted">Nenhum evento disponível.</p>
            )}
            </section>}
            {message && <p role="alert" className="form-error">{message}</p>}
          </aside>
        </div>
      )}
      {form !== false && (
        <div className="overlay modal-overlay">
          <section
            className="modal"
            role="dialog"
            aria-modal="true"
            aria-label="Cadastro de profissional"
          >
            <header>
              <h2>
                {form === true
                  ? "Cadastrar profissional"
                  : "Editar profissional"}
              </h2>
              <button
                className="icon-button"
                disabled={saving}
                aria-label="Fechar"
                onClick={() => setForm(false)}
              >
                <X size={20} />
              </button>
            </header>
            <form onSubmit={save}>
              <label>
                Nome completo
                <input
                  name="name"
                  required
                  minLength={2}
                  maxLength={160}
                  defaultValue={form !== true ? form.name : ""}
                />
              </label>
              <label>
                Matrícula
                <input
                  name="registration"
                  required
                  maxLength={80}
                  defaultValue={form !== true ? form.registration : ""}
                />
              </label>
              <label>
                Especialidade
                <input
                  name="specialty"
                  required
                  minLength={2}
                  maxLength={120}
                  defaultValue={form !== true ? form.specialty : ""}
                />
              </label>
              <label>
                Departamento
                <input
                  name="department"
                  required
                  minLength={2}
                  maxLength={120}
                  defaultValue={form !== true ? form.department : ""}
                />
              </label>
              <label>
                Telefone
                <input
                  name="phone"
                  maxLength={40}
                  defaultValue={form !== true ? (form.phone ?? "") : ""}
                />
              </label>
              <label>
                Custo/hora (R$)
                <input
                  name="hourlyCost"
                  inputMode="decimal"
                  placeholder="Opcional"
                  defaultValue={
                    form !== true && form.hourlyCost != null
                      ? (form.hourlyCost / 100).toFixed(2).replace(".", ",")
                      : ""
                  }
                />
              </label>
              {message && (
                <p className="form-error" role="alert">
                  {message}
                </p>
              )}
              <footer>
                <button
                  type="button"
                  className="secondary"
                  disabled={saving}
                  onClick={() => setForm(false)}
                >
                  Cancelar
                </button>
                <button className="primary" disabled={saving}>
                  {saving ? "Salvando…" : "Salvar profissional"}
                </button>
              </footer>
            </form>
          </section>
        </div>
      )}
    </section>
    </div>
  );
}
