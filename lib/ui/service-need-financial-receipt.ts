/** Verify business receipts, never consider HTTP 2xx equivalent to a durable command.
 * These predicates reflect the existing authoritative server response contracts.
 */
type Item=Record<string,unknown>;
const object=(value:unknown):Item|null=>
 value!==null&&typeof value==='object'&&!Array.isArray(value)?value as Item:null;
const invalid=()=>Error('Confirmação transacional divergente. Consulte o histórico antes de reenviar.');

export function verifyServiceNeedFinancialReceipt(
 url:string,payload:Record<string,unknown>,receipt:unknown,
):void{
 const body=object(receipt);
 if(!body||body.ok!==true)throw invalid();
 if(url.includes('/service-needs/')&&url.endsWith('/measurements')){
  const expected=payload.action==='prepare'?'draft':payload.action==='approve'?'approved':null;
  const id=payload.action==='prepare'?payload.id:payload.measurementId;
  if(!expected||typeof id!=='string'||body.measurementId!==id||body.status!==expected)throw invalid();
  return;
 }
 const resource=object(body.resource);
 if(!resource)throw invalid();
 if(url==='/api/commands'&&payload.command==='invoice'){
  if(resource.type!=='invoice'||resource.measurementId!==payload.id||
   typeof resource.id!=='string'||!resource.id||typeof resource.receivableId!=='string')
   throw invalid();
  return;
 }
 if(url==='/api/finance/receivables/settlements'){
  if(resource.type!=='receivableSettlement'||resource.id!==payload.commandKey||
   resource.receivableId!==payload.receivableId)throw invalid();
  return;
 }
 if(url.startsWith('/api/finance/receivables/settlements/')&&url.endsWith('/reverse')){
  if(resource.type!=='receivableReversal'||resource.id!==payload.commandKey)throw invalid();
  return;
 }
 throw invalid();
}
