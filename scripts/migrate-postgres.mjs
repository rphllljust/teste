import { readFile } from 'node:fs/promises';
import {gateStagingPredeploy} from './staging-ci-release-gate.mjs';
import {assertEnterpriseIndexPreflight} from './enterprise-migration-preflight.mjs';
import {provisionS28HmlRafael} from './provision-s28-hml-rafael.mjs';
import {provisionS28HmlAbrahim} from './provision-s28-hml-abrahim.mjs';
import { Pool } from 'pg';
import { PROTECTED_MIGRATION, validateRestoreAttestation, isVerifiedEmptyInstallation } from './migration-safety.mjs';
import { assertNextcrmMigrationPreflight, NEXTCRM_BRIDGE_MIGRATIONS, NEXTCRM_BRIDGE_TABLES } from './nextcrm-migration-preflight.mjs';

// Mandatory preflight: no staging DDL or data operation before exact GitHub CI attestation.
// CI/disposable database tests have no Railway environment and run unchanged.
await gateStagingPredeploy();

// Source-controlled, append-only migrations. Neither this script nor its
// connection string may point to the isolated NextCRM database.
if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is required for PostgreSQL migrations');
const migrations = [
  { id: '0000_salty_lilith', file: '../drizzle-pg/0000_salty_lilith.sql' },
  { id: '0001_native_crm', file: '../drizzle-pg/0001_native_crm.sql' },
  { id: '0002_crm_proposal_origin', file: '../drizzle-pg/0002_crm_proposal_origin.sql' },
  { id: '0003_nextcrm_document_bridge', file: '../drizzle-pg/0003_nextcrm_document_bridge.sql' },
  { id: '0003_finance_audit', file: '../drizzle-pg/0003_finance_audit.sql' },
  { id: '0004_cash_transfers', file: '../drizzle-pg/0004_cash_transfers.sql' },
  { id: '0005_finance_period_closes', file: '../drizzle-pg/0005_finance_period_closes.sql' },
  { id: '0006_professionals', file: '../drizzle-pg/0006_professionals.sql' },
  { id: '0007_assets', file: '../drizzle-pg/0007_assets.sql' },
  { id: '0008_inventory_ledger', file: '../drizzle-pg/0008_inventory_ledger.sql' },
  { id: '0009_workflow_approvals', file: '../drizzle-pg/0009_workflow_approvals.sql' },
  { id: '0010_resource_allocations', file: '../drizzle-pg/0010_resource_allocations.sql' },
  { id: '0011_inventory_consumption', file: '../drizzle-pg/0011_inventory_consumption.sql' },
  { id: '0012_field_service_measurements', file: '../drizzle-pg/0012_field_service_measurements.sql' },
  { id: '0013_workflow_business_commands', file: '../drizzle-pg/0013_workflow_business_commands.sql' },
  { id: '0014_manual_fiscal_documents', file: '../drizzle-pg/0014_manual_fiscal_documents.sql' },
  { id: '0015_fiscal_bigint_integrity', file: '../drizzle-pg/0015_fiscal_bigint_integrity.sql' },
  { id: '0016_field_service_measurement_lifecycle', file: '../drizzle-pg/0016_field_service_measurement_lifecycle.sql' },
  { id: '0017_enterprise_tenancy_foundation', file: '../drizzle-pg/0017_enterprise_tenancy_foundation.sql' },
  { id: '0018_accounting_invoice_links', file: '../drizzle-pg/0018_accounting_invoice_links.sql' },
  { id: '0019_native_invoice_posting_rules', file: '../drizzle-pg/0019_native_invoice_posting_rules.sql' },
  { id: '0020_receivable_cash_ledger', file: '../drizzle-pg/0020_receivable_cash_ledger.sql' },
  { id: '0021_chart_accounts_tenant_unique', file: '../drizzle-pg/0021_chart_accounts_tenant_unique.sql' },
  { id: '0022_native_payable_accounting', file: '../drizzle-pg/0022_native_payable_accounting.sql' },
  { id: '0023_procurement_supplier_three_way_match', file: '../drizzle-pg/0023_procurement_supplier_three_way_match.sql' },
  { id: '0024_enterprise_owner_query_indexes', file: '../drizzle-pg/0024_enterprise_owner_query_indexes.sql' },
  { id: '0025_controlling_budgets', file: '../drizzle-pg/0025_controlling_budgets.sql' },
  { id: '0025_finance_payment_runs', file: '../drizzle-pg/0025_finance_payment_runs.sql' },
  { id: '0026_bank_assisted_match_batches', file: '../drizzle-pg/0026_bank_assisted_match_batches.sql' },
  { id: '0027_finance_collection_cases', file: '../drizzle-pg/0027_finance_collection_cases.sql' },
  { id: '0028_enterprise_project_cost_allocations', file: '../drizzle-pg/0028_enterprise_project_cost_allocations.sql' },
  { id: '0029_enterprise_os_work_packages', file: '../drizzle-pg/0029_enterprise_os_work_packages.sql' },
  { id: '0030_enterprise_external_references', file: '../drizzle-pg/0030_enterprise_external_references.sql' },
  { id: '0031_enterprise_external_reference_review', file: '../drizzle-pg/0031_enterprise_external_reference_review.sql' },
  { id: '0032_enterprise_cnae_activities', file: '../drizzle-pg/0032_enterprise_cnae_activities.sql' },
  { id: '0033_cisne_dual_owner_declarations', file: '../drizzle-pg/0033_cisne_dual_owner_declarations.sql' },
  { id: '0034_service_need_to_execution', file: '../drizzle-pg/0034_service_need_to_execution.sql' },
  { id: '0035_service_ops_enterprise_commercial_field', file: '../drizzle-pg/0035_service_ops_enterprise_commercial_field.sql' },
  { id: '0036_cisne_individual_auth_and_evidence', file: '../drizzle-pg/0036_cisne_individual_auth_and_evidence.sql' },
  { id: '0037_service_plan_revision_and_acceptance', file: '../drizzle-pg/0037_service_plan_revision_and_acceptance.sql' },
  { id: '0038_service_measurement_finance_bridge', file: '../drizzle-pg/0038_service_measurement_finance_bridge.sql' },
  { id: '0039_service_material_catalog_binding', file: '../drizzle-pg/0039_service_material_catalog_binding.sql' },
  { id: '0040_service_enterprise_execution_and_supply', file: '../drizzle-pg/0040_service_enterprise_execution_and_supply.sql' },
  { id: '0041_mrp_approval_revocation', file: '../drizzle-pg/0041_mrp_approval_revocation.sql' },
  { id: '0042_cash_transfer_reversal_dates', file: '../drizzle-pg/0042_cash_transfer_reversal_dates.sql' },
  { id: '0043_crm_engagements_forecast', file: '../drizzle-pg/0043_crm_engagements_forecast.sql' },
  { id: '0044_rental_service_lifecycle', file: '../drizzle-pg/0044_rental_service_lifecycle.sql' },
  { id: '0045_transport_dispatch', file: '../drizzle-pg/0045_transport_dispatch.sql' },
  { id: '0046_purchase_requisitions', file: '../drizzle-pg/0046_purchase_requisitions.sql' },
  { id: '0047_order_inventory_closeout', file: '../drizzle-pg/0047_order_inventory_closeout.sql' },
  { id: '0048_finance_collection_followups', file: '../drizzle-pg/0048_finance_collection_followups.sql' },
  { id: '0049_receivable_installment_plans', file: '../drizzle-pg/0049_receivable_installment_plans.sql' },
  { id: '0050_service_order_wbs_terminal', file: '../drizzle-pg/0050_service_order_wbs_terminal.sql' },
  { id: '0051_accounting_cost_centers', file: '../drizzle-pg/0051_accounting_cost_centers.sql' },
  { id: '0052_finance_collection_command_receipts', file: '../drizzle-pg/0052_finance_collection_command_receipts.sql' },
  { id: '0053_superlote18_domain_events', file: '../drizzle-pg/0053_superlote18_domain_events.sql' },
  { id: '0054_crm_visit_interaction', file: '../drizzle-pg/0054_crm_visit_interaction.sql' },
  { id: '0055_enterprise_money_bigint', file: '../drizzle-pg/0055_enterprise_money_bigint.sql' },
  { id: '0056_nextcrm_profile_reconciliation', file: '../drizzle-pg/0056_nextcrm_profile_reconciliation.sql' },
  { id: '0057_nextcrm_automatic_sync', file: '../drizzle-pg/0057_nextcrm_automatic_sync.sql' },
  { id: '0058_nextcrm_approval_event_reliability', file: '../drizzle-pg/0058_nextcrm_approval_event_reliability.sql' },
  { id: '0059_bank_statement_owner_source_unique', file: '../drizzle-pg/0059_bank_statement_owner_source_unique.sql' },
  { id: '0060_proposal_revision_lineage', file: '../drizzle-pg/0060_proposal_revision_lineage.sql' },
];

const pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 1, connectionTimeoutMillis: 5000 });
const client = await pool.connect();
try {
  await client.query('BEGIN');
  await client.query('SELECT pg_advisory_xact_lock($1)', [510230026]);
  await client.query(`CREATE TABLE IF NOT EXISTS _cisne_schema_migrations (
    id text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now()
  )`);
  // Preflight BEFORE running any historical migration. The finance-first and
  // document-first ledgers use different IDs for the SAME NextCRM objects.
  // A transaction rollback preserves the existing ledger and domain records.
  const knownIds = Object.values(NEXTCRM_BRIDGE_MIGRATIONS);
  // A single PostgreSQL client owns this transaction; do not issue concurrent queries on it.
  const appliedNextcrm = await client.query('SELECT id FROM _cisne_schema_migrations WHERE id = ANY($1::text[])', [knownIds]);
  const existingNextcrmTables = await client.query(`SELECT c.relname AS name FROM pg_catalog.pg_class AS c
      JOIN pg_catalog.pg_namespace AS n ON n.oid=c.relnamespace
      WHERE n.nspname=current_schema() AND c.relkind IN ('r','p')
        AND c.relname = ANY($1::text[])`, [NEXTCRM_BRIDGE_TABLES]);
  assertNextcrmMigrationPreflight({
    manifestIds: migrations.map(migration => migration.id),
    appliedIds: appliedNextcrm.rows.map(row => row.id),
    presentTables: existingNextcrmTables.rows.map(row => row.name),
  });
  // Verify fresh installation using the LIVE catalog under an advisory transaction
  // lock. No user tables/views/sequences in ANY non-system schema and no history
  // are allowed. If any object exists, protected migrations demand real
  // restore evidence exactly as before.
  const catalog = await client.query(`SELECT COUNT(*)::integer AS count FROM pg_catalog.pg_class AS c
      JOIN pg_catalog.pg_namespace AS n ON n.oid=c.relnamespace
      WHERE n.nspname NOT IN ('pg_catalog','information_schema')
        AND n.nspname !~ '^pg_'
        AND c.relkind IN ('r','p','v','m','f','S')
        AND NOT(n.nspname='public' AND c.relname='_cisne_schema_migrations')`);
  const ledger = await client.query('SELECT COUNT(*)::integer AS count FROM _cisne_schema_migrations');
  const namespace = await client.query('SELECT current_schema() AS schema');
  const firstInstall=namespace.rows[0]?.schema==='public'&&isVerifiedEmptyInstallation({
    userRelations:catalog.rows[0]?.count,
    ledgerRows:ledger.rows[0]?.count,
  });
  if(firstInstall)console.info('CISNE_FIRST_INSTALL: verified empty catalog and migration ledger');
  const completed = await client.query('SELECT id FROM _cisne_schema_migrations WHERE id=$1', [PROTECTED_MIGRATION]);
  if (!completed.rowCount) {
    const protectedSql = await readFile(new URL('../drizzle-pg/' + PROTECTED_MIGRATION + '.sql', import.meta.url), 'utf8');
    if(!firstInstall)validateRestoreAttestation({ migrationId: PROTECTED_MIGRATION, sql: protectedSql });
  }
  const nextcrmMigration = '0003_nextcrm_document_bridge';
  const nextcrmApplied = await client.query('SELECT id FROM _cisne_schema_migrations WHERE id=$1', [nextcrmMigration]);
  if (!nextcrmApplied.rowCount) {
    const nextcrmSql = await readFile(new URL('../drizzle-pg/' + nextcrmMigration + '.sql', import.meta.url), 'utf8');
    if(!firstInstall)validateRestoreAttestation({ migrationId: nextcrmMigration, sql: nextcrmSql, env: { ...process.env, CISNE_DB_RESTORE_ATTESTATION: process.env.CISNE_DB_RESTORE_ATTESTATION_0003 } });
  }
  for (const migration of migrations) {
    const result = await client.query('SELECT id FROM _cisne_schema_migrations WHERE id=$1', [migration.id]);
    if (result.rows.length) continue;
    // Read-only HML/data preflight immediately BEFORE each uniqueness DDL.
    // This runs inside the existing single-client advisory-locked transaction;
    // a violation rolls the migration attempt back with no legacy data edits.
    if (migration.id === '0059_bank_statement_owner_source_unique' ||
        migration.id === '0060_proposal_revision_lineage') {
      await client.query("SET LOCAL lock_timeout = '15s'");
      const proof = await assertEnterpriseIndexPreflight(
        sql => client.query(sql), migration.id,
      );
      console.info('CISNE_ENTERPRISE_INDEX_PREFLIGHT_PASS',
        JSON.stringify({ migration: migration.id, checks: proof.checks }));
    }
    const sql = await readFile(new URL(migration.file, import.meta.url), 'utf8');
    const statements = sql.split('--> statement-breakpoint').map(part => part.trim()).filter(Boolean);
    for (const statement of statements) await client.query(statement);
    await client.query('INSERT INTO _cisne_schema_migrations(id) VALUES ($1)', [migration.id]);
  }
  await client.query('COMMIT');
  // Explicitly approved, HML-only owner activation after migration success.
  const hmlOwner=await provisionS28HmlRafael(client,process.env);
  if(hmlOwner.state!=='disabled')console.info('CISNE_HML_RAFAEL_OWNER_PROVISION',hmlOwner.state);
  const hmlOwnerA=await provisionS28HmlAbrahim(client,process.env);
  if(hmlOwnerA.state!=='disabled')console.info('CISNE_HML_ABRAHIM_OWNER_PROVISION',hmlOwnerA.state);
} catch (error) {
  await client.query('ROLLBACK');
  throw error;
} finally {
  client.release();
  await pool.end();
}
