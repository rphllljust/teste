'use client';

import { useEffect, useState, type FormEvent } from 'react';
import { moneyScaled } from '../lib/domain/orders';

type SourceType = 'all' | 'invoice' | 'receivable_settlement' | 'payable' | 'payable_payment';
type ExceptionKind = 'missing_source_journal' | 'invalid_source_journal';
type ExceptionItem = {
  sourceType: Exclude<SourceType,'all'>;
  sourceId: string;
  competenceDate: string;
  recordedAt: string;
  amountScaled: string;
  sourceReference: string | null;
  orderId: string | null;
  contractId: string | null;
  measurementId: string | null;
  invoiceId: string | null;
  receivableId: string | null;
  payableId: string | null;
  paymentId: string | null;
  fiscalDocumentId: string | null;
  procurementInvoiceId: string | null;
  journalId: string | null;
  postingRule: string;
  exception: ExceptionKind;
  documentaryEvidenceStatus: 'linked_but_requires_validation' | 'source_origin_requires_document_review';
  requiredAction: string;
  canAutoRegularize: false;
};
type Inventory = {
  advisoryOnly: true;
  summary: {
    periodStart: string;
    periodEnd: string;
    totalExceptions: number;
    groups: Array<{sourceType: Exclude<SourceType,'all'>; exception: ExceptionKind; count: number; amountScaled: string}>;
  };
  pageInfo: {page:number; pageSize:number; total:number; hasMore:boolean};
  items: ExceptionItem[];
};
const sourceLabels: Record<SourceType,string> = {
  all: 'Todas as origens',
  invoice: 'Faturas',
  receivable_settlement: 'Baixas de recebíveis',
  payable: 'Obrigações a pagar',
  payable_payment: 'Pagamentos e estornos',
};
const exceptionLabels: Record<ExceptionKind,string> = {
  missing_source_journal: 'Diário de origem ausente',
  invalid_source_journal: 'Vínculo contábil inconsistente',
};
const initialEnd = new Date().toISOString().slice(0,10);
const initialStart = '2020-01-01';

function datePt(value:string) {
  const match = /^(\d{4})-(\d\d)-(\d\d)$/.exec(value);
  return match ? match[3]+'/'+match[2]+'/'+match[1] : value;
}
function reference(item:ExceptionItem) {
  return item.fiscalDocumentId ? 'Fiscal interno: '+item.fiscalDocumentId :
    item.procurementInvoiceId ? 'Documento de compra: '+item.procurementInvoiceId :
    'Origem documental ainda não vinculada';
}

/**
 * Inspection only. No mutation route, proposed journal, or client-side approval
 * is exposed: the server determines ownership and validates close gate parity.
 */
