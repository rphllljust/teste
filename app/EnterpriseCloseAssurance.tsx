'use client';
import {useState,type CSSProperties} from 'react';
import {ArrowRight,ShieldAlert} from 'lucide-react';
import EnterpriseCloseEvidence from './EnterpriseCloseEvidence';

type Blocker={code:string;count:number};
type Preflight={
 periodStart:string;periodEnd:string;canClose:boolean;blockingInvoices:number;
 unpostedCashEvents:number;unpostedPayables:number;unpostedPayablePayments:number;
 invalidCashLinks:number;invalidPayableLinks:number;invalidPayablePaymentLinks:number;
 unmatchedReceipts:number;unmatchedReceiptsAmountScaled:string;
 unmatchedPayments:number;unmatchedPaymentsAmountScaled:string;
 invalidActiveBankMatches:number;externalBankVerified:boolean;
 tier1Readiness:{ready:boolean;status:'ready'|'blocked';blockers:Blocker[];policy:string};
 advisoryOnly:boolean;error?:string;
};
const names:Record<string,string>={
 blockingInvoices:'Faturas sem diário publicado e conciliado',
 unpostedCashEvents:'Baixas de recebível sem lançamento contábil',
 unpostedPayables:'Obrigações sem diário de reconhecimento',
 unpostedPayablePayments:'Pagamentos sem diário',
 invalidCashLinks:'Baixas com ligação contábil inconsistente',
 invalidPayableLinks:'Obrigações com ligação contábil inconsistente',
 invalidPayablePaymentLinks:'Pagamentos com ligação contábil inconsistente',
 unmatchedReceipts:'Recebimentos sem conciliação bancária ativa',
 unmatchedPayments:'Pagamentos sem conciliação bancária ativa',
 invalidActiveBankMatches:'Conciliações bancárias inválidas ou estornadas',
};
function dates(){
 const now=new Date(),year=now.getFullYear(),month=now.getMonth();
 const start=[year,String(month+1).padStart(2,'0'),'01'].join('-');
 const end=[year,String(month+1).padStart(2,'0'),String(new Date(year,month+1,0).getDate()).padStart(2,'0')].join('-');
 return {start,end};
}
const fld:CSSProperties={padding:8,border:'1px solid #64748b66',borderRadius:7,color:'inherit',background:'transparent'};
export default function EnterpriseCloseAssurance({navigate}:{navigate:(module:string)=>void}){
 const [open,setOpen]=useState(false);
 const [start,setStart]=useState(''),[end,setEnd]=useState('');
 const [current,setCurrent]=useState<Preflight|null>(null),[loading,setLoading]=useState(false),[error,setError]=useState('');
 async function load(){
  if(!start||!end||start>end){setError('Informe uma competência válida.');return;}
  setLoading(true);setError('');setCurrent(null);
  try{
   const q=new URLSearchParams({periodStart:start,periodEnd:end});
   const response=await fetch('/api/finance/periods/preflight?'+q.toString(),{credentials:'same-origin',cache:'no-store'});
   const data=await response.json() as Preflight;
   if(!response.ok)throw Error(data.error||'Pré-fechamento indisponível.');
   setCurrent(data);
  }catch(e){setError(e instanceof Error?e.message:'Falha ao consultar a competência.');}
  finally{setLoading(false);}
 }
 return <section className="enterprise-governance-panel" aria-label="Pré-fechamento financeiro ERP Tier 1" style={{marginBlock:18}}>
  <div style={{display:'flex',justifyContent:'space-between',gap:12,alignItems:'center',flexWrap:'wrap'}}>
   <div><span className="eyebrow">CONTABILIDADE · TESOURARIA · CONTROLES TRANSACIONAIS</span>
    <h2>Pré-fechamento financeiro e reconciliação</h2>
    <p>Bloqueios reais de diários, faturas, contas a pagar e receber, conciliações e estornos, confrontados na competência solicitada.</p>
   </div>
   <button type="button" className="secondary" onClick={()=>{if(!open&&!start){const d=dates();setStart(d.start);setEnd(d.end);}setOpen(v=>!v);}} aria-expanded={open}>
    {open?'Fechar pré-fechamento':'Inspecionar competência'} <ArrowRight size={14}/>
   </button>
  </div>
  {open&&<>
   <div style={{display:'flex',gap:10,flexWrap:'wrap',alignItems:'end',marginBlock:14}}>
    <label>Início <input type="date" style={fld} value={start} onChange={e=>setStart(e.target.value)}/></label>
    <label>Fim <input type="date" style={fld} value={end} onChange={e=>setEnd(e.target.value)}/></label>
    <button type="button" className="secondary" disabled={loading||!start||!end} onClick={()=>void load()}>
     {loading?'Consultando...':'Confrontar todos os livros'}</button>
   </div>
   {error&&<p role="alert" className="form-error">{error}</p>}
   {current&&<>
    <p role="status"><ShieldAlert size={15}/> <strong>{current.tier1Readiness.ready?
      'Sem bloqueios nas verificações internas desta competência':'Fechamento bloqueado pelas inconsistências abaixo'}</strong></p>
    <div className="table-wrap" style={{overflowX:'auto'}}>
     <table><thead><tr><th>Controle obrigatório</th><th>Constatações</th><th>Condição</th></tr></thead>
      <tbody>{Object.entries(names).map(([code,title])=>{
       const value=Number(current[code as keyof Preflight]??0);
       return <tr key={code}><td><strong>{title}</strong><small>{code}</small></td>
        <td>{value}</td><td>{value===0?'Nenhuma exceção detectada':'Regularização obrigatória'}</td></tr>;
      })}</tbody></table>
    </div>
    {current.tier1Readiness.blockers.length>0&&
     <p role="alert"><strong>{current.tier1Readiness.blockers.length} classe(s) de bloqueio.</strong> Corrija os documentos nos módulos de origem, revalide as ligações bancárias e contábeis e consulte novamente.</p>}
    <p><strong>Autorização externa: NÃO COMPROVADA.</strong> Mesmo sem bloqueios internos, esta consulta não verifica extratos de bancos em produção, SEFAZ, auditoria independente ou aprovação por usuário distinto.</p>
    <EnterpriseCloseEvidence key={start+':'+end} periodStart={start} periodEnd={end}/>
    <div style={{display:'flex',gap:8,flexWrap:'wrap'}}>
     <button type="button" className="secondary" onClick={()=>navigate('Fechamentos')}>Consultar períodos contábeis</button>
     <button type="button" className="secondary" onClick={()=>navigate('Tesouraria')}>Abrir Tesouraria</button>
     <button type="button" className="secondary" onClick={()=>navigate('Contabilidade')}>Abrir Contabilidade</button>
    </div>
   </>}
  </>}
 </section>;
}
