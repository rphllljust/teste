-- Wave 17 F. Forecastable partial collection schedules linked to genuine A/R.
-- Scheduling is neither settlement nor invoice; never fabricate a cash/GL entry.
CREATE TABLE finance_receivable_plans(
 id text PRIMARY KEY,
 actor_id text NOT NULL,
 receivable_id text NOT NULL REFERENCES receivables(id),
 collection_case_id text REFERENCES finance_collection_cases(id),
 reference text NOT NULL CHECK(length(trim(reference)) BETWEEN 3 AND 160),
 total_scaled bigint NOT NULL CHECK(total_scaled>0 AND total_scaled<=2147483647),
 status text NOT NULL DEFAULT 'active' CHECK(status IN ('active','cancelled')),
 row_version integer NOT NULL DEFAULT 1 CHECK(row_version>0),
 created_at timestamptz NOT NULL DEFAULT now(),
 updated_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(actor_id,id)
);
--> statement-breakpoint
CREATE UNIQUE INDEX finance_receivable_one_active_plan ON finance_receivable_plans(actor_id,receivable_id) WHERE status='active';
--> statement-breakpoint
CREATE INDEX finance_receivable_plan_history ON finance_receivable_plans(actor_id,receivable_id,created_at DESC,id);
--> statement-breakpoint
CREATE TABLE finance_receivable_plan_lines(
 id text PRIMARY KEY,
 plan_id text NOT NULL,
 actor_id text NOT NULL,
 position integer NOT NULL CHECK(position BETWEEN 1 AND 24),
 due_on date NOT NULL,
 amount_scaled bigint NOT NULL CHECK(amount_scaled>0 AND amount_scaled<=2147483647),
 UNIQUE(plan_id,position),
 UNIQUE(plan_id,due_on),
 FOREIGN KEY(actor_id,plan_id) REFERENCES finance_receivable_plans(actor_id,id)
);
--> statement-breakpoint
CREATE INDEX finance_receivable_plan_due ON finance_receivable_plan_lines(actor_id,due_on,plan_id);
--> statement-breakpoint
CREATE TRIGGER finance_receivable_plan_lines_immutable BEFORE UPDATE OR DELETE ON finance_receivable_plan_lines
 FOR EACH ROW EXECUTE FUNCTION svc_forbid_mutation();
--> statement-breakpoint
CREATE TABLE finance_receivable_plan_events(
 id text PRIMARY KEY,
 plan_id text NOT NULL,
 actor_id text NOT NULL,
 action text NOT NULL CHECK(action IN ('create','cancel')),
 request_hash text NOT NULL,
 result jsonb NOT NULL,
 correlation_id text NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now(),
 FOREIGN KEY(actor_id,plan_id) REFERENCES finance_receivable_plans(actor_id,id)
);
--> statement-breakpoint
CREATE INDEX finance_receivable_plan_events_history ON finance_receivable_plan_events(actor_id,plan_id,created_at,id);
--> statement-breakpoint
CREATE TRIGGER finance_receivable_plan_events_immutable BEFORE UPDATE OR DELETE ON finance_receivable_plan_events
 FOR EACH ROW EXECUTE FUNCTION svc_forbid_mutation();
--> statement-breakpoint
CREATE FUNCTION cisne_receivable_plan_scope() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NOT EXISTS(SELECT 1 FROM receivables r JOIN invoices i ON i.id=r.invoice_id
  JOIN service_orders o ON o.id=i.order_id WHERE r.id=NEW.receivable_id AND o.owner_id=NEW.actor_id)
 THEN RAISE EXCEPTION 'CISNE_RECEIVABLE_PLAN_OWNER_SCOPE'; END IF;
 IF NEW.collection_case_id IS NOT NULL AND NOT EXISTS(
  SELECT 1 FROM finance_collection_cases c
  WHERE c.id=NEW.collection_case_id AND c.actor_id=NEW.actor_id AND c.receivable_id=NEW.receivable_id)
 THEN RAISE EXCEPTION 'CISNE_RECEIVABLE_PLAN_CASE_SCOPE'; END IF;
 RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER finance_receivable_plan_owner_check BEFORE INSERT OR UPDATE ON finance_receivable_plans
 FOR EACH ROW EXECUTE FUNCTION cisne_receivable_plan_scope();
