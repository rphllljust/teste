/** Fail closed unless the backend has returned its committed document identity. */
export function requireCommittedDocumentId(
 receipt:{ok?:boolean;resource?:{type?:string;id?:string;invoiceId?:string}}|null|undefined,
 expectedType:'measurement'|'billingDocument',
 field:'id'|'invoiceId',
):string{
 const id=receipt?.resource?.[field];
 if(receipt?.ok!==true||receipt.resource?.type!==expectedType||
   typeof id!=='string'||!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id))
  throw new Error('O serviço não confirmou o documento persistido. Verifique a transação antes de reenviar.');
 return id;
}
