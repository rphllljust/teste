'use client';
import {useEffect,useMemo,useState,type CSSProperties} from 'react';
import {ArrowRight,RefreshCcw} from 'lucide-react';

type Mode='o2c'|'p2p';
type O2C={id:string;title:string;client:string;status:string;contractStatus:string|null;dueDate:string|null;
 measurementCount:number;approvedMeasurements:number;draftMeasurements:number;measurementScaled:string;
 invoiceCount:number;billedScaled:string;invoicesWithoutReceivable:number;invoicesWithoutVerifiedJournal:number;
 openReceivableScaled:string;receivedScaled:string;unmatchedReceipts:number;receiptsWithoutVerifiedJournal:number;
 stage:string;reasons:string[];requiresAction:boolean};
type P2P={id:string;reference:string;supplier:string;status:string;expectedOn:string|null;payableDueOn:string|null;
 acceptedQuantity:string;orderedQuantity:string;outstandingScaled:string;orderScaled:string;
 accrualVerified:boolean;unmatchedPayments:number;flags:string[];delivery:{state:string};payment:{state:string}};
type Page<T>={items:T[];pageInfo:{page:number;pageSize:number;total:number;hasMore:boolean};
 warnings:string[];error?:string};
const stageNames:Record<string,string>={operational:'Operação',awaiting_billing:'Medição/faturamento',
 collection:'Cobrança',financial_exception:'Pendência financeira',internally_settled:'Liquidação interna comprovada',
 awaiting_receivable:'Aguardando título a receber',awaiting_gl:'Pendente de diário contábil',
 awaiting_reconciliation:'Aguardando conciliação bancária'};
