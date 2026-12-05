-- Wave 17 G. Cost centers are an optional dimension of REAL balanced journal lines.
-- Existing journals remain valid (NULL dimension). No backfill or synthetic ledger.
CREATE TABLE accounting_cost_centers (
 id text PRIMARY KEY,
 owner_id text NOT NULL,
 code text NOT NULL CHECK(length(trim(code)) BETWEEN 2 AND 32),
 name text NOT NULL CHECK(length(trim(name)) BETWEEN 3 AND 160),
 status text NOT NULL DEFAULT 'active' CHECK(status IN ('active','inactive')),
 row_version integer NOT NULL DEFAULT 1 CHECK(row_version>0),
 created_at timestamptz NOT NULL DEFAULT now(),
 updated_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(owner_id,id),
 UNIQUE(owner_id,code)
);
--> statement-breakpoint
CREATE INDEX accounting_cost_centers_owner_status ON accounting_cost_centers(owner_id,status,code);
--> statement-breakpoint
CREATE TABLE accounting_cost_center_events (
 id text PRIMARY KEY,
 owner_id text NOT NULL,
 cost_center_id text NOT NULL,
 actor_id text NOT NULL,
 action text NOT NULL CHECK(action IN ('create','revise','deactivate','activate')),
 row_version integer NOT NULL CHECK(row_version>0),
 request_hash text NOT NULL,
 result jsonb NOT NULL,
 correlation_id text NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now(),
 FOREIGN KEY(owner_id,cost_center_id) REFERENCES accounting_cost_centers(owner_id,id)
);
--> statement-breakpoint
CREATE INDEX accounting_cost_center_events_owner_history ON accounting_cost_center_events(owner_id,cost_center_id,created_at,id);
--> statement-breakpoint
CREATE TRIGGER accounting_cost_center_events_immutable BEFORE UPDATE OR DELETE ON accounting_cost_center_events
 FOR EACH ROW EXECUTE FUNCTION svc_forbid_mutation();
--> statement-breakpoint
ALTER TABLE journal_lines ADD COLUMN cost_center_id text REFERENCES accounting_cost_centers(id);
--> statement-breakpoint
CREATE INDEX journal_lines_cost_center_idx ON journal_lines(cost_center_id,entry_id) WHERE cost_center_id IS NOT NULL;
--> statement-breakpoint
CREATE FUNCTION cisne_journal_cost_center_scope() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NEW.cost_center_id IS NOT NULL AND NOT EXISTS (
  SELECT 1 FROM accounting_cost_centers c
  JOIN journal_entries j ON j.actor_id=c.owner_id
  WHERE j.id=NEW.entry_id AND c.id=NEW.cost_center_id
 ) THEN RAISE EXCEPTION 'CISNE_COST_CENTER_TENANT_INVARIANT'; END IF;
 RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER journal_lines_cost_center_owner_guard BEFORE INSERT OR UPDATE ON journal_lines
 FOR EACH ROW EXECUTE FUNCTION cisne_journal_cost_center_scope();
