'use client';
import {useCallback,useEffect,useState,type FormEvent} from 'react';
import {enterpriseApi,useEnterpriseCommand} from './useEnterpriseCommand';
type Settlement={id:string;kind:'receipt'|'reversal';amountScaled:string;effectiveDate:string;
 reference:string;reversesId:string|null;createdAt:string;journalId:string|null;reversed:boolean};
type Receivable={id:string;principalScaled:string;outstandingScaled:string;dueDate:string;
 invoiceId:string;orderId:string;contractId:string|null};
type Ledger={receivable:Receivable;items:Settlement[];pageInfo:{page:number;total:number;hasMore:boolean}};
type Plan={id:string;receivableId:string;collectionCaseId:string|null;reference:string;
 status:'active'|'cancelled';rowVersion:number;totalPlannedScaled:string;
 outstandingScaled:string;planExceedsCurrentOutstanding:boolean;
 lines:Array<{id:string;dueOn:string;amountScaled:string;position:number}>};
type Plans={items:Plan[];pageInfo:{total:number;hasMore:boolean}};
type Line={id:string;dueOn:string;amount:string};
const nextLine=():Line=>({id:crypto.randomUUID(),dueOn:'',amount:''});
const scaled=(s:string):string=>{
 const value=s.trim();
 if(!/^(?:0|[1-9]\d{0,9})(?:[,.]\d{1,4})?$/.test(value))throw Error('Valor deve usar reais e até 4 decimais.');
 const [whole,fraction='']=value.split(/[,.]/);
 const n=BigInt(whole)*10000n+BigInt(fraction.padEnd(4,'0')||'0');
 if(n<=0n||n>2147483647n)throw Error('Valor maior que o limite aceito.');
 return n.toString();
};
const money=(s:string)=>new Intl.NumberFormat('pt-BR',{style:'currency',currency:'BRL'}).format(Number(s)/10000);
export default function ReceivableLifecyclePanel({caseId,receivableId,onRefresh,onOpenOrder}:{
 caseId:string;receivableId:string;onRefresh?:()=>void;onOpenOrder?:(id:string)=>void;
}){
 const {run}=useEnterpriseCommand();
 const [ledger,setLedger]=useState<Ledger|null>(null),[plans,setPlans]=useState<Plans|null>(null);
 const [page,setPage]=useState(1),[planPage,setPlanPage]=useState(1),[revision,setRevision]=useState(0);
 const [busy,setBusy]=useState(false),[loading,setLoading]=useState(true),[error,setError]=useState(''),[notice,setNotice]=useState('');
 const [action,setAction]=useState<'receipt'|'reversal'|'plan'|null>(null),[reversing,setReversing]=useState<Settlement|null>(null);
 const [planId,setPlanId]=useState(()=>crypto.randomUUID()),[lines,setLines]=useState<Line[]>([nextLine()]);
 const load=useCallback(async(signal?:AbortSignal)=>{
  const [ledger,plans]=await Promise.all([
   enterpriseApi<Ledger>('/api/receivables/'+encodeURIComponent(receivableId)+'/settlements?page='+page,{signal}),
   enterpriseApi<Plans>('/api/finance/receivables/installments?'+new URLSearchParams({page:String(planPage),
    status:'all',receivableId}),{signal})
  ]);
  if(ledger.receivable?.id!==receivableId)throw Error('Título divergente devolvido pelo servidor.');
   if(!signal?.aborted){setLedger(ledger);setPlans(plans);}
 },[receivableId,page,planPage]);
 useEffect(()=>{const c=new AbortController();queueMicrotask(()=>{if(c.signal.aborted)return;setLoading(true);setError('');setLedger(null);setPlans(null);
  void load(c.signal).catch(e=>{if(!c.signal.aborted)setError(e instanceof Error?e.message:'Recebível indisponível.');})
   .finally(()=>{if(!c.signal.aborted)setLoading(false);});});return()=>c.abort();
 },[load,revision]);
 const mutate=async(url:string,body:Record<string,unknown>)=>{
  if(busy)return false;
  setBusy(true);setError('');setNotice('');
  try{
   const result=await run<{ok?:boolean}>(url,body);
   if(!result.ok)throw Error('Comando financeiro não confirmado no servidor.');
   setNotice('Efeito financeiro persistido. O título será recarregado do livro de baixas.');
   setRevision(v=>v+1);onRefresh?.();return true;
  }catch(e){setError(e instanceof Error?e.message:'Operação recusada. Confira o saldo e a competência.');return false;}
  finally{setBusy(false);}
 };
 async function register(e:FormEvent<HTMLFormElement>){
  e.preventDefault();if(busy||loading||ledger?.receivable.id!==receivableId)return;
  const f=new FormData(e.currentTarget);
  try{
   const amount=String(f.get('amount')||'');
   if(BigInt(scaled(amount))>BigInt(ledger.receivable.outstandingScaled))
    throw Error('A baixa não pode exceder o saldo atual do título.');
   const done=await mutate('/api/receivables/'+receivableId+'/settlements',{
    command:'record_receipt',amount,effectiveDate:String(f.get('effectiveDate')),
    reference:String(f.get('reference'))});
   if(done)setAction(null);
  }catch(e){setError(e instanceof Error?e.message:'Valor inválido.');}
 }
 async function reverse(e:FormEvent<HTMLFormElement>){
  e.preventDefault();if(busy||loading||ledger?.receivable.id!==receivableId||!reversing)return;
  const f=new FormData(e.currentTarget);
  const done=await mutate('/api/receivables/'+receivableId+'/settlements',{
   command:'reverse_receipt',reversesId:reversing.id,effectiveDate:String(f.get('effectiveDate')),
   reference:String(f.get('reference'))});
  if(done){setReversing(null);setAction(null);}
 }
 async function createPlan(e:FormEvent<HTMLFormElement>){
  e.preventDefault();if(busy||loading||ledger?.receivable.id!==receivableId)return;
  const f=new FormData(e.currentTarget);
  try{
   if(lines.some(l=>!l.dueOn||!l.amount))throw Error('Preencha os valores e vencimentos.');
   const ordered=[...lines].sort((a,b)=>a.dueOn.localeCompare(b.dueOn));
   if(new Set(ordered.map(l=>l.dueOn)).size!==ordered.length)throw Error('Vencimentos devem ser únicos.');
   const mapped=ordered.map(l=>({id:l.id,dueOn:l.dueOn,amountScaled:scaled(l.amount)}));
   const sum=mapped.reduce((v,l)=>v+BigInt(l.amountScaled),0n);
   if(sum>BigInt(ledger.receivable.outstandingScaled))throw Error('A soma supera o saldo do recebível.');
   const done=await mutate('/api/finance/receivables/installments',{
    action:'create',id:planId,receivableId,collectionCaseId:caseId,
    reference:String(f.get('reference')),lines:mapped});
   if(done){setPlanId(crypto.randomUUID());setLines([nextLine()]);setAction(null);}
  }catch(e){setError(e instanceof Error?e.message:'Parcelas inválidas.');}
 }
 async function cancelPlan(p:Plan){
  const done=await mutate('/api/finance/receivables/installments',{
   action:'cancel',id:p.id,expectedVersion:p.rowVersion});
  if(done)setAction(null);
 }
 return <section className="linked-info" aria-label="Recebível, baixas e parcelas">
  <div className="list-title"><div><h3>Recebível e continuidade financeira</h3>
   <p>Baixas e estornos são transações reais. Parcelas representam planejamento, não pagamento bancário.</p></div>
   <button className="secondary" type="button" disabled={busy||loading} onClick={()=>setRevision(n=>n+1)}>Atualizar saldos</button></div>
  {loading&&<p role="status">Conferindo títulos, baixas e parcelas…</p>}
  {error&&<p className="form-error" role="alert">{error}</p>}{notice&&<p role="status">{notice}</p>}
  {ledger?.receivable.id===receivableId&&<><p>Saldo devedor <strong>{money(ledger.receivable.outstandingScaled)}</strong>
    {' · '} principal {money(ledger.receivable.principalScaled)} · vencimento {ledger.receivable.dueDate}</p>
   <p>Fatura {ledger.receivable.invoiceId.slice(0,8)} · contrato {ledger.receivable.contractId?.slice(0,8)??'não vinculado'}</p>
   {onOpenOrder&&<button type="button" className="secondary" onClick={()=>onOpenOrder(ledger.receivable.orderId)}>Abrir OS de origem</button>}
   {BigInt(ledger.receivable.outstandingScaled)>0n&&<div className="worklist-tools">
    <button type="button" className="primary" disabled={busy} onClick={()=>setAction('receipt')}>Registrar baixa parcial</button>
    <button type="button" className="secondary" disabled={busy} onClick={()=>setAction('plan')}>Planejar parcelas</button>
   </div>}
   <h4>Baixas e estornos documentados</h4>
   {ledger.items.length===0?<p>Nenhum recebimento registrado neste título.</p>:
    ledger.items.map(s=><article className="event-row" key={s.id}>
     <strong>{s.kind==='receipt'?'Baixa':'Estorno'} · {money(s.amountScaled)}</strong>
     <small>{s.effectiveDate} · {s.reference} · {s.journalId?'diário '+s.journalId.slice(0,8):'sem contabilização vinculada'}</small>
     {s.kind==='receipt'&&!s.reversed&&<button type="button" className="secondary" disabled={busy} onClick={()=>{setReversing(s);setAction('reversal');}}>Estornar baixa</button>}
     {s.reversesId&&<small>Baixa original: {s.reversesId.slice(0,8)}</small>}
    </article>)}
   <div className="pagination"><span>Baixas · página {page} · {ledger.pageInfo.total} eventos</span>
    <button type="button" className="secondary" disabled={page<=1||loading} onClick={()=>setPage(n=>n-1)}>Anterior</button>
    <button type="button" className="secondary" disabled={!ledger.pageInfo.hasMore||loading} onClick={()=>setPage(n=>n+1)}>Próxima</button></div>
   <h4>Planos de parcelas</h4>
   {plans?.items.length===0&&<p>Nenhum parcelamento cadastrado.</p>}
   {plans?.items.map(p=><article className="event-row" key={p.id}>
    <strong>{p.reference} · {p.status}</strong>
    <small>{p.lines.length} parcela(s) · total {money(p.totalPlannedScaled)}
     {p.planExceedsCurrentOutstanding?' · saldo alterado: revisar plano':''}</small>
    <details><summary>Vencimentos do plano</summary>{p.lines.map(l=><p key={l.id}>{l.dueOn} · {money(l.amountScaled)}</p>)}</details>
    {p.status==='active'&&<button type="button" disabled={busy} className="secondary" onClick={()=>void cancelPlan(p)}>Cancelar plano com histórico</button>}
   </article>)}
   <div className="pagination"><span>Parcelas · página {planPage}</span>
    <button type="button" disabled={planPage<=1} onClick={()=>setPlanPage(n=>n-1)}>Anterior</button>
    <button type="button" disabled={!plans?.pageInfo.hasMore} onClick={()=>setPlanPage(n=>n+1)}>Próxima</button></div>
  </>}
  {action==='receipt'&&<form onSubmit={e=>void register(e)} className="linked-info">
   <h4>Registrar recebimento efetivo</h4>
   <label>Valor (R$)<input inputMode="decimal" name="amount" required placeholder="250,0000"/></label>
   <label>Data efetiva<input type="date" name="effectiveDate" required/></label>
   <label>Referência documental<input name="reference" maxLength={160} required/></label>
   <p>O backend verifica saldo, origem, competência e gera diário somente se a política contabilização estiver configurada.</p>
   <footer><button className="secondary" type="button" onClick={()=>setAction(null)}>Voltar</button>
    <button className="primary" disabled={busy}>Confirmar baixa no PostgreSQL</button></footer>
  </form>}
  {action==='reversal'&&reversing&&<form onSubmit={e=>void reverse(e)} className="linked-info">
   <h4>Estorno de {money(reversing.amountScaled)}</h4>
   <label>Data de estorno<input type="date" name="effectiveDate" required/></label>
   <label>Justificativa / referência<input name="reference" required minLength={3} maxLength={160}/></label>
   <footer><button type="button" className="secondary" onClick={()=>{setAction(null);setReversing(null);}}>Cancelar</button>
    <button className="primary" disabled={busy}>Registrar estorno</button></footer>
  </form>}
  {action==='plan'&&<form onSubmit={e=>void createPlan(e)} className="linked-info">
   <h4>Programar compromissos de pagamento</h4>
   <label>Referência<input name="reference" minLength={3} maxLength={160} required/></label>
   {lines.map((l,i)=><div key={l.id} className="form-row">
    <label>Vencimento {i+1}<input type="date" required value={l.dueOn}
     onChange={e=>setLines(xs=>xs.map(x=>x.id===l.id?{...x,dueOn:e.target.value}:x))}/></label>
    <label>Valor (R$)<input required inputMode="decimal" value={l.amount}
     onChange={e=>setLines(xs=>xs.map(x=>x.id===l.id?{...x,amount:e.target.value}:x))}/></label>
    {lines.length>1&&<button type="button" className="secondary" onClick={()=>setLines(xs=>xs.filter(x=>x.id!==l.id))}>Remover</button>}
   </div>)}
   <button type="button" className="secondary" disabled={lines.length>=24} onClick={()=>setLines(xs=>[...xs,nextLine()])}>Adicionar parcela</button>
   <footer><button type="button" className="secondary" onClick={()=>setAction(null)}>Cancelar</button>
    <button className="primary" disabled={busy}>Registrar parcelas</button></footer>
  </form>}
 </section>;
}
