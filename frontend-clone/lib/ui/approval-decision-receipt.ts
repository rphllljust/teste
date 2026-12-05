/** Validate the exact persisted workflow decision, not just HTTP success. */
export function confirmedApprovalDecision(value:unknown,requestId:string,version:number,command:'approve'|'reject'):boolean {
 const data=value as {id?:unknown;rowVersion?:unknown;state?:unknown};
 return data?.id===requestId&&data.rowVersion===version+1&&data.state===(command==='approve'?'approved':'rejected');
}
