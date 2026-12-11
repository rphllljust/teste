/**
 * Read-only, fail-closed preflight for additive HML migrations 0059/0060.
 * Existing DDL executor owns a single PostgreSQL transaction and a global
 * advisory lock; no backup or production-specific override lives here.
 *
 * The queries run BEFORE any DDL in their respective migrations. Violations
 * abort the parent transaction, without rewriting legacy bank/proposal data.
 */
export const enterpriseIndexPreflights = Object.freeze({
  '0059_bank_statement_owner_source_unique': Object.freeze([
    Object.freeze({
      invariant: 'BANK_OWNER_AND_REFERENCES_PRESENT',
      sql: \`SELECT EXISTS (
        SELECT 1 FROM bank_statements
        WHERE actor_id IS NULL OR btrim(actor_id) = ''
          OR account_reference IS NULL OR btrim(account_reference) = ''
          OR source_reference IS NULL OR btrim(source_reference) = ''
        LIMIT 1
      ) AS violation\`,
    }),
    Object.freeze({
      invariant: 'BANK_SCOPED_SOURCE_NOT_DUPLICATED',
      sql: \`SELECT EXISTS (
        SELECT 1 FROM bank_statements
        GROUP BY actor_id, account_reference, source_reference
        HAVING count(*) > 1
      ) AS violation\`,
    }),
  ]),
  '0060_proposal_revision_lineage': Object.freeze([
    Object.freeze({
      invariant: 'PROPOSAL_SINGLE_SUCCESSOR_PER_OWNER',
      sql: \`SELECT EXISTS (
        SELECT 1 FROM proposals
        WHERE predecessor_id IS NOT NULL
        GROUP BY owner_id, predecessor_id
        HAVING count(*) > 1
      ) AS violation\`,
    }),
    Object.freeze({
      invariant: 'PROPOSAL_LINEAGE_SAME_OWNER_AND_EXISTS',
      sql: \`SELECT EXISTS (
        SELECT 1 FROM proposals child
        LEFT JOIN proposals parent ON parent.id = child.predecessor_id
        WHERE child.predecessor_id IS NOT NULL
          AND (parent.id IS NULL OR child.owner_id <> parent.owner_id)
        LIMIT 1
      ) AS violation\`,
    }),
    Object.freeze({
      invariant: 'PROPOSAL_LINEAGE_NO_SELF_CYCLE',
      sql: \`SELECT EXISTS (
        SELECT 1 FROM proposals
        WHERE predecessor_id IS NOT NULL AND predecessor_id = id
        LIMIT 1
      ) AS violation\`,
    }),
  ]),
});

export async function assertEnterpriseIndexPreflight(query, migrationId) {
  const checks = enterpriseIndexPreflights[migrationId];
  if (!checks) return { checked: false, checks: 0 };
  for (const check of checks) {
    const result = await query(check.sql);
    // A missing or ambiguous database result is NOT proof of a valid dataset.
    if (result?.rows?.length !== 1 ||
        result.rows[0].violation !== false) {
      throw new Error('NO_GO:ENTERPRISE_INDEX_PREFLIGHT_' + check.invariant);
    }
  }
  return { checked: true, checks: checks.length };
}
