/** Format a server-authoritative 4-decimal scaled integer without Number precision loss. */
export function scaled4ToInput(raw: string): string {
 if (!/^-?\d+$/.test(raw)) return '';
 const amount=BigInt(raw);
 const negative=amount<0n;
 const absolute=negative?-amount:amount;
 return (negative?'-':'')+(absolute/10000n).toString()+'.'+(absolute%10000n).toString().padStart(4,'0');
}
