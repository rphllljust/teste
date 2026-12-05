'use client';
import {useCallback,useEffect,useRef,useState} from 'react';
import {moneyScaled} from '../lib/domain/orders';
import {parseOfxBankStatement,type OfxStatement} from '../lib/domain/bank-ofx';
import {EnterprisePageHeader} from './components/enterprise/EnterprisePrimitives';
import BankReconciliationBatchPanel,{type BatchSelection} from './BankReconciliationBatchPanel';

type Statement={id:string;accountReference:string;sourceReference:string;periodStart:string;periodEnd:string;openingBalanceScaled:string;closingBalanceScaled:string;lineCount:number;unmatchedCount:number};
type Line={id:string;externalKey:string;bookedDate:string;description:string;amountScaled:string;matchId:string|null;receiptId:string|null;paymentId:string|null;rowVersion:number};
type AssistedSuggestion={lineId:string;bookedDate:string;description:string;targetType:'receipt'|'payment';targetId:string;amountScaled:string;effectiveDate:string;reference:string;criteria:string};
type AssistedResponse={statementId:string;suggestions:AssistedSuggestion[];considered:number;ambiguous:number;truncated:boolean;warnings:string[];error?:string};
type Candidate={id:string;kind:'receipt'|'payment';amountScaled:string;counterpart:string;reference:string};
type Workspace={statement:Statement;items:Line[];pageInfo:{total:number;hasMore:boolean};summary:{total:number;matched:number;unmatched:number};candidates:Candidate[];warnings:string[];error?:string};
const signedMoney=(amount:string)=>amount.startsWith('-')?'−'+moneyScaled(amount.slice(1)):moneyScaled(amount);
const formatDate=(s:string)=>new Intl.DateTimeFormat('pt-BR',{timeZone:'UTC'}).format(new Date(s+'T12:00:00Z'));
export function confirmedBankReconciliationCommand(value:unknown,key:string):boolean {
 const receipt=value as {id?:unknown};
 return receipt?.id===key;
}
/** Protect manual statement imports against misleading success-status responses. */
export function confirmedBankStatementImport(value:unknown,id:string):boolean {
 const receipt=value as {id?:unknown};
 return receipt?.id===id;
}
/** A successful HTTP status does not prove the selected bank-to-ledger links were persisted. */
export function confirmedAssistedMatchReceipt(value:unknown,key:string,statementId:string,
 submitted:ReadonlyArray<{lineId:string;targetType:'receipt'|'payment';targetId:string}>):boolean {
 const receipt=value as {id?:unknown;statementId?:unknown;matched?:unknown;links?:unknown};
 if(receipt?.id!==key||receipt.statementId!==statementId||!submitted.length||
  receipt.matched!==submitted.length||!Array.isArray(receipt.links)||receipt.links.length!==submitted.length)
  return false;
 const expected=new Map<string,string>(),usedTargets=new Set<string>();
 for(const row of submitted){
  const target=row.targetType+':'+row.targetId;
  if(!row.lineId||!row.targetId||expected.has(row.lineId)||usedTargets.has(target))return false;
  expected.set(row.lineId,target);usedTargets.add(target);
 }
 const eventIds=new Set<string>();
 for(const link of receipt.links){
  if(!link||typeof link!=='object')return false;
  const item=link as {id?:unknown;lineId?:unknown;targetType?:unknown;targetId?:unknown};
  if(typeof item.id!=='string'||!item.id||eventIds.has(item.id)||
   typeof item.lineId!=='string'||typeof item.targetType!=='string'||typeof item.targetId!=='string'||
   expected.get(item.lineId)!==item.targetType+':'+item.targetId)return false;
  eventIds.add(item.id);expected.delete(item.lineId);
 }
 return expected.size===0;
}
export default function BankReconciliationWorkspace({initialAccountReference=''}:{initialAccountReference?:string}){
 const [statements,setStatements]=useState<Statement[]>([]),[statementId,setStatementId]=useState(''),[workspace,setWorkspace]=useState<Workspace|null>(null),[state,setState]=useState('unmatched'),[page,setPage]=useState(1),[lineId,setLineId]=useState(''),[loading,setLoading]=useState(true),[error,setError]=useState(''),[message,setMessage]=useState(''),[importing,setImporting]=useState(false),[saving,setSaving]=useState(false),[importId,setImportId]=useState('');
 const [statementPage,setStatementPage]=useState(1),[statementHasMore,setStatementHasMore]=useState(false),[statementLoading,setStatementLoading]=useState(true);
 const [batch,setBatch]=useState<BatchSelection[]>([]);
 const lineIds=useRef(new Map<string,string>());
 const commandKeys=useRef(new Map<string,string>());
 const statementRequest=useRef<AbortController|null>(null),workspaceRequest=useRef<AbortController|null>(null);
 const [importFormat,setImportFormat]=useState<'manual'|'ofx'>('manual'),[ofxPreview,setOfxPreview]=useState<OfxStatement|null>(null),[ofxSource,setOfxSource]=useState('');
 const [assisted,setAssisted]=useState<AssistedResponse|null>(null);
 const [chosen,setChosen]=useState<Record<string,boolean>>({});
 const [assistedKey,setAssistedKey]=useState(()=>crypto.randomUUID());
 const [confirmAssisted,setConfirmAssisted]=useState(false);
 const loadStatements=useCallback(async()=>{
  statementRequest.current?.abort();const controller=new AbortController();statementRequest.current=controller;
  setStatementLoading(true);
  try{
   const r=await fetch('/api/bank/statements?'+new URLSearchParams({page:String(statementPage),...(initialAccountReference?{accountReference:initialAccountReference}:{})}),{signal:controller.signal,cache:'no-store'});
   const d=await r.json() as {items:Statement[];pageInfo:{hasMore:boolean};error?:string};
   if(!r.ok||!Array.isArray(d.items)||!d.pageInfo)throw new Error(d.error??'Consulta de extratos indisponível.');
   if(!controller.signal.aborted){setStatements(d.items);setStatementHasMore(d.pageInfo.hasMore);}
  }catch(e){if(!controller.signal.aborted)setError(e instanceof Error?e.message:'Extratos indisponíveis.');}
  finally{if(!controller.signal.aborted)setStatementLoading(false);}
 },[statementPage,initialAccountReference]);
 const loadWorkspace=useCallback(async()=>{
  workspaceRequest.current?.abort();const controller=new AbortController();workspaceRequest.current=controller;
  if(!statementId){setWorkspace(null);setLoading(false);return;}
  setLoading(true);setError('');
  try{
   const r=await fetch('/api/bank/statements/'+encodeURIComponent(statementId)+'?'+new URLSearchParams({page:String(page),pageSize:'25',...(state?{state}:{}),...(lineId?{lineId}:{})}),{signal:controller.signal,cache:'no-store'});
   const d=await r.json() as Workspace;
   if(!r.ok||!d.statement||!Array.isArray(d.items))throw new Error(d.error??'Conciliação indisponível.');
   if(!controller.signal.aborted)setWorkspace(d);
  }catch(e){if(!controller.signal.aborted){setWorkspace(null);setError(e instanceof Error?e.message:'Conciliação indisponível.');}}
  finally{if(!controller.signal.aborted)setLoading(false);}
 },[statementId,page,state,lineId]);
 useEffect(()=>{const t=setTimeout(()=>void loadStatements(),0);return()=>{clearTimeout(t);statementRequest.current?.abort();};},[loadStatements]);
 useEffect(()=>{const t=setTimeout(()=>void loadWorkspace(),0);return()=>{clearTimeout(t);workspaceRequest.current?.abort();};},[loadWorkspace]);
 function selectStatement(id:string){workspaceRequest.current?.abort();setStatementId(id);setLineId('');setPage(1);setWorkspace(null);setMessage('');setAssisted(null);setChosen({});setConfirmAssisted(false);setBatch([]);}
 async function importStatement(e:React.FormEvent<HTMLFormElement>){e.preventDefault();setSaving(true);setMessage('');const f=new FormData(e.currentTarget);try{
  if(importFormat==='ofx'){
   if(!ofxSource||!ofxPreview)throw new Error('Selecione um arquivo OFX válido para importar.');
   const response=await fetch('/api/bank/ofx',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({ofx:ofxSource})});
   const result=await response.json() as {id?:string;error?:string;replayed?:boolean};
   if(!response.ok||!result.id)throw new Error(result.error??'Importação OFX não autorizada.');
   setImporting(false);await loadStatements();selectStatement(result.id);
   setMessage(result.replayed?'Extrato OFX já importado; nenhum movimento duplicado.':'Extrato OFX importado e registrado para conciliação.');
   return;
  }
  const raw=String(f.get('lines')??'').trim().split(/\r?\n/).filter(Boolean);
  const lines=raw.map((line,index)=>{const columns=line.split(';').map(s=>s.trim());if(columns.length!==4||columns.some(s=>!s))throw new Error('Cada linha exige chave;data;valor;descrição.');const [externalKey,bookedDate,amount,description]=columns;const identity=index+':'+externalKey;if(!lineIds.current.has(identity))lineIds.current.set(identity,crypto.randomUUID());return {id:lineIds.current.get(identity)!,externalKey,bookedDate,amount,description};});
  const body={id:importId,accountReference:f.get('accountReference'),sourceReference:f.get('sourceReference'),periodStart:f.get('periodStart'),periodEnd:f.get('periodEnd'),openingBalance:f.get('openingBalance'),closingBalance:f.get('closingBalance'),lines};
  const r=await fetch('/api/bank/statements',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
  const d=await r.json() as {id?:string;error?:string;replayed?:boolean};
  if(!r.ok)throw new Error(d.error??'Importação bancária recusada.');
  if(!confirmedBankStatementImport(d,importId))
   throw new Error('Importação sem confirmação da identidade do extrato. Reconsulte antes de reenviar.');
  setImporting(false);await loadStatements();selectStatement(importId);
  setMessage(d.replayed?'Extrato já registrado; nenhuma linha duplicada.':'Extrato importado com saldos conferidos.');
 }catch(e){setMessage(e instanceof Error?e.message:'Falha na importação.');}finally{setSaving(false);}}
 async function chooseOfx(e:React.ChangeEvent<HTMLInputElement>){
  setMessage('');setOfxPreview(null);setOfxSource('');
  const file=e.target.files?.[0];if(!file)return;
  try{
   if(file.size>1_000_000)throw new Error('Arquivo superior ao limite de 1 MB.');
   const bytes=await file.arrayBuffer();
   const header=new TextDecoder('windows-1252').decode(bytes.slice(0,512));
   const legacy=/^CHARSET:\s*(?:1252|ISO-8859-1)\s*$/mi.test(header);
   let ofx:string;
   try{ofx=new TextDecoder(legacy?'windows-1252':'utf-8',{fatal:true}).decode(bytes);}
   catch{ofx=new TextDecoder('windows-1252').decode(bytes);}
   const parsed=parseOfxBankStatement(ofx);
   setOfxSource(ofx);setOfxPreview(parsed);
  }catch(err){setMessage(err instanceof Error?err.message:'Arquivo OFX inválido.');}
 }
 async function command(line:Line,candidate?:Candidate){
  if(saving)return;
  const signature=JSON.stringify({statementId,lineId:line.id,version:line.rowVersion,command:candidate?'match':'unmatch',
   ...(candidate?{targetType:candidate.kind,targetId:candidate.id}:{matchId:line.matchId})});
  let key=commandKeys.current.get(signature);
  if(!key){key=crypto.randomUUID();commandKeys.current.set(signature,key);}
  setSaving(true);setMessage('');
  try{
   const r=await fetch('/api/bank/commands',{method:'POST',headers:{'Content-Type':'application/json'},
    body:JSON.stringify({key,statementId,lineId:line.id,command:candidate?'match':'unmatch',version:line.rowVersion,
     ...(candidate?{targetType:candidate.kind,targetId:candidate.id}:{matchId:line.matchId})})});
   const d=await r.json() as {id?:string;error?:string};
   if(!r.ok)throw new Error(d.error);
   if(!confirmedBankReconciliationCommand(d,key))throw Error('Conciliação sem recibo do comando esperado. Consulte o extrato antes de reenviar.');
   commandKeys.current.delete(signature);
   setLineId('');
   await Promise.all([loadStatements(),loadWorkspace()]);
   setMessage(candidate?'Correspondência registrada.':'Correspondência desfeita.');
  }catch(e){setMessage(e instanceof Error?e.message:'Comando indisponível.');}
  finally{setSaving(false);}
 }
 async function inspectAssisted(){
  if(!statementId)return;
  setSaving(true);setError('');setMessage('');
  try{
   const response=await fetch('/api/bank/assisted-match?'+new URLSearchParams({statementId}),{cache:'no-store'});
   const body=await response.json() as AssistedResponse;
   if(!response.ok)throw Error(body.error??'Sugestões indisponíveis.');
   setAssisted(body);setChosen(Object.fromEntries(body.suggestions.slice(0,50).map(s=>[s.lineId,true])));
   setAssistedKey(crypto.randomUUID());setConfirmAssisted(false);
  }catch(e){setError(e instanceof Error?e.message:'Sugestões indisponíveis.');}
  finally{setSaving(false);}
 }
 async function commitAssisted(){
  if(!assisted||!confirmAssisted||saving)return;
  const rows=assisted.suggestions.filter(s=>chosen[s.lineId]).slice(0,50);
  if(!rows.length)return;
  setSaving(true);setError('');setMessage('');
  try{
   const response=await fetch('/api/bank/assisted-match',{method:'POST',
    headers:{'content-type':'application/json'},
    body:JSON.stringify({id:assistedKey,statementId,matches:rows.map(s=>({
     lineId:s.lineId,targetType:s.targetType,targetId:s.targetId,
    }))})});
   const result=await response.json() as {id?:string;statementId?:string;matched?:number;links?:unknown[];error?:string;replayed?:boolean};
   if(!response.ok)throw Error(result.error??'Lote não conciliado.');
   if(!confirmedAssistedMatchReceipt(result,assistedKey,statementId,rows))
    throw Error('Resposta de conciliação assistida incompleta ou divergente. Reconsulte o extrato antes de reenviar.');
   setAssisted(null);setConfirmAssisted(false);setChosen({});setAssistedKey(crypto.randomUUID());
   setLineId('');await Promise.all([loadStatements(),loadWorkspace()]);
   setMessage((result.replayed?'Conciliação reaproveitada: ':'Conciliação confirmada: ')+
    result.matched+' correspondência(s) persistida(s).');
  }catch(e){setError(e instanceof Error?e.message:'Lote não conciliado.');}
  finally{setSaving(false);}
 }
 function addToBatch(line:Line,candidate:Candidate){
  if(batch.some(x=>x.lineId===line.id||x.targetId===candidate.id)){
   setMessage('Linha ou lançamento já presente no lote. Remova o vínculo anterior.');return;
  }
  if(batch.length>=25){setMessage('Máximo de 25 correspondências por lote.');return;}
  setMessage('');
  setBatch(before=>[...before,{lineId:line.id,targetType:candidate.kind,targetId:candidate.id,
   description:line.description,amountScaled:line.amountScaled}]);
  setLineId('');setPage(1);
 }
 const selected=workspace?.items.find(x=>x.id===lineId);
 return <div className="cisne-reference-modular-workspace"><EnterprisePageHeader eyebrow="FINANCEIRO E CONTROLADORIA · BANCOS" title="Caixa e conciliação" description="Extratos, importação OFX, conciliação assistida, individual e em lote auditável."/><section className="worklist cisne-ref-inner-worklist" aria-busy={loading}><div className="list-title"><div><h2>Fila bancária e correspondências</h2><p>Extratos informados, linhas pendentes e correspondências explícitas com pagamentos registrados.</p></div><button className="primary" onClick={()=>{setImportId(crypto.randomUUID());lineIds.current.clear();setImporting(true);setImportFormat('manual');setOfxSource('');setOfxPreview(null);setMessage('');}}>Importar extrato</button></div>
 {statementId&&<section className="cisne-assist-match" aria-label="Conciliação bancária assistida">
  <header><div><strong>Conciliação assistida · múltiplas linhas</strong>
   <p>Identifica pares únicos por valor, sinal e data (até três dias). Nenhuma correspondência é gravada sem revisão.</p></div>
   <button type="button" className="secondary" disabled={saving}
    onClick={()=>void inspectAssisted()}>Analisar correspondências</button></header>
  {assisted&&<div className="cisne-assist-match-review">
   <div className="cisne-assist-match-stats"><span>{assisted.suggestions.length} sugestão(ões)</span>
    <span>{assisted.ambiguous} caso(s) ambíguo(s)</span>
    {assisted.truncated&&<strong>Resultado limitado: nenhuma conciliação automática proposta</strong>}</div>
   {assisted.suggestions.length===0?<p>Nenhuma correspondência única foi identificada. Use a conciliação individual para revisão adicional.</p>:
    <div className="cisne-assist-match-list">
     {assisted.suggestions.slice(0,50).map(s=><label key={s.lineId}>
      <input type="checkbox" checked={Boolean(chosen[s.lineId])}
       onChange={e=>setChosen(q=>({...q,[s.lineId]:e.target.checked}))}/>
      <span><strong>{s.description}</strong><small>Extrato {s.bookedDate} · lançamento {s.effectiveDate}</small></span>
      <span><strong>{signedMoney(s.amountScaled)}</strong><small>{s.targetType==='receipt'?'Recebimento':'Pagamento'} · {s.reference}</small></span>
     </label>)}
    </div>}
   {!!assisted.suggestions.length&&<footer>
    <label><input type="checkbox" checked={confirmAssisted}
     onChange={e=>setConfirmAssisted(e.target.checked)}/>
     Revisei cada par e autorizo apenas o vínculo entre extrato e lançamento persistido.</label>
    <button type="button" className="primary" disabled={saving||!confirmAssisted||
     !assisted.suggestions.some(s=>chosen[s.lineId])}
     onClick={()=>void commitAssisted()}>Confirmar correspondências em lote</button>
   </footer>}
  </div>}
 </section>}
 <div className="table-footer"><span>Extratos · página {statementPage}</span><div className="pagination"><button disabled={statementLoading||statementPage===1} onClick={()=>setStatementPage(n=>n-1)}>Extratos anteriores</button><button disabled={statementLoading||!statementHasMore} onClick={()=>setStatementPage(n=>n+1)}>Próximos extratos</button></div></div><nav className="object-anchors" aria-label="Seções da conciliação"><a href="#reconciliation-summary">Resumo</a><a href="#reconciliation-lines">Linhas</a><a href="#reconciliation-governance">Governança</a></nav><div className="filters linked-filters">{initialAccountReference&&<span className="filter-context">Conta: {initialAccountReference}</span>}<label className="select-filter">Extrato<select aria-label="Escolher extrato" value={statementId} onChange={e=>selectStatement(e.target.value)}><option value="">Selecione</option>{workspace&&!statements.some(s=>s.id===statementId)&&<option value={statementId}>{workspace.statement.accountReference} · {workspace.statement.sourceReference}</option>}{statements.map(s=><option key={s.id} value={s.id}>{s.accountReference} · {s.sourceReference} · {s.unmatchedCount} pendentes</option>)}</select></label>{statementId&&<label className="select-filter">Fila<select aria-label="Filtrar linhas do extrato" value={state} onChange={e=>{setState(e.target.value);setPage(1);setLineId('');}}><option value="unmatched">Pendentes</option><option value="matched">Conciliadas</option><option value="">Todas</option></select></label>}</div>
 {statementId&&<BankReconciliationBatchPanel statementId={statementId} items={batch}
  onRemove={id=>setBatch(old=>old.filter(item=>item.lineId!==id))}
  onCompleted={()=>{setBatch([]);setLineId('');setAssisted(null);void Promise.all([loadStatements(),loadWorkspace()]);}}/>}
 {error&&<div className="empty" role="alert">{error}<button className="secondary" onClick={()=>void loadWorkspace()}>Tentar novamente</button></div>}
 {!error&&!statementId&&<div className="empty"><h3>{statements.length?'Selecione um extrato':'Nenhum extrato informado'}</h3><p>Importe saldos e movimentos identificados para criar a fila de conciliação. A importação valida a correspondência entre saldos e linhas.</p><div className="finance-tier1-empty-actions"><button type="button" className="primary" onClick={()=>{setImportId(crypto.randomUUID());lineIds.current.clear();setImporting(true);setImportFormat('manual');setOfxSource('');setOfxPreview(null);setMessage('');}}>Importar extrato documentado</button></div></div>}
 {!error&&statementId&&(loading?<div className="empty" role="status">Consultando linhas…</div>:workspace&&<><div id="reconciliation-summary" className="linked-info"><strong>{workspace.statement.accountReference}</strong> · {workspace.statement.sourceReference} · {formatDate(workspace.statement.periodStart)} a {formatDate(workspace.statement.periodEnd)}<br/>Saldos declarados: {signedMoney(workspace.statement.openingBalanceScaled)} → {signedMoney(workspace.statement.closingBalanceScaled)}</div><section className="metrics linked-metrics" aria-label="Filas do extrato"><button onClick={()=>{setState('unmatched');setPage(1);setLineId('');}}><span>Pendentes</span><strong>{workspace.summary.unmatched}</strong><small>Abrir fila</small></button><button onClick={()=>{setState('matched');setPage(1);setLineId('');}}><span>Conciliadas</span><strong>{workspace.summary.matched}</strong><small>Abrir vínculos</small></button></section>{workspace.items.length?<div id="reconciliation-lines" className="table-wrap"><table><thead><tr><th>Data / referência</th><th>Movimento</th><th>Valor</th><th>Situação</th><th>Ação</th></tr></thead><tbody>{workspace.items.map(l=><tr key={l.id}><td>{formatDate(l.bookedDate)}<small>{l.externalKey}</small></td><td>{l.description}</td><td className="amount">{signedMoney(l.amountScaled)}</td><td><span className="badge">{l.matchId?'Conciliada':'Pendente'}</span></td><td><button className="text-button" onClick={()=>setLineId(l.id)}>{l.matchId?'Consultar vínculo':'Ver candidatos'}</button></td></tr>)}</tbody></table></div>:<div className="empty"><h3>Nenhuma linha neste filtro</h3></div>}<footer className="table-footer"><span>{workspace.pageInfo.total} linhas · página {page}</span><div className="pagination"><button disabled={page===1} onClick={()=>setPage(n=>n-1)}>Anterior</button><button disabled={!workspace.pageInfo.hasMore} onClick={()=>setPage(n=>n+1)}>Próxima</button></div></footer>{selected&&<div className="next-block"><h3>{selected.description} · {signedMoney(selected.amountScaled)}</h3>{selected.matchId?<><p>Vínculo: {selected.receiptId?'recebimento':'pagamento'} · {(selected.receiptId??selected.paymentId)?.slice(0,8).toUpperCase()}</p><button className="secondary" disabled={saving} onClick={()=>void command(selected)}>Desfazer conciliação</button></>:<><p>Escolha um lançamento de mesmo valor e sinal. A confirmação é manual.</p>{workspace.candidates.length?workspace.candidates.map(c=><div className="related" key={c.id}><span><strong>{c.counterpart}</strong><small>{c.kind==='receipt'?'Recebimento':'Pagamento'} · {c.reference} · {moneyScaled(c.amountScaled)}</small></span><button className="secondary" disabled={saving} onClick={()=>void command(selected,c)}>Conciliar</button><button className="secondary" disabled={saving} onClick={()=>addToBatch(selected,c)}>Adicionar ao lote</button></div>):<p className="muted">Nenhum candidato exato disponível.</p>}</>}</div>}{workspace.warnings.map(w=><p className="linked-info" key={w}>{w}</p>)}<p id="reconciliation-governance" className="muted">Conciliações e desfazimentos dependem de confirmação persistida do serviço financeiro.</p></>)}
 {message&&!importing&&<p role="status" className="linked-info">{message}</p>}
 {importing&&<div className="overlay modal-overlay"><section className="modal" role="dialog" aria-modal="true" aria-label="Importar extrato"><header><h2>Importar extrato informado</h2><button className="icon-button" onClick={()=>setImporting(false)} aria-label="Fechar importação">Fechar</button></header><p className="muted">Confira a origem. O sistema exige que a soma das linhas feche o saldo inicial e final.</p><form onSubmit={importStatement}><div className="form-row" role="group" aria-label="Formato de importação"><button type="button" className={importFormat==='manual'?'primary':'secondary'} onClick={()=>{setImportFormat('manual');setMessage('');}}>Lançamentos manuais</button><button type="button" className={importFormat==='ofx'?'primary':'secondary'} onClick={()=>{setImportFormat('ofx');setMessage('');}}>Arquivo OFX</button></div>{importFormat==='ofx'?<><label>Arquivo bancário OFX<input type="file" accept=".ofx,application/x-ofx,text/plain" onChange={e=>void chooseOfx(e)} required={!ofxPreview}/></label>{ofxPreview&&<div className="linked-info" role="status"><strong>{ofxPreview.accountReference}</strong><p>{ofxPreview.lines.length} movimentos · {ofxPreview.periodStart} a {ofxPreview.periodEnd} · BRL</p><p>Saldo inicial calculado: R$ {ofxPreview.openingBalance} · Saldo final OFX: R$ {ofxPreview.closingBalance}</p><p>O saldo inicial foi inferido do saldo final e dos movimentos do OFX. Confira com seu banco antes de confirmar: não é uma validação independente do saldo de abertura.</p></div>}</>:<><label>Conta identificada<input name="accountReference" minLength={3} maxLength={160} required/></label><label>Referência do extrato<input name="sourceReference" minLength={3} maxLength={160} required/></label><div className="form-row"><label>Início<input type="date" name="periodStart" required/></label><label>Fim<input type="date" name="periodEnd" required/></label></div><div className="form-row"><label>Saldo inicial (R$)<input name="openingBalance" required placeholder="0,00"/></label><label>Saldo final (R$)<input name="closingBalance" required placeholder="0,00"/></label></div><label>Movimentos (até 100)<textarea name="lines" required rows={7} placeholder={'chave;data AAAA-MM-DD;valor;descrição\nL-1;2026-10-09;100,00;Crédito recebido\nL-2;2026-10-09;-20,00;Pagamento realizado'}/></label><p className="muted">Uma linha por movimento; débito usa sinal negativo. Separe quatro campos por ponto e vírgula.</p></>}{message&&<p className="form-error" role="alert">{message}</p>}<footer><button type="button" className="secondary" onClick={()=>setImporting(false)}>Cancelar</button><button className="primary" disabled={saving||(importFormat==='ofx'&&!ofxPreview)}>{saving?'Importando…':'Importar e conferir'}</button></footer></form></section></div>}</section></div>;
}
