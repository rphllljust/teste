-- Superlote 27: ERP-only transactional event outbox and CRM mirror poll cursor.
-- Additive schema; no changes to existing rows; no demo data or backup.
-- Outbox events retain historical client ID even after the business row is deleted.
-- The polling cursor is only ephemeral derived state and follows its parent.
CREATE TABLE nextcrm_erp_sync_outbox (
 id text PRIMARY KEY NOT NULL,
 erp_client_id text NOT NULL,
 erp_owner_id text NOT NULL,
 event_kind text NOT NULL CHECK (event_kind IN ('client.changed','identity.approved','account.approved')),
 source_version integer NOT NULL CHECK(source_version>0),
 schema_version integer NOT NULL DEFAULT 1 CHECK(schema_version=1),
 status text NOT NULL DEFAULT 'pending'
  CHECK(status IN ('pending','processing','completed','blocked','dead')),
 attempts integer NOT NULL DEFAULT 0 CHECK(attempts BETWEEN 0 AND 5),
 occurred_at timestamptz NOT NULL DEFAULT now(),
 available_at timestamptz NOT NULL DEFAULT now(),
 lease_until timestamptz,
 processed_at timestamptz,
 last_error_code text CHECK(last_error_code IS NULL OR last_error_code ~ '^[A-Z_]{3,64}$'),
 UNIQUE(erp_client_id,event_kind,source_version)
);
--> statement-breakpoint
CREATE INDEX nextcrm_sync_outbox_due ON nextcrm_erp_sync_outbox(status,available_at,occurred_at)
 WHERE status IN ('pending','processing');
--> statement-breakpoint
CREATE INDEX nextcrm_sync_outbox_owner ON nextcrm_erp_sync_outbox(erp_owner_id,erp_client_id,occurred_at DESC);
--> statement-breakpoint
CREATE TABLE nextcrm_erp_sync_poll_cursors (
 erp_client_id text NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
 instance_key text NOT NULL,
 erp_owner_id text NOT NULL,
 nextcrm_account_id text NOT NULL,
 last_checked_at timestamptz NOT NULL DEFAULT now(),
 last_digest text CHECK(last_digest IS NULL OR last_digest ~ '^[a-f0-9]{64}$'),
 last_error_code text CHECK(last_error_code IS NULL OR last_error_code ~ '^[A-Z_]{3,64}$'),
 PRIMARY KEY (erp_client_id,instance_key)
);
--> statement-breakpoint
CREATE INDEX nextcrm_sync_poll_oldest ON nextcrm_erp_sync_poll_cursors(last_checked_at);
--> statement-breakpoint
CREATE FUNCTION cisne27_client_event() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_OP='INSERT' OR (NEW.row_version>OLD.row_version AND
   (NEW.legal_name IS DISTINCT FROM OLD.legal_name OR
    NEW.trade_name IS DISTINCT FROM OLD.trade_name OR
    NEW.document IS DISTINCT FROM OLD.document OR
    NEW.email IS DISTINCT FROM OLD.email OR
    NEW.phone IS DISTINCT FROM OLD.phone OR
    NEW.status IS DISTINCT FROM OLD.status))
 THEN
   INSERT INTO nextcrm_erp_sync_outbox(id,erp_client_id,erp_owner_id,event_kind,source_version)
   VALUES(gen_random_uuid()::text,NEW.id,NEW.owner_id,'client.changed',NEW.row_version)
   ON CONFLICT (erp_client_id,event_kind,source_version) DO NOTHING;
 END IF;
 RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER cisne27_client_outbox AFTER INSERT OR UPDATE ON clients
 FOR EACH ROW EXECUTE FUNCTION cisne27_client_event();
--> statement-breakpoint
CREATE FUNCTION cisne27_identity_event() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NEW.active IS TRUE AND NEW.verified_at IS NOT NULL AND
  (TG_OP='INSERT' OR OLD.active IS DISTINCT FROM NEW.active OR
   OLD.nextcrm_subject_id IS DISTINCT FROM NEW.nextcrm_subject_id OR
   OLD.instance_key IS DISTINCT FROM NEW.instance_key) THEN
  INSERT INTO nextcrm_erp_sync_outbox(id,erp_client_id,erp_owner_id,event_kind,source_version)
  SELECT gen_random_uuid()::text,c.id,c.owner_id,'identity.approved',c.row_version
  FROM clients c WHERE c.owner_id=NEW.erp_actor_id AND c.status='active'
  ON CONFLICT (erp_client_id,event_kind,source_version) DO NOTHING;
 END IF;
 RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER cisne27_identity_outbox AFTER INSERT OR UPDATE ON nextcrm_erp_identity_mappings
 FOR EACH ROW EXECUTE FUNCTION cisne27_identity_event();
--> statement-breakpoint
CREATE FUNCTION cisne27_account_event() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NEW.active IS TRUE AND NEW.verified_at IS NOT NULL AND
  (TG_OP='INSERT' OR OLD.active IS DISTINCT FROM NEW.active OR
   OLD.nextcrm_account_id IS DISTINCT FROM NEW.nextcrm_account_id OR
   OLD.instance_key IS DISTINCT FROM NEW.instance_key) THEN
  INSERT INTO nextcrm_erp_sync_outbox(id,erp_client_id,erp_owner_id,event_kind,source_version)
  SELECT gen_random_uuid()::text,c.id,c.owner_id,'account.approved',c.row_version
  FROM clients c WHERE c.id=NEW.erp_client_id AND c.owner_id=NEW.erp_owner_id AND c.status='active'
  ON CONFLICT (erp_client_id,event_kind,source_version) DO NOTHING;
 END IF;
 RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER cisne27_account_outbox AFTER INSERT OR UPDATE ON nextcrm_erp_client_account_mappings
 FOR EACH ROW EXECUTE FUNCTION cisne27_account_event();