export default function FinanceLegacyExceptionsPanel() {
  const [draftStart,setDraftStart] = useState(initialStart);
  const [draftEnd,setDraftEnd] = useState(initialEnd);
  const [draftType,setDraftType] = useState<SourceType>('all');
  const [filter,setFilter] = useState({periodStart:initialStart,periodEnd:initialEnd,sourceType:'all' as SourceType});
  const [page,setPage] = useState(1);
  const [refresh,setRefresh] = useState(0);
  const [result,setResult] = useState<Inventory|null>(null);
  const [loading,setLoading] = useState(true);
  const [error,setError] = useState('');

  function prepareRequest() {
    // User event handlers own the synchronous loading transition. The effect
    // only synchronizes the fetch and updates state after asynchronous I/O.
    setLoading(true);
    setError('');
    setResult(null);
  }

  useEffect(()=>{
    const controller = new AbortController();
    const params = new URLSearchParams({...filter,page:String(page)});
    void (async()=>{
      try {
        const response = await fetch('/api/finance/periods/exceptions?'+params.toString(), {
          method:'GET',signal:controller.signal,cache:'no-store',
        });
        const payload: Inventory & {error?:string} = await response.json();
        if(!response.ok || !payload || payload.advisoryOnly!==true ||
           !Array.isArray(payload.items) || !payload.summary ||
           !Array.isArray(payload.summary.groups) || !payload.pageInfo) {
          throw new Error(payload?.error || 'Inventário contábil indisponível. Nenhum fechamento foi certificado.');
        }
        if(!controller.signal.aborted)setResult(payload);
      } catch(cause) {
        if(!controller.signal.aborted)setError(cause instanceof Error ? cause.message : 'Falha na auditoria individual.');
      } finally {
        if(!controller.signal.aborted)setLoading(false);
      }
    })();
    return ()=>controller.abort();
  },[filter,page,refresh]);

  function applyFilter(event:FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if(!draftStart || !draftEnd || draftStart>draftEnd){
      setError('Informe uma competência inicial menor ou igual à final.');
      return;
    }
    prepareRequest();
    setPage(1);
    setFilter({periodStart:draftStart,periodEnd:draftEnd,sourceType:draftType});
    setRefresh(value=>value+1);
  }

  return <section className="worklist cisne-ref-inner-worklist" aria-label="Inventário individual dos fatos sem diário" id="finance-legacy-exceptions">
    <h2>Fatos financeiros sem escrituração comprovada</h2>
    <p className="linked-info">Inventário autenticado e somente leitura. Um vínculo de documento ou diário não comprova, por si só, a contabilização. Não são permitidos lançamentos retroativos automáticos, alteração de fatos históricos ou aprovação de fechamento por esta consulta.</p>
    <form onSubmit={applyFilter} aria-label="Filtrar exceções de origem contábil">
      <div className="form-row">
        <label>Competência inicial<input required name="periodStart" type="date" value={draftStart} onChange={e=>setDraftStart(e.target.value)} /></label>
        <label>Competência final<input required name="periodEnd" type="date" value={draftEnd} onChange={e=>setDraftEnd(e.target.value)} /></label>
        <label>Origem<select name="sourceType" value={draftType} onChange={e=>setDraftType(e.target.value as SourceType)}>
          {Object.entries(sourceLabels).map(([value,label])=><option key={value} value={value}>{label}</option>)}
        </select></label>
        <button className="secondary" type="submit" disabled={loading}>Consultar fatos</button>
      </div>
    </form>
    {error && <div role="alert" className="empty">{error} <button type="button" className="secondary" onClick={()=>{prepareRequest();setRefresh(v=>v+1);}}>Tentar novamente</button></div>}
    {loading && <div className="empty" role="status" aria-live="polite">Conferindo fatos e bloqueios na mesma visão contábil…</div>}
    {!loading && result && <>
      <div className="linked-info" role="status">
        <strong>{result.summary.totalExceptions} fato(s) com contabilização pendente ou inconsistente</strong> entre {datePt(result.summary.periodStart)} e {datePt(result.summary.periodEnd)}.
        {result.summary.totalExceptions===0 ? ' Nenhuma exceção nessas quatro origens; a prontidão global ainda exige o pré-fechamento transacional.' : ' Fechamento da competência bloqueado enquanto persistirem essas pendências.'}
      </div>
      {!!result.summary.groups.length && <div aria-label="Conferência agregada por origem" className="linked-info">
        <strong>Totais por origem e classificação</strong>
        <ul>{result.summary.groups.map(group=><li key={group.sourceType+group.exception}>
          {sourceLabels[group.sourceType]} — {exceptionLabels[group.exception]}: {group.count} fato(s), {moneyScaled(group.amountScaled)}.
        </li>)}</ul>
      </div>}
      {result.items.length ? <div className="table-wrap"><table>
        <thead><tr><th scope="col">Competência</th><th scope="col">Origem</th><th scope="col">Fato / referência</th><th scope="col">Valor original</th><th scope="col">Situação contábil</th><th scope="col">Documento</th><th scope="col">Diário vinculado</th></tr></thead>
        <tbody>{result.items.map(item=><tr key={item.sourceType+':'+item.sourceId}>
          <td>{datePt(item.competenceDate)}</td>
          <td>{sourceLabels[item.sourceType]}</td>
          <td><code>{item.sourceId}</code>{item.sourceReference && <p className="muted">{item.sourceReference}</p>}
            <details><summary>Vínculos da origem</summary>
              {([
                ['OS',item.orderId],['Contrato',item.contractId],
                ['Medição',item.measurementId],['Fatura',item.invoiceId],
                ['Recebível',item.receivableId],['Obrigação',item.payableId],
                ['Pagamento',item.paymentId],
              ] as Array<[string,string|null]>).filter(([,id])=>id).map(([label,id])=>
                <p key={label} className="muted">{label}: <code>{id}</code></p>)}
            </details>
          </td>
          <td>{moneyScaled(item.amountScaled)}</td>
          <td><strong>{exceptionLabels[item.exception]}</strong>
            <p className="muted">Regra exigida: <code>{item.postingRule}</code></p>
            <p className="muted">{item.requiredAction==='verify_legal_source_before_any_adjustment'
              ? 'Conferir origem e documentos antes de qualquer regularização.'
              : 'Investigar e corrigir o vínculo canônico inconsistente; sem lançamento automático.'}</p>
          </td>
          <td>{reference(item)}<p className="muted">{item.documentaryEvidenceStatus==='linked_but_requires_validation'?'Vínculo localizado; autenticidade a conferir.':'Comprovação documental pendente.'}</p></td>
          <td>{item.journalId ? <code>{item.journalId}</code> : 'Não localizado'}</td>
        </tr>)}</tbody>
      </table></div> : <div className="empty">Nenhum fato encontrado para este filtro.</div>}
      <div className="form-row" aria-label="Paginação das exceções">
        <span role="status">Página {result.pageInfo.page} — {result.pageInfo.total} fato(s) no filtro (25 por página)</span>
        <button type="button" className="secondary" disabled={page===1||loading} onClick={()=>{prepareRequest();setPage(value=>Math.max(1,value-1));}}>Anterior</button>
        <button type="button" className="secondary" disabled={!result.pageInfo.hasMore||page>=9999||loading} onClick={()=>{prepareRequest();setPage(value=>value+1);}}>Próxima</button>
      </div>
    </>}
  </section>;
}
