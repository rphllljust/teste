-- Wave 17 G. True cost-center analytical attribution of posted GL expense debit lines.
-- Never creates a second GL journal or fabricated bank movement.
CREATE TABLE accounting_cost_centers(
 id text PRIMARY KEY,
 actor_id text NOT NULL,
 code text NOT NULL CHECK(length(trim(code)) BETWEEN 2 AND 40),
 name text NOT NULL CHECK(length(trim(name)) BETWEEN 3 AND 160),
 status text NOT NULL DEFAULT 'active' CHECK(status IN ('active','inactive')),
 row_version integer NOT NULL DEFAULT 1 CHECK(row_version>0),
 created_at timestamptz NOT NULL DEFAULT now(),
 updated_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(actor_id,code),
 UNIQUE(actor_id,id)
);
--> statement-breakpoint
CREATE TABLE accounting_cost_center_allocations(
 id text PRIMARY KEY,
 actor_id text NOT NULL,
 cost_center_id text NOT NULL,
 journal_line_id text NOT NULL REFERENCES journal_lines(id),
 kind text NOT NULL CHECK(kind IN ('allocate','reverse')),
 amount_scaled bigint NOT NULL CHECK(amount_scaled>0),
 reverses_id text UNIQUE REFERENCES accounting_cost_center_allocations(id),
 reference text NOT NULL CHECK(length(trim(reference)) BETWEEN 3 AND 160),
 command_key text NOT NULL UNIQUE,
 request_hash text NOT NULL,
 correlation_id text NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now(),
 CHECK((kind='allocate' AND reverses_id IS NULL) OR (kind='reverse' AND reverses_id IS NOT NULL)),
 FOREIGN KEY(actor_id,cost_center_id) REFERENCES accounting_cost_centers(actor_id,id)
);
--> statement-breakpoint
CREATE INDEX accounting_cost_center_allocations_account_line ON accounting_cost_center_allocations(actor_id,journal_line_id,created_at,id);
--> statement-breakpoint
CREATE INDEX accounting_cost_center_allocations_center_history ON accounting_cost_center_allocations(actor_id,cost_center_id,created_at,id);
--> statement-breakpoint
CREATE TRIGGER accounting_cost_center_allocations_immutable
 BEFORE UPDATE OR DELETE ON accounting_cost_center_allocations
 FOR EACH ROW EXECUTE FUNCTION svc_forbid_mutation();
--> statement-breakpoint
CREATE FUNCTION cisne_cost_center_allocation_scope() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NOT EXISTS(SELECT 1 FROM journal_lines l JOIN journal_entries j ON j.id=l.entry_id
  JOIN chart_accounts a ON a.id=l.account_id AND a.actor_id=j.actor_id
  WHERE l.id=NEW.journal_line_id AND j.actor_id=NEW.actor_id AND j.status='posted'
   AND a.type='expense' AND l.debit>0 AND l.credit=0)
 THEN RAISE EXCEPTION 'CISNE_COST_CENTER_POSTED_EXPENSE_ONLY'; END IF;
 IF NEW.kind='reverse' AND NOT EXISTS(SELECT 1 FROM accounting_cost_center_allocations original
   WHERE original.id=NEW.reverses_id AND original.actor_id=NEW.actor_id
    AND original.kind='allocate' AND original.journal_line_id=NEW.journal_line_id
    AND original.cost_center_id=NEW.cost_center_id AND original.amount_scaled=NEW.amount_scaled)
 THEN RAISE EXCEPTION 'CISNE_COST_CENTER_REVERSAL_SCOPE'; END IF;
 RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER accounting_cost_center_allocation_owner_check BEFORE INSERT ON accounting_cost_center_allocations
 FOR EACH ROW EXECUTE FUNCTION cisne_cost_center_allocation_scope();
