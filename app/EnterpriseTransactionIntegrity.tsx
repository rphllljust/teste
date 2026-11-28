'use client';
import {useEffect,useState} from 'react';
import {AlertTriangle,RefreshCw,ShieldCheck} from 'lucide-react';
type Finding={code:string;domain:string;severity:'critical'|'warning';title:string;affected:number};
type Result={status:string;summary:{checks:number;criticalRules:number;warningRules:number;criticalRecords:number;warningRecords:number};findings:Finding[];caution:string;checkedAt:string;error?:string};

/** Real read-only reconciliation of canonical ERP facts across 7 domains. */
export default function EnterpriseTransactionIntegrity(){
 const [open,setOpen]=useState(false),[revision,setRevision]=useState(0);
 const [data,setData]=useState<Result|null>(null),[loading,setLoading]=useState(false),[error,setError]=useState('');
 useEffect(()=>{
  if(!open)return;
  const abort=new AbortController();
  void fetch('/api/enterprise/transaction-integrity',{credentials:'same-origin',cache:'no-store',signal:abort.signal})
   .then(async r=>{const v=await r.json() as Result;if(!r.ok||!v.summary)throw Error(v.error??'Auditoria indisponível.');return v;})
   .then(v=>{if(!abort.signal.aborted){setData(v);setError('');}})
   .catch(e=>{if(!abort.signal.aborted){setData(null);setError(e instanceof Error?e.message:'Auditoria indisponível.');}})
   .finally(()=>{if(!abort.signal.aborted)setLoading(false);});
  return()=>abort.abort();
 },[open,revision]);
 return <section className="enterprise-exception-center" aria-label="Integridade transacional entre módulos">
  <header className="enterprise-exception-heading">
   <div><span className="eyebrow">CONTABILIDADE · ESTOQUE · OS · COMPRAS · TESOURARIA</span>
    <h2><ShieldCheck size={16}/> Auditoria transacional integrada</h2>
    <p>Conferência de 16 invariantes de negócio sobre registros reais do PostgreSQL, sem alterações ou reconciliações fictícias.</p>
   </div>
   <div>
    <button type="button" className="secondary" onClick={()=>{if(!open)setLoading(true);setOpen(v=>!v);}} aria-expanded={open}>
     {open?'Recolher auditoria':'Inspecionar integridade'}
    </button>
    {open&&<button type="button" className="secondary" onClick={()=>{setLoading(true);setRevision(v=>v+1);}} disabled={loading} aria-label="Atualizar auditoria transacional"><RefreshCw size={15}/></button>}
   </div>
  </header>
  {open&&<div className="enterprise-exception-body">
   {loading&&<p role="status">Consultando consistência dos livros, compras, estoque e OS…</p>}
   {error&&<p role="alert" className="form-error">{error} — nenhuma aprovação é inferida.</p>}
   {!loading&&data&&<>
    <p role="status"><strong>{data.summary.criticalRecords} divergências críticas</strong> · {data.summary.warningRecords} alertas · {data.summary.checks} regras conferidas · {data.status}</p>
    <div className="table-wrap"><table>
     <thead><tr><th>Domínio</th><th>Regra de integridade</th><th>Gravidade</th><th>Registros divergentes</th></tr></thead>
     <tbody>{data.findings.map(x=><tr key={x.code}>
      <td>{x.domain}</td><td><strong>{x.title}</strong><small>{x.code}</small></td>
      <td>{x.severity==='critical'?'Crítico':'Atenção'}</td><td>{x.affected===0?'Sem divergência':<><AlertTriangle size={14}/> {x.affected}</>}</td>
     </tr>)}</tbody>
    </table></div>
    <p>{data.caution}</p><small>Verificação: {new Date(data.checkedAt).toLocaleString('pt-BR')}</small>
   </>}
  </div>}
 </section>;
}
