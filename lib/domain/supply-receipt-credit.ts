/**
 * Safety upper bound for a single service-plan claim on an approved PO line.
 * All claims on one PO line are sorted by created_at,id, and earlier claims
 * take priority. The aggregate physical credit can never exceed accepted
 * stock, even when two service orders share the exact same purchase line.
 *
 * This only proves documentary receipt reconciliation. It is not a lot
 * assignment, physical ATP, inventory reservation or final OS consumption.
 */
export function creditPhysicalReceiptMilli(input:{
 allocatedMilli:unknown;earlierAllocatedMilli:unknown;
 acceptedMilli:unknown;postedStockMilli:unknown;
}):string{
 const read=(key:keyof typeof input)=>{
  const value=BigInt(String(input[key]??'0'));
  if(value<0n)throw Error('NEGATIVE_SUPPLY_EVIDENCE: '+key);
  return value;
 };
 const amount=read('allocatedMilli'),before=read('earlierAllocatedMilli');
 const accepted=read('acceptedMilli'),stock=read('postedStockMilli');
 if(!accepted||accepted!==stock||!amount)return '0';
 const remaining=accepted>before?accepted-before:0n;
 return (amount<remaining?amount:remaining).toString();
}
