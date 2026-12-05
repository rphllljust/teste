/** Frontend-only date helper; the production auth/HTTP boundary is NOT copied. */
export function validDate(value:string):boolean{return /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(value)&&Number.isFinite(Date.parse(value+'T12:00:00Z'))&&new Date(value+'T12:00:00Z').toISOString().slice(0,10)===value;}
