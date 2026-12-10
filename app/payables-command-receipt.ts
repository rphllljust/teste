type Receipt={ok?:unknown;id?:unknown;resource?:{type?:unknown;id?:unknown;payableId?:unknown}};

export function confirmedPayableCreation(value:Receipt,expectedId:string):boolean{
 return value?.id===expectedId;
}

export function confirmedPayablePayment(value:Receipt,command:'record_payment'|'reverse_payment',key:string,payableId:string):boolean{
 const expectedType=command==='record_payment'?'payablePayment':'payableReversal';
 return value?.ok===true&&value.resource?.type===expectedType&&
  value.resource.id===key&&value.resource.payableId===payableId;
}
