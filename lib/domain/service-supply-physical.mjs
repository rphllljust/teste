/**
 * Conservative receipt ceiling for one immutable PO-to-service allocation.
 * Earlier commitments consume the available receipt quantity first.
 * A matched receipt/stock movement is NOT evidence of a reserved lot or
 * delivery to the service order. Never infer physical coverage from PO alone.
 *
 * Inputs and outputs use the application's milli-unit integer scale.
 */
export function reconciledReceiptCapMilli(allocatedMilli,acceptedMilli,stockMilli,priorCommittedMilli=0){
 const allocated=BigInt(String(allocatedMilli??0));
 const accepted=BigInt(String(acceptedMilli??0));
 const stock=BigInt(String(stockMilli??0));
 const prior=BigInt(String(priorCommittedMilli??0));
 if(allocated<=0n||accepted<=0n||stock<=0n||prior<0n||accepted!==stock)return 0n;
 const remaining=stock-prior;
 return remaining<=0n?0n:remaining<allocated?remaining:allocated;
}
