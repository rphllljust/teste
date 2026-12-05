/** A data civil (YYYY-MM-DD) is not a UTC timestamp. Keep the calendar day in pt-BR. */
export function formatCivilDatePTBR(
  value: string,
  options: Intl.DateTimeFormatOptions = { dateStyle: 'short' },
): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})(?:$|T)/.exec(value);
  if (!match) return value;
  const year = Number(match[1]), month = Number(match[2]), day = Number(match[3]);
  const civil = new Date(Date.UTC(year, month - 1, day, 12));
  if (civil.getUTCFullYear() !== year || civil.getUTCMonth() !== month - 1 ||
      civil.getUTCDate() !== day) return value;
  return new Intl.DateTimeFormat('pt-BR', { ...options, timeZone: 'UTC' }).format(civil);
}
