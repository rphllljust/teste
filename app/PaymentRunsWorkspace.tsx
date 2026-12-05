'use client';
import {useCallback,useEffect,useMemo,useRef,useState} from 'react';
import {CircleCheck,ClipboardCheck,FileClock,RefreshCw,ShieldAlert,Wallet,ArrowRight} from 'lucide-react';
import {moneyScaled} from '../lib/domain/orders';
import {EnterprisePageHeader} from './components/enterprise/EnterprisePrimitives';
import {updatePayableSelection,buildPaymentRunDraft} from '../lib/ui/payment-run-selection';
import {scaled4ToInput} from '../lib/ui/scaled-money';
import {readApiJson} from '../lib/api/client-response';
import {createEnterpriseReadScope} from '../lib/api/enterprise-read-scope';
import {verifyDocumentReceipt,verifyDocumentStatusReceipt} from '../lib/ui/enterprise-command-receipt';
type Payable={id:string;supplier:string;sourceReference:string;outstandingScaled:string;dueDate:string};
type Run={id:string;reference:string;effectiveDate:string;status:'prepared'|'posted'|'cancelled';
 rowVersion:number;itemCount:number;totalScaled:string;createdAt:string};
type Item={id:string;payableId:string;supplier:string;sourceReference:string;amountScaled:string;
 baselineOutstandingScaled:string;currentOutstandingScaled:string;paymentId:string|null};
type Detail={run:Run;items:Item[];history:{action:string;createdAt:string;correlationId:string}[];warnings:string[]};
type Preflight={runId:string;rowVersion:number;status:string;canExecute:boolean;advisoryOnly:true;
 blockers:{code:string;message:string}[];warnings:string[];
 summary:{itemCount:number;missingCount:number;staleCount:number;collisionCount:number;
 totalScaled:string;accountingPosting:'enabled'|'invalid'|'not_enabled'};generatedAt:string;error?:string};
