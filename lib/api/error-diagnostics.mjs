/** Return only stable, non-sensitive fields from database/runtime errors. */
export function safeErrorDiagnostics(error) {
  const source = error && typeof error === 'object' ? error : {};
  const sqlState = typeof source.code === 'string' && /^[0-9A-Z]{5}$/.test(source.code) ? source.code : undefined;
  const constraint = typeof source.constraint === 'string' && /^[A-Za-z0-9_.-]{1,120}$/.test(source.constraint) ? source.constraint : undefined;
  const diagnosticText = [source.message, source.detail].filter(value => typeof value === 'string').join(' ');
  const parameterMatch = /parameter\s+\$([1-9][0-9]{0,2})/i.exec(diagnosticText);
  const parameter = parameterMatch?.[1];
  const position = typeof source.position === 'string' && /^[1-9][0-9]{0,5}$/.test(source.position) ? source.position : undefined;
  const type = error instanceof Error ? error.name : 'Unknown';
  return { type, ...(sqlState ? { sqlState } : {}), ...(constraint ? { constraint } : {}), ...(parameter ? { parameter } : {}), ...(position ? { position } : {}) };
}
