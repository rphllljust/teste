-- CISNE Tier 1 wave 12: commercial lineage, procurement demand, time and quality.
-- Additive, tenant-scoped, no external transmissions, no inference/backfill.
CREATE TABLE svc_commercial_source_links (
 id uuid PRIMARY KEY,
 tenant_id text NOT NULL,
 need_id uuid NOT NULL,
 order_owner_id text NOT NULL,
 client_id text NOT NULL REFERENCES clients(id),
 source_type text NOT NULL CHECK(source_type IN ('proposal','contract','customer_po')),
 source_id text NOT NULL,
 linked_by_actor_id text NOT NULL,
 command_key uuid NOT NULL,
 request_hash text NOT NULL,
 correlation_id text NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now(),
 FOREIGN KEY(tenant_id,need_id) REFERENCES svc_needs(tenant_id,id),
 UNIQUE(tenant_id,need_id,source_type),
 UNIQUE(tenant_id,command_key)
);
--> statement-breakpoint
CREATE INDEX svc_commercial_source_links_origin ON svc_commercial_source_links(order_owner_id,source_type,source_id);
--> statement-breakpoint
CREATE TRIGGER svc_commercial_source_links_immutable BEFORE UPDATE OR DELETE ON svc_commercial_source_links
 FOR EACH ROW EXECUTE FUNCTION svc_forbid_mutation();
--> statement-breakpoint
CREATE TABLE svc_supply_plan_allocations (
 id uuid PRIMARY KEY,
 tenant_id text NOT NULL,
 need_id uuid NOT NULL,
 plan_revision integer NOT NULL CHECK(plan_revision>0),
 material_binding_id uuid NOT NULL REFERENCES svc_material_plan_bindings(id),
 owner_id text NOT NULL,
 purchase_order_line_id text NOT NULL REFERENCES supplier_purchase_order_lines(id),
 quantity_milli bigint NOT NULL CHECK(quantity_milli BETWEEN 1 AND 999999999999),
 actor_id text NOT NULL,
 command_key uuid NOT NULL,
 request_hash text NOT NULL,
 correlation_id text NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now(),
 FOREIGN KEY(tenant_id,need_id,plan_revision) REFERENCES svc_plan_revisions(tenant_id,need_id,revision),
 UNIQUE(tenant_id,command_key),
 UNIQUE(tenant_id,need_id,plan_revision,purchase_order_line_id)
);
--> statement-breakpoint
CREATE INDEX svc_supply_plan_allocations_need ON svc_supply_plan_allocations(tenant_id,need_id,plan_revision);
--> statement-breakpoint
CREATE INDEX svc_supply_plan_allocations_po ON svc_supply_plan_allocations(owner_id,purchase_order_line_id);
--> statement-breakpoint
CREATE TRIGGER svc_supply_plan_allocations_immutable BEFORE UPDATE OR DELETE ON svc_supply_plan_allocations
 FOR EACH ROW EXECUTE FUNCTION svc_forbid_mutation();
--> statement-breakpoint
CREATE TABLE svc_field_time_events (
 id uuid PRIMARY KEY,
 tenant_id text NOT NULL,
 need_id uuid NOT NULL,
 assignment_id uuid NOT NULL REFERENCES svc_assignments(id),
 kind text NOT NULL CHECK(kind IN ('start','stop')),
 start_event_id uuid UNIQUE REFERENCES svc_field_time_events(id),
 occurred_at timestamptz NOT NULL DEFAULT now(),
 actor_id text NOT NULL,
 command_key uuid NOT NULL,
 request_hash text NOT NULL,
 correlation_id text NOT NULL,
 FOREIGN KEY(tenant_id,need_id) REFERENCES svc_needs(tenant_id,id),
 CONSTRAINT svc_field_time_event_shape CHECK(
   (kind='start' AND start_event_id IS NULL) OR
   (kind='stop' AND start_event_id IS NOT NULL)),
 UNIQUE(tenant_id,command_key)
);
--> statement-breakpoint
CREATE INDEX svc_field_time_events_assignment ON svc_field_time_events(tenant_id,assignment_id,occurred_at,id);
--> statement-breakpoint
CREATE TRIGGER svc_field_time_events_immutable BEFORE UPDATE OR DELETE ON svc_field_time_events
 FOR EACH ROW EXECUTE FUNCTION svc_forbid_mutation();
