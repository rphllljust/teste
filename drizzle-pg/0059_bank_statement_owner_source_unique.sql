-- Scope manual bank statement source uniqueness to the canonical authenticated owner.
-- Existing index (account_reference, source_reference) incorrectly reserves a
-- source reference across ALL tenants, contradicting actor-scoped bank data.
-- Create the stronger per-owner unique index FIRST; drop the legacy global
-- uniqueness index only after creation succeeds in the migrator transaction.
-- No bank statement, reconciliation, payment or audit fact is updated/deleted.
CREATE UNIQUE INDEX IF NOT EXISTS "bank_statement_owner_account_source"
  ON "bank_statements" ("actor_id", "account_reference", "source_reference");--> statement-breakpoint
DROP INDEX IF EXISTS "bank_statement_account_source";
