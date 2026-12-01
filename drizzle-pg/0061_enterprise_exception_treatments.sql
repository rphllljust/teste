-- 0061: enterprise exception treatment ledger, never a replacement for source facts.
CREATE TABLE enterprise_exception_treatments (
 id uuid PRIMARY KEY,
 tenant_id text NOT NULL REFERENCES enterprise_tenants(id),
 owner_id text NOT NULL CHECK (length(owner_id) BETWEEN 8 AND 200),
 category text NOT NULL CHECK (length(category) BETWEEN 2 AND 60),
 rule_code text NOT NULL CHECK (length(rule_code) BETWEEN 3 AND 100),
 entity_id text NOT NULL CHECK (length(entity_id) BETWEEN 1 AND 200),
 status text NOT NULL CHECK (status IN ('assigned','in_progress','submitted','verified','closed')),
 assignee_actor_id text NOT NULL CHECK (length(assignee_actor_id) BETWEEN 8 AND 200),
 assigned_by_actor_id text NOT NULL,
 submitted_by_actor_id text,
 verified_by_actor_id text,
 evidence_reference text,
 due_on date NOT NULL,
 row_version integer NOT NULL DEFAULT 1 CHECK (row_version>0),
 created_at timestamptz NOT NULL DEFAULT now(),
 updated_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(owner_id,category,rule_code,entity_id),
 CHECK(verified_by_actor_id IS NULL OR verified_by_actor_id<>submitted_by_actor_id)
);
--> statement-breakpoint
CREATE INDEX enterprise_exception_treatments_owner_status
 ON enterprise_exception_treatments(owner_id,status,due_on,id);
--> statement-breakpoint
CREATE INDEX enterprise_exception_treatments_tenant
 ON enterprise_exception_treatments(tenant_id,assignee_actor_id,status,due_on,id);
--> statement-breakpoint
CREATE TABLE enterprise_exception_treatment_events (
 id uuid PRIMARY KEY,
 treatment_id uuid NOT NULL REFERENCES enterprise_exception_treatments(id),
 owner_id text NOT NULL,
 actor_id text NOT NULL,
 action text NOT NULL CHECK(action IN ('assign','start','submit','verify','close','reopen')),
 from_status text,
 to_status text NOT NULL,
 evidence_reference text,
 correlation_id text NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE INDEX enterprise_exception_treatment_events_ledger
 ON enterprise_exception_treatment_events(treatment_id,created_at,id);
--> statement-breakpoint
CREATE TRIGGER enterprise_exception_treatment_events_immutable
 BEFORE UPDATE OR DELETE ON enterprise_exception_treatment_events
 FOR EACH ROW EXECUTE FUNCTION svc_forbid_mutation();
