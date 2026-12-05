/** Presentation-only selection for a governed payment batch.
 * Keep at most 50 selected documents across server-paginated queries.
 * The backend revalidates every amount, document and permission at submission.
 */
export type PayableSelectionItem = {
 id:string;supplier:string;sourceReference:string;outstandingScaled:string;dueDate:string;
};
export function updatePayableSelection<T extends PayableSelectionItem>(
 current:Readonly<Record<string,T>>,item:T,checked:boolean,maxItems=50,
):Record<string,T>{
 if(!checked){
  if(!current[item.id])return {...current};
  const next={...current};delete next[item.id];return next;
 }
 if(current[item.id]||Object.keys(current).length>=maxItems)return {...current};
 return {...current,[item.id]:item};
}
export function buildPaymentRunDraft<T extends PayableSelectionItem>(
 selection:Readonly<Record<string,T>>,amounts:Readonly<Record<string,string>>,
 scaledToInput:(value:string)=>string,
):Array<{payableId:string;amount:string}>{
 return Object.values(selection).map(item=>({
  payableId:item.id,amount:amounts[item.id]??scaledToInput(item.outstandingScaled),
 }));
}