const money=(s:string)=>moneyScaled(s);
/** Date-only inputs use the user's civil calendar, not a UTC instant. */
const currentDate=()=>{
 const now=new Date();
 const pad=(value:number)=>String(value).padStart(2,'0');
 return now.getFullYear()+'-'+pad(now.getMonth()+1)+'-'+pad(now.getDate());
};
const stateLabel:Record<string,string>={prepared:'Preparado',posted:'Lançado',cancelled:'Cancelado'};
export default function PaymentRunsWorkspace(){
 const [runs,setRuns]=useState<Run[]>([]);
 const [runPage,setRunPage]=useState(1),[runsInfo,setRunsInfo]=useState<{total:number;hasMore:boolean}>({total:0,hasMore:false});
 const [payables,setPayables]=useState<Payable[]>([]);
 const [payablesPage,setPayablesPage]=useState(1);
 const [payablesInfo,setPayablesInfo]=useState<{total:number;hasMore:boolean}>({total:0,hasMore:false});
 const [payablesQuery,setPayablesQuery]=useState('');
 const [appliedPayablesQuery,setAppliedPayablesQuery]=useState('');
 const [amounts,setAmounts]=useState<Record<string,string>>({});
 const [selectedPayables,setSelectedPayables]=useState<Record<string,Payable>>({});
 const [reference,setReference]=useState('');
 const [date,setDate]=useState(currentDate);
 const [detail,setDetail]=useState<Detail|null>(null);
 const [loading,setLoading]=useState(true),[saving,setSaving]=useState(false);
 const [error,setError]=useState(''),[loadError,setLoadError]=useState(''),[message,setMessage]=useState('');
 const [key,setKey]=useState(()=>crypto.randomUUID());
 const [executeKey,setExecuteKey]=useState(()=>crypto.randomUUID());
 const [confirm,setConfirm]=useState(false);
 const [preflight,setPreflight]=useState<Preflight|null>(null);
 const [preflightLoading,setPreflightLoading]=useState(false);
 const [preflightError,setPreflightError]=useState('');
 const listRequest=useRef<AbortController|null>(null);
 const detailRead=useRef(createEnterpriseReadScope());
 const preflightRead=useRef(createEnterpriseReadScope());
 useEffect(()=>()=>{detailRead.current.cancel();preflightRead.current.cancel();},[]);
 useEffect(()=>{
  const timer=setTimeout(()=>setAppliedPayablesQuery(payablesQuery.trim()),250);
  return()=>clearTimeout(timer);
 },[payablesQuery]);
 const load=useCallback(async()=>{
  listRequest.current?.abort();const controller=new AbortController();listRequest.current=controller;
  setLoading(true);setLoadError('');setError('');setRuns([]);setPayables([]);
   setRunsInfo({total:0,hasMore:false});setPayablesInfo({total:0,hasMore:false});
  try{
   const payableParams=new URLSearchParams({state:'outstanding',q:appliedPayablesQuery,
    page:String(payablesPage),pageSize:'50',sort:'dueDate.asc'});
   const [response,payableResponse]=await Promise.all([
    fetch('/api/finance/payment-runs?page='+runPage,{signal:controller.signal,cache:'no-store',credentials:'same-origin'}),
    fetch('/api/payables?'+payableParams,{signal:controller.signal,cache:'no-store',credentials:'same-origin'}),
   ]);
   const [data,payableData]=await Promise.all([
    readApiJson<{items?:Run[];pageInfo?:{total:number;hasMore:boolean}}>(response,'Histórico de lotes indisponível.'),
    readApiJson<{items?:Payable[];pageInfo?:{total:number;hasMore:boolean}}>(payableResponse,'Carteira de obrigações indisponível.'),
   ]);
   if(!Array.isArray(data.items)||typeof data.pageInfo?.hasMore!=='boolean')
    throw Error('Histórico de lotes incompleto.');
   if(!Array.isArray(payableData.items)||typeof payableData.pageInfo?.hasMore!=='boolean')
    throw Error('Carteira de obrigações incompleta.');
   if(controller.signal.aborted)return;
   setRuns(data.items);setRunsInfo(data.pageInfo);
   setPayables(payableData.items);setPayablesInfo(payableData.pageInfo);
  }catch(e){if(!controller.signal.aborted)setLoadError(e instanceof Error?e.message:'Consulta indisponível.');}
  finally{if(!controller.signal.aborted)setLoading(false);}
 },[runPage,payablesPage,appliedPayablesQuery]);
 useEffect(()=>{const timer=setTimeout(()=>void load(),0);return()=>{clearTimeout(timer);listRequest.current?.abort();};},[load]);
 const inspectPreflight=useCallback(async(id:string)=>{
  const controller=preflightRead.current.begin();
  setPreflight(null);setPreflightError('');setPreflightLoading(true);
  try{
   const response=await fetch('/api/finance/payment-runs/'+encodeURIComponent(id)+'/preflight',
    {cache:'no-store',credentials:'same-origin',signal:controller.signal});
   const body=await readApiJson<Preflight>(response,'Pré-validação indisponível.');
   if(!preflightRead.current.isCurrent(controller))return;
   if(typeof body.canExecute!=='boolean'||body.runId!==id||
    !Number.isSafeInteger(body.rowVersion)||!Array.isArray(body.blockers))
    throw Error('Pré-validação divergente do lote selecionado.');
   setPreflight(body);
  }catch(cause){
   if(preflightRead.current.isCurrent(controller))
    setPreflightError(cause instanceof Error?cause.message:'Pré-validação indisponível.');
  }finally{
   if(preflightRead.current.isCurrent(controller))setPreflightLoading(false);
  }
 },[]);
 const open=useCallback(async(id:string)=>{
  const controller=detailRead.current.begin();
  preflightRead.current.cancel();
  setDetail(null);setPreflight(null);setPreflightError('');setPreflightLoading(false);
  setConfirm(false);
  const response=await fetch('/api/finance/payment-runs/'+encodeURIComponent(id),
   {cache:'no-store',credentials:'same-origin',signal:controller.signal});
  const data=await readApiJson<Detail>(response,'Lote indisponível.');
  if(!detailRead.current.isCurrent(controller))return;
  if(data.run?.id!==id||!Array.isArray(data.items)||!Array.isArray(data.history))
   throw Error('Detalhes financeiros divergentes do lote solicitado.');
  setDetail(data);setExecuteKey(crypto.randomUUID());
  await inspectPreflight(id);
 },[inspectPreflight]);
 const draft=useMemo(()=>buildPaymentRunDraft(selectedPayables,amounts,scaled4ToInput),
  [selectedPayables,amounts]);
 async function prepare(e:React.FormEvent){
  e.preventDefault();if(!draft.length||saving)return;
  setSaving(true);setMessage('');setError('');
  try{
   const response=await fetch('/api/finance/payment-runs',{method:'POST',
    headers:{'content-type':'application/json'},
    body:JSON.stringify({id:key,reference,effectiveDate:date,items:draft})});
   const data=await readApiJson<{id?:string}>(response,'Preparação não autorizada.');
   verifyDocumentReceipt(data,key,'Preparação do lote');
   setKey(crypto.randomUUID());setSelectedPayables({});setAmounts({});
   setMessage('Lote preparado no servidor. Nenhum pagamento foi registrado ou transmitido.');
   await load();
   try{await open(key);}
   catch{setError('O lote foi preparado, mas o detalhe não pôde ser consultado. Atualize antes de nova operação.');}
  }catch(cause){setError(cause instanceof Error?cause.message:'Falha ao preparar lote.');}
  finally{setSaving(false);}
 }
 async function command(action:'execute'|'cancel'){
  if(!detail||saving)return;
  if(action==='execute'&&(!confirm||!preflight?.canExecute||
  preflight.runId!==detail.run.id||preflight.rowVersion!==detail.run.rowVersion))return;
  setSaving(true);setError('');setMessage('');
  try{
   const response=await fetch('/api/finance/payment-runs/'+encodeURIComponent(detail.run.id)+'/commands',{
    method:'POST',headers:{'content-type':'application/json'},
    body:JSON.stringify({key:executeKey,action,expectedVersion:detail.run.rowVersion}),
   });
   const receipt=await readApiJson<unknown>(response,'Comando não executado.');
    verifyDocumentStatusReceipt(receipt,detail.run.id,action==='execute'?'posted':'cancelled','Lote de pagamentos');
   setMessage(action==='execute'?
    'Servidor confirmou a execução do lote. Não ocorreu transferência bancária.':
    'Servidor confirmou o cancelamento do lote.');
   try{await Promise.all([open(detail.run.id),load()]);}
   catch{setError('Comando confirmado, mas a atualização do histórico falhou. Consulte novamente antes de outra ação.');}
  }catch(e){setError(e instanceof Error?e.message:'Comando não executado.');}
  finally{setSaving(false);}
 }
 return <div className="cisne-reference-modular-workspace"><EnterprisePageHeader eyebrow="TESOURARIA · OPERAÇÕES TRANSACIONAIS"
   title="Central de lotes de pagamentos"
   description="Prepare, revise e registre múltiplas baixas de fornecedores em uma transação única, com origem persistida."/><section className="enterprise-module worklist cisne-payment-runs cisne-ref-inner-worklist">
  <div className="list-title"><div><h2>Execução financeira controlada</h2>
   <p>O lote não envia ordens ao banco. Executar registra baixas financeiras e os diários previstos nas políticas contábeis ativas.</p></div>
   <button type="button" className="secondary" disabled={loading||saving} onClick={()=>void load()}>
    <RefreshCw size={15}/> Atualizar</button></div>
  <div className="cisne-payment-run-sections">
   <section className="cisne-payment-run-panel" aria-label="Preparar novo lote">
    <h3><Wallet size={16}/> Preparar carteira</h3>
    <form onSubmit={e=>void prepare(e)}>
     <div className="cisne-payment-run-fields">
      <label>Referência documental<input required minLength={3} maxLength={160}
       value={reference} onChange={e=>setReference(e.target.value)}
       placeholder="Ex.: Lote fornecedores semana 48"/></label>
      <label>Data efetiva<input type="date" required value={date} onChange={e=>setDate(e.target.value)}/></label>
     </div>
     <div className="cisne-payment-run-source">
      <strong>Obrigações em aberto · consulta paginada do PostgreSQL</strong>
      <p className="muted">Busque e selecione títulos por página. A seleção de até 50 títulos permanece ao mudar a consulta, sem carregar toda a carteira na memória.</p>
      <label>Buscar fornecedor ou referência
       <input type="search" value={payablesQuery} placeholder="Fornecedor, documento ou ID"
        onChange={e=>{setPayablesQuery(e.target.value);setPayablesPage(1);}}
        onKeyDown={e=>{if(e.key==='Enter')e.preventDefault();}}/>
      </label>
      {loading?<p role="status">Consultando títulos…</p>:
       loadError?<p role="alert">{loadError} <button type="button" onClick={()=>void load()}>Tentar novamente</button></p>:
       payables.length===0?<p>Não há títulos em aberto nesta consulta autorizada. Ajuste o filtro ou consulte as obrigações.</p>:
       <div className="cisne-payment-run-items">
        {payables.map(p=><div key={p.id} className="cisne-payment-run-source-row">
         <label><input type="checkbox" checked={Boolean(selectedPayables[p.id])}
          disabled={!selectedPayables[p.id]&&draft.length>=50}
          onChange={e=>setSelectedPayables(previous=>updatePayableSelection(previous,p,e.target.checked))}/>
          <span><strong>{p.supplier}</strong><small>{p.sourceReference} · vence {p.dueDate}</small></span></label>
         <span>Saldo: <strong>{money(p.outstandingScaled)}</strong></span>
        </div>)}
       </div>}
      {!loadError&&<nav className="pagination" aria-label="Páginas de obrigações em aberto">
       <button type="button" className="secondary" disabled={loading||payablesPage===1}
        onClick={()=>setPayablesPage(p=>Math.max(1,p-1))}>Obrigações anteriores</button>
       <span role="status">Página {payablesPage} · {payablesInfo.total} título(s) na consulta</span>
       <button type="button" className="secondary" disabled={loading||!payablesInfo.hasMore}
        onClick={()=>setPayablesPage(p=>p+1)}>Próximas obrigações</button>
      </nav>}
      {draft.length>0&&<fieldset className="cisne-payment-run-items">
       <legend>Revisão dos {draft.length} títulos selecionados, inclusive de outras páginas</legend>
       {Object.values(selectedPayables).map(p=><div key={p.id} className="cisne-payment-run-source-row">
        <span><strong>{p.supplier}</strong><small>{p.sourceReference} · saldo de referência {money(p.outstandingScaled)}</small></span>
        <label>Valor (R$)<input aria-label={'Valor a pagar · '+p.supplier}
         inputMode="decimal" required placeholder="0.0000"
         value={amounts[p.id]??scaled4ToInput(p.outstandingScaled)}
         onChange={e=>setAmounts(previous=>({...previous,[p.id]:e.target.value}))}/></label>
        <button type="button" className="secondary"
         onClick={()=>setSelectedPayables(previous=>updatePayableSelection(previous,p,false))}>Retirar</button>
       </div>)}
      </fieldset>}
     </div>
     <div className="cisne-payment-run-foot">
      <span>{draft.length} de até 50 título(s) por lote · execução sujeita à conferência dos saldos</span>
      <button className="primary" type="submit" disabled={saving||loading||Boolean(error)||Boolean(loadError)||!draft.length}>
       <ClipboardCheck size={15}/> Preparar lote</button>
     </div>
    </form>
   </section>
   <section className="cisne-payment-run-panel" aria-label="Histórico de lotes">
    <h3><FileClock size={16}/> Lotes persistidos</h3>
    <nav className="pagination" aria-label="Páginas de lotes financeiros">
     <button type="button" className="secondary" disabled={loading||runPage===1} onClick={()=>setRunPage(p=>Math.max(1,p-1))}>Lotes anteriores</button>
     <span role="status">Página {runPage} · {runsInfo.total} lote(s) persistidos</span>
     <button type="button" className="secondary" disabled={loading||!runsInfo.hasMore} onClick={()=>setRunPage(p=>p+1)}>Próximos lotes</button>
    </nav>
    <div className="cisne-payment-run-history">
     {loadError?<p role="alert">Histórico temporariamente indisponível. Atualize a consulta para recuperar os lotes.</p>:
      runs.length===0?<p>Nenhum lote criado nesta empresa.</p>:
      runs.map(run=><button key={run.id} type="button" disabled={saving}
       aria-current={detail?.run.id===run.id?'true':undefined}
       onClick={()=>void open(run.id).catch(e=>setError(String(e)))}>
       <span><strong>{run.reference}</strong><small>{run.effectiveDate} · {run.itemCount} título(s)</small></span>
       <span><strong>{money(run.totalScaled)}</strong><small>{stateLabel[run.status]??run.status}</small></span>
       <ArrowRight size={14}/></button>)}
    </div>
   </section>
  </div>
  {detail&&<section className="cisne-payment-run-detail" aria-label="Inspeção de lote financeiro">
   <header><div><h3>Revisão documental · {detail.run.reference}</h3>
    <p>Estado {stateLabel[detail.run.status]} · versão {detail.run.rowVersion} · registros imutáveis por título</p></div>
    {detail.run.status==='posted'&&<CircleCheck size={20}/>}
   </header>
   <div className="table-wrap"><table><thead><tr><th>Fornecedor / título</th><th>Valor do lote</th>
    <th>Saldo na preparação</th><th>Saldo atual</th><th>Registro</th></tr></thead>
    <tbody>{detail.items.map(item=><tr key={item.id}>
     <td><strong>{item.supplier}</strong><small>{item.sourceReference}</small></td>
     <td>{money(item.amountScaled)}</td><td>{money(item.baselineOutstandingScaled)}</td>
     <td>{money(item.currentOutstandingScaled)}</td>
     <td>{item.paymentId?'Lançado · '+item.paymentId.slice(0,8):'Pendente'}</td></tr>)}</tbody></table></div>
   {detail.run.status==='prepared'&&<section className="cisne-run-preflight" aria-label="Pré-validação de execução">
    <div className="cisne-run-preflight-header">
     <div><strong>Pré-validação transacional</strong>
      <small>Saldos, competência, origem contábil e possíveis colisões.</small></div>
     <button type="button" className="secondary" disabled={preflightLoading||saving}
      onClick={()=>void inspectPreflight(detail.run.id)}>Revalidar lote</button>
    </div>
    {preflightLoading?<p role="status">Conferindo origem e saldo de cada obrigação…</p>:
     preflightError?<p role="alert" className="form-error">{preflightError}</p>:
     preflight?.runId===detail.run.id&&preflight.rowVersion===detail.run.rowVersion?
     <><p className={preflight.canExecute?'cisne-preflight-eligible':'cisne-preflight-blocked'} role="status">
       {preflight.canExecute?'Prévia sem bloqueios detectados':'Execução bloqueada pela pré-validação'}
       {' · '+preflight.summary.itemCount+' título(s) · '+money(preflight.summary.totalScaled)}
      </p>
      {preflight.blockers.length>0&&<ul className="cisne-run-preflight-blockers">
       {preflight.blockers.map(block=><li key={block.code}><strong>{block.code}</strong> — {block.message}</li>)}
      </ul>}
      <details className="finance-source-disclosure"><summary>Escrituração e ressalvas</summary>
       <p>Política de diário: {preflight.summary.accountingPosting==='enabled'?
        'ativa e compatível':preflight.summary.accountingPosting==='invalid'?'inválida':'não habilitada'}.</p>
       {preflight.warnings.map(w=><p key={w}>{w}</p>)}
      </details>
     </>:<p>O lote ainda não tem prévia atual para esta versão.</p>}
   </section>}
   {detail.run.status==='prepared'&&<div className="cisne-payment-run-confirm">
    <p><ShieldAlert size={16}/> A confirmação revalida os saldos atuais e a competência.
     Se qualquer título mudar ou falhar, nenhum pagamento do lote será registrado.</p>
    <label><input type="checkbox" checked={confirm} onChange={e=>setConfirm(e.target.checked)}/>
     Confirmo que revisei os documentos e autorizo o registro interno deste lote.</label>
    <div><button type="button" className="secondary" disabled={saving}
     onClick={()=>void command('cancel')}>Cancelar lote</button>
     <button type="button" className="primary" disabled={saving||!confirm||!preflight?.canExecute||
       preflight.runId!==detail.run.id||preflight.rowVersion!==detail.run.rowVersion}
      onClick={()=>void command('execute')}>Registrar lote integralmente</button></div>
   </div>}
   <footer>Eventos de auditoria: {detail.history.map(h=>h.action+' · '+h.createdAt).join(' | ')}</footer>
  </section>}
  {error&&<p role="alert" className="form-error">{error}</p>}
  {message&&<p role="status" className="linked-info">{message}</p>}
 </section></div>;
}
