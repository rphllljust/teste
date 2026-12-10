import {parseAmount} from '../domain/orders';

export type JournalDraftLine={accountId:string;side:'debit'|'credit';amount:string};

/** Monetary arithmetic stays in integer units of 1/10,000 of a real. */
export function validateJournalDraft(lines:JournalDraftLine[]){
 let debit=0n,credit=0n;
 if(lines.length<2||lines.length>100)
  return {valid:false,debit:'0',credit:'0',error:'Informe entre 2 e 100 partidas.'};
 for(const line of lines){
  const amount=parseAmount(line.amount);
  if(!line.accountId||amount===null)
   return {valid:false,debit:String(debit),credit:String(credit),error:'Cada partida exige conta ativa e valor positivo válido.'};
  if(line.side==='debit')debit+=BigInt(amount);
  else if(line.side==='credit')credit+=BigInt(amount);
  else return {valid:false,debit:String(debit),credit:String(credit),error:'Natureza contábil inválida.'};
 }
 const valid=debit>0n&&credit>0n&&debit===credit;
 return {valid,debit:String(debit),credit:String(credit),
  error:valid?'':'A soma dos débitos deve ser igual à soma dos créditos, ambos positivos.'};
}

export type AccountingReceipt={ok?:boolean;error?:string;resource?:{
 type?:string;id?:string;status?:string;reversalOf?:string
}};
export function requireAccountingReceipt(
 response:AccountingReceipt|null|undefined,
 type:'accounting-account'|'accounting-journal'|'accounting-journal-reversal',
 expectedId?:string,
 originalId?:string,
):string{
 const resource=response?.resource;
 if(response?.ok!==true||resource?.type!==type||
  typeof resource.id!=='string'||!(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(resource.id))||
  (expectedId!==undefined&&resource.id!==expectedId)||
  (type!=='accounting-account'&&resource.status!=='posted')||
  (type==='accounting-journal-reversal'&&(originalId===undefined||resource.reversalOf!==originalId)))
   throw new Error('O servidor não confirmou o lançamento persistido. Consulte o diário antes de reenviar.');
 return resource.id;
}
