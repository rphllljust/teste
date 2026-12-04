/** Return only stable, non-sensitive fields from database/runtime errors. */
export function safeErrorDiagnostics(error) {
  const source = error && typeof error === 'object' ? error : {};
  const sqlState = typeof source.code === 'string' && /^[0-9A-Z]{5}$/.test(source.code) ? source.code : undefined;
  const constraint = typeof source.constraint === 'string' && /^[A-Za-z0-9_.-]{1,120}$/.test(source.constraint) ? source.constraint : undefined;
  const parameterMatch = typeof source.message === 'string' && /^could not determine data type of parameter \$([1-9][0-9]{0,2})$/.exec(source.message);
  const parameter = parameterMatch?.[1];
  const type = error instanceof Error ? error.name : 'Unknown';
  return { type, ...(sqlState ? { sqlState } : {}), ...(constraint ? { constraint } : {}), ...(parameter ? { parameter } : {}) };
}
