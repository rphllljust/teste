-- 0060: A two-owner, staging-only bridge for pre-individual CISNE ledgers.
-- Approval grants read-only historical portfolio visibility, NOT the right to mutate
-- facts or impersonate the legacy author. Nothing here rewrites owner_id/actor_id.
CREATE TABLE enterprise_legacy_owner_links (
 tenant_id text NOT NULL REFERENCES enterprise_tenants(id),
 legacy_owner_id text NOT NULL UNIQUE CHECK (length(legacy_owner_id) BETWEEN 8 AND 200),
 requested_by_actor_id text NOT NULL,
 approved_by_actor_id text,
 state text NOT NULL DEFAULT 'pending' CHECK (state IN ('pending','approved')),
 reason text NOT NULL CHECK (length(reason) BETWEEN 15 AND 500),
 created_at timestamptz NOT NULL DEFAULT now(),
 approved_at timestamptz,
 PRIMARY KEY(tenant_id,legacy_owner_id),
 CHECK ((state='pending' AND approved_by_actor_id IS NULL AND approved_at IS NULL) OR
        (state='approved' AND approved_by_actor_id IS NOT NULL AND approved_at IS NOT NULL
          AND approved_by_actor_id<>requested_by_actor_id))
);
--> statement-breakpoint
CREATE TABLE enterprise_legacy_owner_events (
 id uuid PRIMARY KEY,
 tenant_id text NOT NULL REFERENCES enterprise_tenants(id),
 legacy_owner_id text NOT NULL,
 actor_id text NOT NULL,
 action text NOT NULL CHECK (action IN ('link.proposed','link.approved')),
 correlation_id text NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE INDEX enterprise_legacy_owner_events_tenant_created
 ON enterprise_legacy_owner_events(tenant_id,created_at,id);
--> statement-breakpoint
CREATE TRIGGER enterprise_legacy_owner_events_immutable
 BEFORE UPDATE OR DELETE ON enterprise_legacy_owner_events
 FOR EACH ROW EXECUTE FUNCTION svc_forbid_mutation();
