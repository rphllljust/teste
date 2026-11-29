-- ERP Tier1 operations wave 3: owner-signed SLA policies and immutable exception/triage decisions.
-- All previous service needs and orders are preserved. No synthetic SLA backfill.
CREATE TABLE svc_dispatch_sla_policies (
 id uuid PRIMARY KEY,
 tenant_id text NOT NULL REFERENCES enterprise_tenants(id),
 priority text NOT NULL CHECK(priority IN ('low','normal','high','urgent')),
 revision integer NOT NULL CHECK(revision>0),
 response_hours integer NOT NULL CHECK(response_hours BETWEEN 1 AND 720),
 resolution_hours integer NOT NULL CHECK(resolution_hours BETWEEN 1 AND 2160),
 reason text NOT NULL CHECK(length(trim(reason)) BETWEEN 8 AND 1000),
 command_key uuid NOT NULL,
 request_hash text NOT NULL CHECK(request_hash ~ '^[a-f0-9]{64}$'),
 recorded_by_actor_id text NOT NULL CHECK(length(recorded_by_actor_id)>0),
 created_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(tenant_id,priority,revision),
 UNIQUE(tenant_id,command_key),
 CHECK(response_hours<=resolution_hours)
);
--> statement-breakpoint
CREATE INDEX svc_dispatch_sla_latest ON svc_dispatch_sla_policies(tenant_id,priority,revision DESC);
--> statement-breakpoint
CREATE TRIGGER svc_dispatch_sla_immutable BEFORE UPDATE OR DELETE ON svc_dispatch_sla_policies
 FOR EACH ROW EXECUTE FUNCTION svc_forbid_mutation();
--> statement-breakpoint
CREATE TABLE svc_dispatch_attention_events (
 id uuid PRIMARY KEY,
 tenant_id text NOT NULL,
 need_id uuid NOT NULL,
 command_key uuid NOT NULL,
 event_type text NOT NULL CHECK(event_type IN ('acknowledged','escalated')),
 reason text NOT NULL CHECK(length(trim(reason)) BETWEEN 10 AND 1000),
 actor_id text NOT NULL,
 request_hash text NOT NULL CHECK(request_hash ~ '^[a-f0-9]{64}$'),
 correlation_id text NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now(),
 FOREIGN KEY(tenant_id,need_id) REFERENCES svc_needs(tenant_id,id),
 UNIQUE(tenant_id,command_key)
);
--> statement-breakpoint
CREATE INDEX svc_dispatch_attention_by_need ON svc_dispatch_attention_events(tenant_id,need_id,created_at DESC,id);
--> statement-breakpoint
CREATE TRIGGER svc_dispatch_attention_immutable BEFORE UPDATE OR DELETE ON svc_dispatch_attention_events
 FOR EACH ROW EXECUTE FUNCTION svc_forbid_mutation();
