-- CISNE ERP Tier 1 wave 4: immutable remediation record, not a certificate of completion.
-- No historical records changed, no financial source tables altered, no default approvals.
CREATE TABLE erp_readiness_actions (
 id uuid PRIMARY KEY,
 owner_id text NOT NULL CHECK(length(owner_id) BETWEEN 1 AND 200),
 command_key uuid NOT NULL,
 request_hash text NOT NULL CHECK(request_hash ~ '^[0-9a-f]{64}$'),
 rule_code text NOT NULL CHECK(length(rule_code) BETWEEN 4 AND 90),
 action text NOT NULL CHECK(action IN ('acknowledge','assign','mitigation_started','evidence_submitted','reopened')),
 assigned_actor_id text CHECK(assigned_actor_id IS NULL OR length(assigned_actor_id) BETWEEN 1 AND 200),
 due_date date,
 reason text NOT NULL CHECK(length(trim(reason)) BETWEEN 12 AND 1500),
 evidence_reference text CHECK(evidence_reference IS NULL OR length(evidence_reference) BETWEEN 8 AND 300),
 actor_id text NOT NULL CHECK(length(actor_id) BETWEEN 1 AND 200),
 correlation_id text NOT NULL CHECK(length(correlation_id) BETWEEN 8 AND 200),
 created_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(owner_id,command_key),
 CHECK(action<>'evidence_submitted' OR evidence_reference IS NOT NULL),
 CHECK(action<>'assign' OR assigned_actor_id IS NOT NULL)
);
--> statement-breakpoint
CREATE INDEX erp_readiness_owner_rule_events ON erp_readiness_actions(owner_id,rule_code,created_at DESC,id DESC);
--> statement-breakpoint
CREATE INDEX erp_readiness_owner_due ON erp_readiness_actions(owner_id,due_date)
 WHERE due_date IS NOT NULL;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION erp_readiness_forbid_mutation() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 RAISE EXCEPTION 'CISNE_ERP_READINESS_APPEND_ONLY';
END $$;
--> statement-breakpoint
CREATE TRIGGER erp_readiness_events_immutable BEFORE UPDATE OR DELETE ON erp_readiness_actions
 FOR EACH ROW EXECUTE FUNCTION erp_readiness_forbid_mutation();
