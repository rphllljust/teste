/** Presentation-only evidence guards. No business values are inferred from order status. */
export type OverviewOrder={id:string;title:string;client:string;category:string;status:string;dueDate:string|null;overdue:boolean;unmeasured:boolean;evidence:{measurements:number;invoices:number;executions:number}};
export type OperationsResponse={items:OverviewOrder[];summary:{total:number;draft:number;executing:number;overdue:number;unmeasured:number;authorized:number};pageInfo:{page:number;pageSize:number;total:number;hasMore:boolean};source:'postgres_owner_scoped_operations';generatedAt:string};
export type FinanceMetric={metricId:string;value:string|null;count:number;status:string;authority:string};
export type FinanceSnapshot={generatedAt:string;metrics:FinanceMetric[]};
const record=(v:unknown):v is Record<string,unknown>=>typeof v==='object'&&v!==null&&!Array.isArray(v);
const count=(v:unknown):v is number=>typeof v==='number'&&Number.isSafeInteger(v)&&v>=0;
const str=(v:unknown):v is string=>typeof v==='string';
const instant=(v:unknown):v is string=>str(v)&&v.length>0&&Number.isFinite(Date.parse(v));
export function isTrustedOperationsResponse(v:unknown):v is OperationsResponse{
 if(!record(v)||v.source!=='postgres_owner_scoped_operations'||!instant(v.generatedAt)||!record(v.summary)||!record(v.pageInfo)||!Array.isArray(v.items))return false;
 const s=v.summary,p=v.pageInfo;
 const summaryTotal=s.total;
 const fields=['total','draft','executing','overdue','unmeasured','authorized'];
 if(!count(summaryTotal)||!fields.every(k=>count(s[k]))||!count(p.page)||p.page<1||!count(p.pageSize)||p.pageSize<1||!count(p.total)||typeof p.hasMore!=='boolean')return false;
 if(p.total>summaryTotal||v.items.length>p.pageSize||v.items.length>p.total||p.hasMore!==(p.page*p.pageSize<p.total)||fields.slice(1).some(k=>(s[k] as number)>summaryTotal))return false;
 return v.items.every(o=>{
  if(!record(o))return false;
  const evidence=o.evidence;
  return str(o.id)&&o.id.length>0&&str(o.title)&&str(o.client)&&str(o.category)&&str(o.status)&&
   (o.dueDate===null||(str(o.dueDate)&&/^\d{4}-\d{2}-\d{2}$/.test(o.dueDate)))&&
   typeof o.overdue==='boolean'&&typeof o.unmeasured==='boolean'&&
   (!o.unmeasured||o.status==='completed')&&(!o.overdue||!['completed','cancelled'].includes(o.status))&&
   record(evidence)&&['measurements','invoices','executions'].every(k=>count(evidence[k]));
 });
}
export function isTrustedFinanceSnapshot(v:unknown):v is FinanceSnapshot{
 return record(v)&&instant(v.generatedAt)&&Array.isArray(v.metrics)&&
  v.metrics.every(m=>record(m)&&str(m.metricId)&&str(m.status)&&str(m.authority)&&count(m.count)&&
   (m.value===null||str(m.value)));
}
/** Only monetary evidence certified by the persisted receivable settlement ledger is displayed. */
export function isCertifiedReceivableMetric(m:FinanceMetric|undefined,id:string):m is FinanceMetric{
 return Boolean(m&&m.metricId===id&&(id==='receivables.outstanding'||id==='receivables.overdue')&&
  m.status==='available'&&m.authority==='receivables.persistedSettlementLedger.v1'&&
  count(m.count)&&typeof m.value==='string'&&/^\d+$/.test(m.value));
}

/** Owner-scoped financial values require their exact, auditable ledger authority. */
const cycleAuthorities:Readonly<Record<string,string>>={
 'billing.invoiced':'billing.persistedInvoiceLedger.v1',
 'receivables.settled':'receivables.persistedSettlementLedger.v1',
 'accounting.invoices.posted':'accounting.verifiedInvoiceJournal.v1',
};
export function isCertifiedCycleMetric(m:FinanceMetric|undefined,id:string):m is FinanceMetric{
 return Boolean(m&&cycleAuthorities[id]&&m.metricId===id&&m.authority===cycleAuthorities[id]&&
  m.status==='available'&&count(m.count)&&typeof m.value==='string'&&/^\d+$/.test(m.value));
}
export function isCertifiedClosedPeriodMetric(m:FinanceMetric|undefined):m is FinanceMetric{
 return Boolean(m&&m.metricId==='finance.period.closed'&&
  m.authority==='finance.persistedPeriodCloses.v1'&&m.status==='available'&&
  (m.value==='0'||m.value==='1')&&count(m.count)&&m.count===Number(m.value));
}
