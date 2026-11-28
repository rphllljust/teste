-- CISNE ERP Tier 1: versioned demand-to-stock master-data mapping.
-- Binding is a new immutable event, not an edit to historical planning.
-- No backfill / invented SKU; existing unbound legacy plans remain unverified.
CREATE TABLE svc_material_plan_bindings (
 id uuid PRIMARY KEY,
 tenant_id text NOT NULL,
 need_id uuid NOT NULL,
 plan_revision integer NOT NULL CHECK(plan_revision>0),
 resource_ref text NOT NULL CHECK(length(trim(resource_ref)) BETWEEN 1 AND 200),
 unit text NOT NULL CHECK(length(trim(unit)) BETWEEN 1 AND 20),
 item_id text NOT NULL REFERENCES inventory_items(id),
 owner_id text NOT NULL CHECK(length(owner_id)>0),
 planned_quantity_milli bigint NOT NULL CHECK(planned_quantity_milli>0 AND planned_quantity_milli<=999999999999),
 actor_id text NOT NULL,
 command_key uuid NOT NULL,
 request_hash text NOT NULL,
 correlation_id text NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now(),
 FOREIGN KEY(tenant_id,need_id,plan_revision) REFERENCES svc_plan_revisions(tenant_id,need_id,revision),
 UNIQUE(tenant_id,need_id,plan_revision,resource_ref,unit),
 UNIQUE(tenant_id,command_key)
);
--> statement-breakpoint
CREATE INDEX svc_material_plan_bindings_item_order ON svc_material_plan_bindings(owner_id,item_id,need_id);
--> statement-breakpoint
CREATE INDEX svc_material_plan_bindings_need_revision ON svc_material_plan_bindings(tenant_id,need_id,plan_revision);
--> statement-breakpoint
CREATE TRIGGER svc_material_plan_bindings_immutable BEFORE UPDATE OR DELETE ON svc_material_plan_bindings
 FOR EACH ROW EXECUTE FUNCTION svc_forbid_mutation();
