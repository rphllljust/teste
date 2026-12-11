import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { assertEnterpriseIndexPreflight, enterpriseIndexPreflights } from '../../scripts/enterprise-migration-preflight.mjs';

const bank = '0059_bank_statement_owner_source_unique';
const proposals = '0060_proposal_revision_lineage';

test('preflight checks all bank and proposal invariants with SELECT-only SQL', async () => {
  for (const migrationId of [bank, proposals] as const) {
    const seen: string[] = [];
    const result = await assertEnterpriseIndexPreflight(async (sql: string) => {
      seen.push(sql);
      assert.match(sql, /^\s*SELECT EXISTS\s*\(/);
      assert.doesNotMatch(sql, /\b(UPDATE|DELETE|INSERT|DROP|CREATE|ALTER|TRUNCATE)\b/i);
      return {rows:[{violation:false}]};
    }, migrationId);
    assert.deepEqual(result, {checked:true,checks:enterpriseIndexPreflights[migrationId].length});
    assert.equal(seen.length, migrationId === bank ? 2 : 3);
  }
});

test('any duplicate, null owner, cross-owner lineage or self-cycle fails closed', async () => {
  for (const migrationId of [bank, proposals] as const) {
    const checks = enterpriseIndexPreflights[migrationId];
    for (let violated = 0; violated < checks.length; violated++) {
      let called = 0;
      await assert.rejects(
        assertEnterpriseIndexPreflight(async () => ({
          rows:[{violation:called++ === violated}],
        }), migrationId),
        new RegExp('NO_GO:ENTERPRISE_INDEX_PREFLIGHT_' + checks[violated].invariant),
      );
      assert.equal(called, violated + 1, 'must abort before later guards');
    }
  }
});

test('absence of read-only evidence fails closed; unrelated migrations are untouched', async () => {
  for (const rows of [[], [{violation:null}], [{violation:0}], [{violation:'false'}],
    [{violation:false},{violation:false}]]) {
    await assert.rejects(assertEnterpriseIndexPreflight(async () => ({rows}),bank),
      /NO_GO:ENTERPRISE_INDEX_PREFLIGHT_BANK_OWNER_AND_REFERENCES_PRESENT/);
  }
  let called = false;
  assert.deepEqual(await assertEnterpriseIndexPreflight(async () => {called=true;return {rows:[]};},
    '0058_nextcrm_approval_event_reliability'),{checked:false,checks:0});
  assert.equal(called,false);
});

test('existing migrator invokes data preflight before each DDL in the serialized transaction', () => {
  const code = readFileSync(new URL('../../scripts/migrate-postgres.mjs',import.meta.url),'utf8');
  assert.match(code,/pg_advisory_xact_lock/);
  const hook = code.indexOf('await assertEnterpriseIndexPreflight(');
  const ddl = code.indexOf('for (const statement of statements) await client.query(statement)');
  assert.ok(hook > 0 && ddl > hook);
  assert.match(code,/SET LOCAL lock_timeout/);
  assert.match(code,/await client.query\('COMMIT'\)/);
});
