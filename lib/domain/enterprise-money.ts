/** Exact BRL formatting for integer cents transported as SQL bigint strings.
 * Never roundtrip financial cents through Number or floating point.
 * Invalid fields render unavailable instead of a fabricated zero.
 */
const cents=/^-?(?:0|[1-9][0-9]{0,38})$/;
export function parseEnterpriseCents(value:unknown):bigint|null{
 if(typeof value!=='string'||!cents.test(value))return null;
 try{return BigInt(value);}catch{return null;}
}
export function formatEnterpriseCents(value:unknown):string{
 const amount=parseEnterpriseCents(value);
 if(amount===null)return 'Indisponível';
 const negative=amount<0n,positive=negative?-amount:amount;
 const reais=(positive/100n).toLocaleString('pt-BR');
 const centavos=(positive%100n).toString().padStart(2,'0');
 return (negative?'-':'')+'R$ '+reais+','+centavos;
}
export function enterpriseCentsDifference(left:unknown,right:unknown):string|null{
 const a=parseEnterpriseCents(left),b=parseEnterpriseCents(right);
 return a===null||b===null?null:(a-b).toString();
}
