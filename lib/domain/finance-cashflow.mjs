/** Exact BRL x10^4 portfolio accumulation. Never pass monetary amounts through Number. */
/** @param {{receivables:Array<{date:string,amount:string}>,payables:Array<{date:string,amount:string}>,receipts:Array<{date:string,amount:string}>,payments:Array<{date:string,amount:string}>,transfers?:Array<{date:string,amount:string,direction:'in'|'out'}>}} sources */
export function buildDailyFinancialFlow({receivables,payables,receipts,payments,transfers=[]}){
 const days=new Map();
 const fields=['projectedIn','projectedOut','realizedIn','realizedOut','internalTransferIn','internalTransferOut'];
 const add=(rows,key)=>{
  for(const row of rows){
   if(!/^\d{4}-\d{2}-\d{2}$/.test(row.date)||! /^-?\d+$/.test(String(row.amount)))
    throw new Error('CISNE_FINANCE_OWNER_INVARIANT: invalid cash-flow source');
   const item=days.get(row.date)??{date:row.date,projectedIn:0n,projectedOut:0n,realizedIn:0n,realizedOut:0n,internalTransferIn:0n,internalTransferOut:0n};
   item[key]+=BigInt(row.amount);
   days.set(row.date,item);
  }
 };
 add(receivables,fields[0]);add(payables,fields[1]);add(receipts,fields[2]);add(payments,fields[3]);
 for(const row of transfers){
  if(!['in','out'].includes(row.direction)||!/^\d{4}-\d{2}-\d{2}$/.test(row.date)||! /^\d+$/.test(String(row.amount)))
   throw new Error('CISNE_FINANCE_OWNER_INVARIANT: invalid cash-transfer source');
  const key=row.direction==='in'?fields[4]:fields[5];
  const item=days.get(row.date)??{date:row.date,projectedIn:0n,projectedOut:0n,realizedIn:0n,realizedOut:0n,internalTransferIn:0n,internalTransferOut:0n};
  item[key]+=BigInt(row.amount);days.set(row.date,item);
 }
 const sums=Object.fromEntries(fields.map(key=>[key,0n]));
 const items=[...days.values()].sort((a,b)=>a.date.localeCompare(b.date)).map(item=>{
  for(const key of fields)sums[key]+=item[key];
  return {
   date:item.date,
   projectedIn:String(item.projectedIn),
   projectedOut:String(item.projectedOut),
   realizedIn:String(item.realizedIn),
   realizedOut:String(item.realizedOut),
   internalTransferIn:String(item.internalTransferIn),
   internalTransferOut:String(item.internalTransferOut),
   netProjected:String(item.projectedIn-item.projectedOut),
   netRealized:String(item.realizedIn-item.realizedOut),
  };
 });
 const summary=Object.fromEntries(fields.map(key=>[key,String(sums[key])]));
 return {
  items,
  summary:{
   ...summary,
   netProjected:String(sums.projectedIn-sums.projectedOut),
   netRealized:String(sums.realizedIn-sums.realizedOut),
  },
 };
}
