import test from 'node:test';
import assert from 'node:assert/strict';
import { POSTGRES_INT4_MAX, quantityScaled } from './execution.ts';

test('execution quantity stays within PostgreSQL integer range', () => {
  assert.equal(quantityScaled('2147,483647'), POSTGRES_INT4_MAX);
  assert.throws(() => quantityScaled('2147,483648'), /limite suportado/);
});
