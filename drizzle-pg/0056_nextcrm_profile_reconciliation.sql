-- Superlote 25: additive, ERP PostgreSQL only.
-- No HML fixtures, client updates, OS state updates or NextCRM database access.
-- No backups are created or scheduled by Superlote 25. Migration is additive only.
CREATE TABLE "nextcrm_erp_client_profile_snapshots" (
  "erp_client_id" text NOT NULL REFERENCES "clients"("id") ON DELETE RESTRICT,
  "erp_owner_id" text NOT NULL,
  "instance_key" text NOT NULL,
  "nextcrm_account_id" text NOT NULL,
  "relationship_fields" jsonb NOT NULL,
  "fields_sha256" text NOT NULL,
  "revision" bigint NOT NULL DEFAULT 1,
  "first_synced_at" timestamptz NOT NULL DEFAULT now(),
  "last_synced_at" timestamptz NOT NULL DEFAULT now(),
  "last_correlation_id" text NOT NULL,
  PRIMARY KEY ("erp_client_id", "instance_key"),
  CONSTRAINT "nextcrm_profile_fields_json" CHECK (jsonb_typeof("relationship_fields")='object'),
  CONSTRAINT "nextcrm_profile_account_uuid" CHECK ("nextcrm_account_id" ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'),
  CONSTRAINT "nextcrm_profile_digest" CHECK ("fields_sha256" ~ '^[a-f0-9]{64}$'),
  CONSTRAINT "nextcrm_profile_revision" CHECK ("revision">0),
  CONSTRAINT "nextcrm_profile_instance" CHECK ("instance_key" ~ '^[A-Za-z0-9_-]{3,128}$')
);
--> statement-breakpoint
CREATE INDEX "nextcrm_profile_owner_tenant_idx"
  ON "nextcrm_erp_client_profile_snapshots" ("erp_owner_id","instance_key","last_synced_at");
--> statement-breakpoint
CREATE TABLE "nextcrm_erp_profile_sync_events" (
  "command_id" text PRIMARY KEY NOT NULL,
  "erp_client_id" text NOT NULL REFERENCES "clients"("id") ON DELETE RESTRICT,
  "erp_actor_id" text NOT NULL,
  "instance_key" text NOT NULL,
  "nextcrm_account_id" text NOT NULL,
  "request_hash" text NOT NULL,
  "previous_hash" text,
  "synced_hash" text NOT NULL,
  "outcome" text NOT NULL,
  "revision" bigint NOT NULL,
  "correlation_id" text NOT NULL,
  "occurred_at" timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT "nextcrm_sync_command_uuid" CHECK ("command_id" ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'),
  CONSTRAINT "nextcrm_sync_request_hash" CHECK ("request_hash" ~ '^[a-f0-9]{64}$'),
  CONSTRAINT "nextcrm_sync_previous_hash" CHECK ("previous_hash" IS NULL OR "previous_hash" ~ '^[a-f0-9]{64}$'),
  CONSTRAINT "nextcrm_sync_synced_hash" CHECK ("synced_hash" ~ '^[a-f0-9]{64}$'),
  CONSTRAINT "nextcrm_sync_outcome" CHECK ("outcome" IN ('created','updated','unchanged')),
  CONSTRAINT "nextcrm_sync_revision" CHECK ("revision">0)
);
--> statement-breakpoint
CREATE INDEX "nextcrm_sync_events_owner_client_idx"
  ON "nextcrm_erp_profile_sync_events" ("erp_actor_id","erp_client_id","occurred_at");
--> statement-breakpoint
-- Reuse the existing Superlote24 append-only audit guard.
CREATE TRIGGER "nextcrm_profile_sync_events_immutable"
  BEFORE UPDATE OR DELETE ON "nextcrm_erp_profile_sync_events"
  FOR EACH ROW EXECUTE FUNCTION "nextcrm_document_immutable_guard"();
