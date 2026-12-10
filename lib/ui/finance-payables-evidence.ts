/** Compares independent, owner-scoped PostgreSQL reads without writing ledger data. */
export type PayableEvidenceRow={
 id:string;supplier:string;sourceReference:string;description:string;
 amountScaled:string;paidScaled:string;outstandingScaled:string;dueDate:string;
};
export type PayablesAudit={
 status:'consistent'|'divergent'|'partial'|'unavailable';
 rows:PayableEvidenceRow[];
 expectedCount:number|null;documentedTotal:number|null;reason:string;
};
const rec=(v:unknown):v is Record<string,unknown>=>typeof v==='object'&&v!==null&&!Array.isArray(v);
const count=(v:unknown):v is number=>typeof v==='number'&&Number.isSafeInteger(v)&&v>=0;
const money=(v:unknown):v is string=>typeof v==='string'&&/^\d+$/.test(v);
const signedMoney=(v:unknown):v is string=>typeof v==='string'&&/^-?\d+$/.test(v);
const unavailable=(reason:string,expectedCount:number|null=null):PayablesAudit=>
 ({status:'unavailable',rows:[],expectedCount,documentedTotal:null,reason});
/** Match values exactly in 1/10000 BRL. Independent reads can differ under concurrent writes. */
export function verifyPayablesOverview(metric:unknown,payload:unknown):PayablesAudit{
 if(!rec(metric)||metric.metricId!=='payables.outstanding'||
  metric.authority!=='payables.persistedLedger.v1'||metric.status!=='available'||
  !count(metric.count)||!money(metric.value))
  return unavailable('Indicador sem autoridade financeira validada.');
 const expectedCount=metric.count,expected=BigInt(metric.value);
 if(!rec(payload)||!Array.isArray(payload.items)||!rec(payload.pageInfo))
  return unavailable('Consulta da carteira de obrigações indisponível.',expectedCount);
 const p=payload.pageInfo;
 if(!count(p.total)||!count(p.sourceTotal)||typeof p.hasMore!=='boolean')
  return unavailable('Paginação financeira sem evidência suficiente.',expectedCount);
 if(p.hasMore||p.total>payload.items.length)
  return {status:'partial',rows:[],expectedCount,documentedTotal:p.total,
   reason:'A lista retornou somente parte dos títulos. Abra a carteira para conferir o saldo.'};
 if(p.total!==payload.items.length)
  return unavailable('Quantidade de itens difere do total informado pela consulta.',expectedCount);
 const checked:PayableEvidenceRow[]=[];
 let sum=0n;
 for(const row of payload.items){
  if(!rec(row)||typeof row.id!=='string'||!row.id||
   typeof row.supplier!=='string'||!row.supplier||
   typeof row.sourceReference!=='string'||typeof row.description!=='string'||
   typeof row.dueDate!=='string'||!(/^\d{4}-\d{2}-\d{2}$/.test(row.dueDate))||
   !money(row.amountScaled)||!signedMoney(row.paidScaled)||!money(row.outstandingScaled))
   return unavailable('Dados incompletos em um título: composição não verificável.',expectedCount);
  const principal=BigInt(row.amountScaled),paid=BigInt(row.paidScaled),
   outstanding=BigInt(row.outstandingScaled);
  if(outstanding<=0n||principal-paid!==outstanding)
   return unavailable('Saldo de título incompatível com pagamento ou estorno.',expectedCount);
  sum+=outstanding;
  checked.push({
   id:row.id,supplier:row.supplier,sourceReference:row.sourceReference,
   description:row.description,amountScaled:row.amountScaled,
   paidScaled:row.paidScaled,outstandingScaled:row.outstandingScaled,
   dueDate:row.dueDate,
  });
 }
 if(checked.length!==expectedCount||sum!==expected)
  return {status:'divergent',rows:checked,expectedCount,documentedTotal:p.total,
   reason:'Totais de consultas independentes diferem. Atualize e confira os títulos antes do aceite.'};
 return {status:'consistent',rows:checked,expectedCount,documentedTotal:p.total,
  reason:'Quantidade e soma dos títulos conferem. A validade documental ainda exige revisão.'};
}
