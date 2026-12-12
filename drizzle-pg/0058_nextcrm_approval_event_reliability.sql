-- Superlote 28: fix approval-event deduplication without replacing the S27 outbox.
-- The S27 UNIQUE(client,kind,client_version) suppresses a legitimate renewed
-- identity/account approval when the ERP client version stays unchanged.
-- Preserve all rows, all S27 triggers and rollback safety; no data seeds.
CREATE UNIQUE INDEX nextcrm_sync_client_change_once_per_version
  ON nextcrm_erp_sync_outbox(erp_client_id,event_kind,source_version)
  WHERE event_kind='client.changed';
--> statement-breakpoint
DO $$
DECLARE old_constraint text;
BEGIN
 SELECT conname INTO old_constraint
 FROM pg_constraint
 WHERE conrelid='nextcrm_erp_sync_outbox'::regclass
   AND contype='u'
   AND pg_get_constraintdef(oid)='UNIQUE (erp_client_id, event_kind, source_version)';
 IF old_constraint IS NULL THEN
  RAISE EXCEPTION 'S28 requires the exact S27 approval-event uniqueness constraint';
 END IF;
 EXECUTE format('ALTER TABLE nextcrm_erp_sync_outbox DROP CONSTRAINT %I',old_constraint);
END $$;
--> statement-breakpoint
-- A business client change is still idempotent for one committed row version.
CREATE OR REPLACE FUNCTION cisne27_client_event() RETURNS trigger LANGUAGE plpgsql AS $$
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
  ON CONFLICT DO NOTHING;
 END IF;
 RETURN NEW;
END $$;
--> statement-breakpoint
-- Every newly verified/re-verified identity generates a fresh durable event,
-- even when a client has not changed version. Unverified/revoked events are
-- never allowed to create a CRM principal.
CREATE OR REPLACE FUNCTION cisne27_identity_event() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE approval_changed boolean := TG_OP='INSERT';
BEGIN
 IF TG_OP='UPDATE' THEN
  approval_changed :=
    OLD.active IS DISTINCT FROM NEW.active OR
    OLD.verified_at IS DISTINCT FROM NEW.verified_at OR
    OLD.nextcrm_subject_id IS DISTINCT FROM NEW.nextcrm_subject_id OR
    OLD.instance_key IS DISTINCT FROM NEW.instance_key;
 END IF;
 IF approval_changed AND NEW.active IS TRUE AND NEW.verified_at IS NOT NULL THEN
  INSERT INTO nextcrm_erp_sync_outbox(id,erp_client_id,erp_owner_id,event_kind,source_version)
  SELECT gen_random_uuid()::text,c.id,c.owner_id,'identity.approved',c.row_version
  FROM clients c WHERE c.owner_id=NEW.erp_actor_id AND c.status='active';
 END IF;
 RETURN NEW;
END $$;
--> statement-breakpoint
-- Account re-approval follows the same rule: it is an approval operation,
-- not a mutation of the ERP client's row_version.
CREATE OR REPLACE FUNCTION cisne27_account_event() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE approval_changed boolean := TG_OP='INSERT';
BEGIN
 IF TG_OP='UPDATE' THEN
  approval_changed :=
    OLD.active IS DISTINCT FROM NEW.active OR
    OLD.verified_at IS DISTINCT FROM NEW.verified_at OR
    OLD.nextcrm_account_id IS DISTINCT FROM NEW.nextcrm_account_id OR
    OLD.instance_key IS DISTINCT FROM NEW.instance_key;
 END IF;
 IF approval_changed AND NEW.active IS TRUE AND NEW.verified_at IS NOT NULL THEN
  INSERT INTO nextcrm_erp_sync_outbox(id,erp_client_id,erp_owner_id,event_kind,source_version)
  SELECT gen_random_uuid()::text,c.id,c.owner_id,'account.approved',c.row_version
  FROM clients c WHERE c.id=NEW.erp_client_id AND c.owner_id=NEW.erp_owner_id
    AND c.status='active';
 END IF;
 RETURN NEW;
END $$;
