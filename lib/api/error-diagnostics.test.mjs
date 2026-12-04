import test from 'node:test';
import assert from 'node:assert/strict';
import { safeErrorDiagnostics } from './error-diagnostics.mjs';

test('retains SQLSTATE and constraint identifiers without logging database details', () => {
  const error = Object.assign(new Error('duplicate key contains customer@email and SQL values'), {
    code: '23505', constraint: 'clients_owner_document_unique', detail: 'private value',
  });
  assert.deepEqual(safeErrorDiagnostics(error), { type: 'Error', sqlState: '23505', constraint: 'clients_owner_document_unique' });
});

test('accepts PostgreSQL SQLSTATE values with uppercase letters', () => {
  assert.deepEqual(safeErrorDiagnostics(Object.assign(new Error('relation is missing'), { code: '42P01' })), {
    type: 'Error', sqlState: '42P01',
  });
});

test('extracts only a PostgreSQL parameter index from its canonical error message', () => {
  const error = Object.assign(new Error('could not determine data type of parameter $4'), { code: '42P08' });
  assert.deepEqual(safeErrorDiagnostics(error), { type: 'Error', sqlState: '42P08', parameter: '4' });
  const unsafe = Object.assign(new Error('could not determine data type of parameter $4; secret'), { code: '42P08' });
  assert.deepEqual(safeErrorDiagnostics(unsafe), { type: 'Error', sqlState: '42P08', parameter: '4' });
});

test('extracts only safe PostgreSQL parameter indexes and positions', () => {
  const error = Object.assign(new Error('parser: failed for parameter $4'), { code: '42P08', position: '127' });
  assert.deepEqual(safeErrorDiagnostics(error), { type: 'Error', sqlState: '42P08', parameter: '4', position: '127' });
  const unsafe = Object.assign(new Error('parameter $4; secret'), { code: '42P08', position: '1; drop' });
  assert.deepEqual(safeErrorDiagnostics(unsafe), { type: 'Error', sqlState: '42P08', parameter: '4' });
});

test('rejects malformed diagnostic fields and omits raw error messages', () => {
  const error = Object.assign(new Error('postgres://user:password@host/database'), {
    code: '23505 SECRET', constraint: 'bad constraint value',
  });
  assert.deepEqual(safeErrorDiagnostics(error), { type: 'Error' });
});

test('staging 503 returns only sanitized SQLSTATE and constraint diagnostics', async () => {
  const previousEnvironment = process.env.RAILWAY_ENVIRONMENT_NAME;
  const previousConsoleError = console.error;
  process.env.RAILWAY_ENVIRONMENT_NAME = 'staging';
  console.error = () => {};
  try {
    const error = Object.assign(new Error('private SQL values must stay hidden'), {
      code: '42P08',
      message: 'could not determine data type of parameter $4',
      constraint: 'crm_opportunity_proposals_owner_proposal_fk',
      detail: 'private row values',
    });
    const { failure } = await import('./http.ts');
    const response = failure(error, { actorId: 'actor-test', correlationId: 'hml-correlation-1234' }, 'proposal.insert-line');
    const body = await response.json();
    assert.equal(response.status, 503);
    assert.equal(body.correlationId, 'hml-correlation-1234');
    assert.deepEqual(body.diagnostic, {
      type: 'Error',
      sqlState: '42P08',
      constraint: 'crm_opportunity_proposals_owner_proposal_fk',
      parameter: '4',
      operation: 'proposal.insert-line',
    });
    assert.doesNotMatch(JSON.stringify(body), /private SQL values|private row values|could not determine/);
  } finally {
    console.error = previousConsoleError;
    if (previousEnvironment === undefined) delete process.env.RAILWAY_ENVIRONMENT_NAME;
    else process.env.RAILWAY_ENVIRONMENT_NAME = previousEnvironment;
  }
});

test('production 503 never returns database diagnostics to clients', async () => {
  const previousEnvironment = process.env.RAILWAY_ENVIRONMENT_NAME;
  const previousConsoleError = console.error;
  process.env.RAILWAY_ENVIRONMENT_NAME = 'production';
  console.error = () => {};
  try {
    const error = Object.assign(new Error('private SQL values must stay hidden'), {
      code: '23503',
      constraint: 'crm_opportunity_proposals_owner_proposal_fk',
    });
    const { failure } = await import('./http.ts');
    const response = failure(error, { actorId: 'actor-test', correlationId: 'prod-correlation-1234' }, 'proposal.insert-line');
    const body = await response.json();
    assert.equal(response.status, 503);
    assert.equal('diagnostic' in body, false);
    assert.doesNotMatch(JSON.stringify(body), /private SQL values|23503|crm_opportunity/);
  } finally {
    console.error = previousConsoleError;
    if (previousEnvironment === undefined) delete process.env.RAILWAY_ENVIRONMENT_NAME;
    else process.env.RAILWAY_ENVIRONMENT_NAME = previousEnvironment;
  }
});