const reasons:Record<string,string>={
 cancelled_contract_active_os:'Contrato cancelado com OS ativa',
 completed_without_measurement:'OS concluída sem medição',
 measurement_pending_approval:'Medição pendente de aprovação',
 approved_not_billed:'Medição aprovada não faturada',
 invoice_without_receivable:'Fatura sem título a receber',
 invoice_receivable_amount_mismatch:'Valor da fatura e do recebível divergente',
 invoice_before_operational_acceptance:'Fatura antes da conclusão operacional',
 invoice_without_active_receipt:'Fatura sem recebimento ativo',
 invoice_without_approved_measurement:'Fatura sem medição aprovada',
 receivable_oversettled:'Recebível pago além do saldo',
 invoice_without_posted_journal:'Fatura sem diário válido',
 cash_without_bank_reconciliation:'Baixa sem conciliação bancária',
 cash_without_posted_journal:'Baixa sem diário contábil',
 open_receivable_balance:'Saldo a receber aberto',
};
const style:CSSProperties={padding:'8px 10px',borderRadius:7,border:'1px solid #64748b66',background:'transparent',color:'inherit'};
function cash(value:string|undefined){
 try{
  const n=BigInt(value??'0'),negative=n<0n,abs=negative?-n:n;
  const unit=abs/10000n,frac=(abs%10000n).toString().padStart(4,'0');
  const cents=frac.slice(0,2),rest=frac.slice(2);
  return (negative?'-':'')+'R$ '+new Intl.NumberFormat('pt-BR').format(unit)+','+
   cents+(rest!=='00'?rest:'');
 }catch{return '—';}
}
export default function EnterpriseProcessWorklist({navigate,onOpenOrder}:{
 navigate:(screen:string,id?:string)=>void;onOpenOrder:(id:string)=>void;
}){
 const [open,setOpen]=useState(false),[mode,setMode]=useState<Mode>('o2c');
 const [search,setSearch]=useState(''),[state,setState]=useState('all'),[exception,setException]=useState('all');
 const [page,setPage]=useState(1),[revision,setRevision]=useState(0);
 const [o2c,setO2c]=useState<Page<O2C>|null>(null),[p2p,setP2p]=useState<Page<P2P>|null>(null);
 const [error,setError]=useState(''),[loading,setLoading]=useState(false);
 useEffect(()=>{
  if(!open)return;
  const controller=new AbortController();
  const timer=setTimeout(async()=>{
   try{
    const p=new URLSearchParams({q:search,page:String(page)});
    if(mode==='o2c'){
     p.set('state',state);p.set('exception',exception);p.set('pageSize','25');
    }else p.set('status',state);
    const url=mode==='o2c'?'/api/enterprise/order-to-cash?'+p:'/api/enterprise/procure-to-pay/portfolio?'+p;
    const response=await fetch(url,{cache:'no-store',credentials:'same-origin',signal:controller.signal});
    const data=await response.json() as (Page<O2C>&Page<P2P>);
    if(!response.ok)throw Error(data.error||'Falha na consulta empresarial.');
    if(!controller.signal.aborted){
     if(mode==='o2c')setO2c(data);
     else setP2p(data);
     setError('');setLoading(false);
    }
   }catch(e){if(!controller.signal.aborted){setError(e instanceof Error?e.message:'Consulta indisponível.');setLoading(false);}}
  },200);
  return()=>{clearTimeout(timer);controller.abort();};
 },[open,mode,search,state,exception,page,revision]);
 const dataset=mode==='o2c'?o2c:p2p;
 const total=dataset?.pageInfo.total??0;
 const totalPages=Math.max(1,Math.ceil(total/(mode==='o2c'?25:25)));
 const reset=(type:Mode)=>{setMode(type);setSearch('');setState('all');setException('all');setPage(1);setLoading(true);};
 const chosen=useMemo(()=>mode==='o2c'?o2c:p2p,[mode,o2c,p2p]);
 return <section className="enterprise-governance-panel" aria-label="Worklist transacional de ponta a ponta" style={{marginBlock:18}}>
  <div style={{display:'flex',gap:12,alignItems:'center',justifyContent:'space-between',flexWrap:'wrap'}}>
   <div><span className="eyebrow">EXECUÇÃO E GOVERNANÇA CORPORATIVA</span>
    <h2>Worklist de jornadas comerciais e financeiras</h2>
    <p>Consulte evidências reais e exceções por processo. Medição, fatura, recebível, baixa, banco e contabilidade são verificações distintas.</p>
   </div>
   <button type="button" className="secondary" aria-expanded={open} onClick={()=>{setOpen(!open);if(!open)setLoading(true);}}>
    {open?'Fechar Worklist':'Abrir Worklist de processos'} <ArrowRight size={15}/>
   </button>
  </div>
  {open&&<div>
   <nav aria-label="Fluxos empresariais" style={{display:'flex',gap:8,marginBlock:12,flexWrap:'wrap'}}>
    <button type="button" className={mode==='o2c'?'primary':'secondary'} aria-pressed={mode==='o2c'}
     onClick={()=>reset('o2c')}>Venda → OS → Caixa</button>
    <button type="button" className={mode==='p2p'?'primary':'secondary'} aria-pressed={mode==='p2p'}
     onClick={()=>reset('p2p')}>Compras → AP → Pagamentos</button>
    <button type="button" className="secondary" disabled={loading} onClick={()=>{setLoading(true);setRevision(n=>n+1);}}>
     <RefreshCcw size={14}/> Revalidar</button>
   </nav>
   <div style={{display:'flex',gap:10,alignItems:'end',flexWrap:'wrap',marginBlock:12}}>
    <label>Busca <input style={style} aria-label="Buscar na carteira" placeholder="Cliente, OS, fornecedor ou referência"
      value={search} onChange={e=>{setPage(1);setSearch(e.target.value);}}/></label>
    <label>Estado <select style={style} value={state} onChange={e=>{setPage(1);setState(e.target.value);}}>
     {(mode==='o2c'?[
      ['all','Todos'],['draft','Rascunho'],['authorized','Autorizadas'],['executing','Em execução'],
      ['completed','Concluídas'],['cancelled','Canceladas'],
     ]:[
      ['all','Todos'],['draft','Rascunho'],['approved','Aprovados'],['received','Recebidos'],['cancelled','Cancelados'],
     ]).map(([key,label])=><option key={key} value={key}>{label}</option>)}</select></label>
    {mode==='o2c'&&<label>Impedimento <select style={style} value={exception} onChange={e=>{setPage(1);setException(e.target.value);}}>
     {[
      ['all','Todos'],['execution','OS sem medição'],['billing','Medição aprovada sem fatura'],
      ['receivable','Fatura sem título'],['bank','Caixa sem conciliação'],['accounting','Fatura sem diário'],
     ].map(([key,label])=><option key={key} value={key}>{label}</option>)}</select></label>}
   </div>
   {loading&&<p role="status">Consultando PostgreSQL com isolamento por proprietário...</p>}
   {error&&<p role="alert" className="form-error">{error}</p>}
   {chosen&&<>
    <p><strong>{total} processos</strong> · página {page} de {totalPages} · Fonte: documentos persistidos, não estimativas visuais.</p>
    {mode==='o2c'&&o2c&&<div className="table-wrap" style={{overflowX:'auto'}}>
     <table><thead><tr><th>OS / Cliente</th><th>Operação</th><th>Medição</th><th>Faturamento</th><th>Caixa/Saldo</th><th>Exceções</th><th>Dossiê</th></tr></thead>
      <tbody>{o2c.items.map(item=><tr key={item.id}>
       <td><strong>{item.title}</strong><small>{item.client}</small><small>{item.id.slice(0,8)}</small></td>
       <td><strong>{item.status}</strong><small>Contrato: {item.contractStatus??'não vinculado'}</small></td>
       <td>{item.measurementCount} medição(ões)<small>{cash(item.measurementScaled)} · {item.approvedMeasurements} aprovada(s)</small></td>
       <td>{item.invoiceCount} fatura(s)<small>{cash(item.billedScaled)}</small></td>
       <td>{cash(item.receivedScaled)} recebido<small>Saldo: {cash(item.openReceivableScaled)}</small></td>
       <td><strong>{stageNames[item.stage]??item.stage}</strong>
        {item.reasons.length?item.reasons.map(reason=><small key={reason}>{reasons[reason]??reason}</small>):<small>Sem exceção detectada nesta projeção</small>}
       </td>
       <td><button type="button" className="secondary" onClick={()=>onOpenOrder(item.id)}>Abrir OS</button></td>
      </tr>)}</tbody>
     </table>{o2c.items.length===0&&<p>Nenhuma OS atende aos filtros. Não foram criados dados para preencher o painel.</p>}
    </div>}
    {mode==='p2p'&&p2p&&<div className="table-wrap" style={{overflowX:'auto'}}>
     <table><thead><tr><th>Pedido / Fornecedor</th><th>Recebimento físico</th><th>Custo</th><th>A pagar</th><th>Contabilidade</th><th>Exceções</th></tr></thead>
      <tbody>{p2p.items.map(item=><tr key={item.id}>
       <td><strong>{item.reference}</strong><small>{item.supplier}</small><small>{item.status}</small></td>
       <td>{item.acceptedQuantity} / {item.orderedQuantity}<small>Prazo: {item.expectedOn??'não informado'} · {item.delivery.state}</small></td>
       <td>{cash(item.orderScaled)}</td>
       <td>{cash(item.outstandingScaled)}<small>Vencimento: {item.payableDueOn??'não informado'}</small></td>
       <td>{item.accrualVerified?'Diário reconhecido':'Reconhecimento não comprovado'}
        <small>{item.unmatchedPayments} pagamento(s) sem conciliação</small></td>
       <td>{item.flags.length?item.flags.map(flag=><small key={flag}>{flag}</small>):'Sem exceção documental detectada'}</td>
      </tr>)}</tbody>
     </table>{p2p.items.length===0&&<p>Nenhum pedido de compra atende aos filtros da carteira.</p>}
     <button type="button" className="secondary" onClick={()=>navigate('Suprimentos')}>Abrir módulo de Suprimentos</button>
    </div>}
    <div style={{display:'flex',justifyContent:'space-between',gap:10,alignItems:'center',flexWrap:'wrap',marginBlock:12}}>
     <span>Resultados da página {page}, limitados a 25 processos.</span>
     <div style={{display:'flex',gap:8}}>
      <button type="button" className="secondary" disabled={page===1} onClick={()=>{setPage(n=>n-1);setLoading(true);}}>Anterior</button>
      <button type="button" className="secondary" disabled={!dataset?.pageInfo.hasMore} onClick={()=>{setPage(n=>n+1);setLoading(true);}}>Próxima</button>
     </div>
    </div>
    <p style={{fontSize:12,opacity:.82}}>Esta visão não comprova autorização tributária, transmissão bancária, fechamento contábil ou aceite do cliente. Consulte os documentos oficiais e a matriz ERP Tier 1 antes de aprovar qualquer processo.</p>
   </>}
  </div>}
 </section>;
}
