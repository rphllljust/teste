/** Validate server-acknowledged identities before reporting business success.
 * An HTTP 2xx alone never establishes that the requested document was updated.
 */
type JsonObject=Record<string,unknown>;
const record=(payload:unknown):JsonObject|null=>
 payload!==null&&typeof payload==='object'&&!Array.isArray(payload)?payload as JsonObject:null;

export function verifyDocumentReceipt(payload:unknown,id:string,description:string):void{
 if(record(payload)?.id!==id)
  throw Error(description+': confirmação divergente do documento solicitado. Consulte o histórico antes de reenviar.');
}

export function verifyDocumentStatusReceipt(payload:unknown,id:string,status:string,description:string):void{
 verifyDocumentReceipt(payload,id,description);
 if(record(payload)?.status!==status)
  throw Error(description+': estado final não confirmado. Consulte o documento antes de reenviar.');
}

export function verifyCollectionEventReceipt(payload:unknown,id:string):void{
 verifyDocumentReceipt(payload,id,'Cobrança');
 const value=record(payload)!;
 if(!['open','promised','settled','cancelled'].includes(String(value.status))||
  !Number.isSafeInteger(value.rowVersion)||Number(value.rowVersion)<1)
  throw Error('Cobrança: evento não confirmado com situação e versão empresarial válidas.');
}

export function verifyResourceReceipt(payload:unknown,id:string):void{
 const value=record(payload),resource=record(value?.resource);
 if(value?.ok!==true||resource?.type!=='resourceAllocation'||resource.id!==id||
  !Number.isSafeInteger(resource.rowVersion)||Number(resource.rowVersion)<1)
  throw Error('Alocação: confirmação divergente do servidor. Consulte a agenda antes de reenviar.');
}
