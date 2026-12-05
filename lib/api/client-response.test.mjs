import test from 'node:test';
import assert from 'node:assert/strict';
import { ApiResponseError, readApiJson } from './client-response.ts';

function response({ status = 200, body = '', ok = status >= 200 && status < 300 } = {}) {
  return { status, ok, text: async () => body };
}

test('distinguishes an empty successful collection from a failed response', async () => {
  const result = await readApiJson(response({ body: '{"items":[]}' }), 'Não foi possível consultar a lista.');
  assert.deepEqual(result, { items: [] });
  await assert.rejects(
    readApiJson(response({ status: 503, body: '<html>upstream unavailable</html>' }), 'Não foi possível consultar a lista.'),
    error => error instanceof ApiResponseError && error.retryable && error.message.includes('resposta inválida'),
  );
});

test('uses API error messages for JSON failures and status fallback when absent', async () => {
  await assert.rejects(
    readApiJson(response({ status: 403, ok: false, body: '{"error":"Acesso negado."}' }), 'Consulta indisponível.'),
    /Acesso negado/,
  );
  await assert.rejects(
    readApiJson(response({ status: 503, ok: false, body: '{}' }), 'Consulta indisponível.'),
    /HTTP 503/,
  );
});

test('does not expose non-JSON proxy bodies or JSON parser details', async () => {
  await assert.rejects(
    readApiJson(response({ status: 502, body: 'secret proxy HTML' }), 'Consulta indisponível.'),
    error => error.message.includes('resposta inválida') && !error.message.includes('secret'),
  );
});
