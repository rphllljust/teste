/** Use the existing same-origin ERP session endpoints; never handle passwords in the shell. */
export async function endErpSession(fetcher: typeof fetch = fetch): Promise<'/staging-login'|'/production-login'> {
  // The production endpoint is explicitly 404 outside production. Avoid inferring
  // the environment from a hostname, URL query parameter or a client-side token.
  const probe = await fetcher('/api/auth/production-login', {
    credentials: 'same-origin', cache: 'no-store', redirect: 'error',
  });
  if (probe.status !== 404 && !probe.ok) throw new Error('Ambiente de autenticação indisponível.');
  const production = probe.ok;
  const endpoint = production ? '/api/auth/production-login' : '/api/auth/staging-login';
  const response = await fetcher(endpoint, {
    method: 'DELETE', credentials: 'same-origin', cache: 'no-store', redirect: 'error',
  });
  if (!response.ok) throw new Error('Não foi possível encerrar a sessão.');
  const body: unknown = await response.json();
  if (typeof body !== 'object' || body === null ||
      !('authenticated' in body) || body.authenticated !== false)
    throw new Error('O encerramento da sessão não foi confirmado.');
  return production ? '/production-login' : '/staging-login';
}