--> statement-breakpoint
CREATE TABLE svc_field_time_reviews (
 stop_event_id uuid PRIMARY KEY REFERENCES svc_field_time_events(id),
 tenant_id text NOT NULL,
 need_id uuid NOT NULL,
 decision text NOT NULL CHECK(decision IN ('accepted','returned')),
 reason text NOT NULL CHECK(length(trim(reason)) BETWEEN 3 AND 1000),
 reviewed_by_actor_id text NOT NULL,
 reviewed_at timestamptz NOT NULL DEFAULT now(),
 FOREIGN KEY(tenant_id,need_id) REFERENCES svc_needs(tenant_id,id)
);
--> statement-breakpoint
CREATE INDEX svc_field_time_reviews_need ON svc_field_time_reviews(tenant_id,need_id,decision);
--> statement-breakpoint
CREATE TRIGGER svc_field_time_reviews_immutable BEFORE UPDATE OR DELETE ON svc_field_time_reviews
 FOR EACH ROW EXECUTE FUNCTION svc_forbid_mutation();
--> statement-breakpoint
CREATE TABLE svc_quality_holds (
 id uuid PRIMARY KEY,
 tenant_id text NOT NULL,
 need_id uuid NOT NULL,
 assignment_id uuid REFERENCES svc_assignments(id),
 kind text NOT NULL CHECK(kind IN ('safety','quality','client','material','equipment')),
 severity text NOT NULL CHECK(severity IN ('minor','major','critical')),
 description text NOT NULL CHECK(length(trim(description)) BETWEEN 10 AND 2000),
 evidence_ref text CHECK(evidence_ref IS NULL OR length(trim(evidence_ref)) BETWEEN 3 AND 500),
 opened_by_actor_id text NOT NULL,
 command_key uuid NOT NULL,
 request_hash text NOT NULL,
 correlation_id text NOT NULL,
 opened_at timestamptz NOT NULL DEFAULT now(),
 FOREIGN KEY(tenant_id,need_id) REFERENCES svc_needs(tenant_id,id),
 UNIQUE(tenant_id,command_key)
);
--> statement-breakpoint
CREATE INDEX svc_quality_holds_need ON svc_quality_holds(tenant_id,need_id,opened_at,id);
--> statement-breakpoint
CREATE TRIGGER svc_quality_holds_immutable BEFORE UPDATE OR DELETE ON svc_quality_holds
 FOR EACH ROW EXECUTE FUNCTION svc_forbid_mutation();
--> statement-breakpoint
CREATE TABLE svc_quality_hold_decisions (
 hold_id uuid PRIMARY KEY REFERENCES svc_quality_holds(id),
 tenant_id text NOT NULL,
 need_id uuid NOT NULL,
 decision text NOT NULL CHECK(decision IN ('resolved','rejected')),
 reason text NOT NULL CHECK(length(trim(reason)) BETWEEN 10 AND 2000),
 decision_actor_id text NOT NULL,
 decided_at timestamptz NOT NULL DEFAULT now(),
 FOREIGN KEY(tenant_id,need_id) REFERENCES svc_needs(tenant_id,id)
);
--> statement-breakpoint
CREATE INDEX svc_quality_hold_decisions_need ON svc_quality_hold_decisions(tenant_id,need_id,decision);
--> statement-breakpoint
CREATE TRIGGER svc_quality_hold_decisions_immutable BEFORE UPDATE OR DELETE ON svc_quality_hold_decisions
 FOR EACH ROW EXECUTE FUNCTION svc_forbid_mutation();
