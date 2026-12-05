/** Only an authoritative, complete portfolio can produce a global count. */
export function verifiedPortfolioSum<T>(portfolio:{
 items:T[];pageInfo:{hasMore:boolean};
}|null|undefined,measure:(record:T)=>number|null):number|null{
 if(!portfolio||!Array.isArray(portfolio.items)||portfolio.pageInfo?.hasMore!==false)return null;
 let total=0;
 for(const record of portfolio.items){
  const value=measure(record);
  if(typeof value!=='number'||!Number.isSafeInteger(value)||value<0)return null;
  total+=value;
  if(!Number.isSafeInteger(total))return null;
 }
 return total;
}
