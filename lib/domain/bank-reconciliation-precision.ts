/** PostgreSQL BIGINT bank values must never be coerced into IEEE-754 Number. */
export function exactBankMatchAmount(raw: string): {positive: boolean; absolute: string} {
  if (!/^-?\d+$/.test(raw)) throw new Error('BANK_AMOUNT_NOT_INTEGER');
  const signed = BigInt(raw);
  return {positive: signed >= 0n, absolute: (signed >= 0n ? signed : -signed).toString()};
}
