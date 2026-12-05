-- Superlote 18: additive, owner-scoped operational commands and evidence.
-- Existing historical financial/GL facts and current Superlote 17 endpoints remain untouched.
CREATE TABLE crm_activity_plans (
 engagement_id text PRIMARY KEY REFERENCES crm_engagements(id),
 owner_id text NOT NULL, assignee_id text NOT NULL,
 priority text NOT NULL CHECK(priority IN ('low','normal','high','urgent')),
 followup_at timestamptz, note text NOT NULL CHECK(length(trim(note)) BETWEEN 5 AND 1000),
 row_version integer NOT NULL DEFAULT 1 CHECK(row_version>0),
 updated_at timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE INDEX crm_activity_plans_due ON crm_activity_plans(owner_id,followup_at,priority);
--> statement-breakpoint
CREATE TABLE crm_activity_plan_events(
 id text PRIMARY KEY,engagement_id text NOT NULL REFERENCES crm_activity_plans(engagement_id),
 owner_id text NOT NULL,actor_id text NOT NULL,
 action text NOT NULL CHECK(action='schedule'),row_version integer NOT NULL CHECK(row_version>0),
 request_hash text NOT NULL,result jsonb NOT NULL,correlation_id text NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE FUNCTION cisne18_crm_plan_owner() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NOT EXISTS(SELECT 1 FROM crm_engagements a
  WHERE a.id=NEW.engagement_id AND a.owner_id=NEW.owner_id)
  OR NEW.assignee_id<>NEW.owner_id
 THEN RAISE EXCEPTION 'CISNE18_CRM_PLAN_SCOPE'; END IF;
 RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER cisne18_crm_plan_guard BEFORE INSERT OR UPDATE ON crm_activity_plans
 FOR EACH ROW EXECUTE FUNCTION cisne18_crm_plan_owner();
--> statement-breakpoint
CREATE TABLE enterprise_os_execution_gates(
 order_id text PRIMARY KEY REFERENCES service_orders(id),owner_id text NOT NULL,
 state text NOT NULL CHECK(state IN ('draft','released')),
 row_version integer NOT NULL DEFAULT 1 CHECK(row_version>0),
 note text NOT NULL CHECK(length(trim(note)) BETWEEN 8 AND 1200),
 updated_at timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE INDEX cisne18_os_gates_owner ON enterprise_os_execution_gates(owner_id,state,updated_at DESC);
--> statement-breakpoint
CREATE TABLE enterprise_os_execution_gate_events(
 id text PRIMARY KEY,order_id text NOT NULL REFERENCES enterprise_os_execution_gates(order_id),
 owner_id text NOT NULL,actor_id text NOT NULL,
 action text NOT NULL CHECK(action IN ('prepare','release','replan')),
 row_version integer NOT NULL CHECK(row_version>0),
 note text NOT NULL,request_hash text NOT NULL,result jsonb NOT NULL,
 correlation_id text NOT NULL,created_at timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE FUNCTION cisne18_os_gate_scope() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NOT EXISTS(SELECT 1 FROM service_orders o WHERE o.id=NEW.order_id AND o.owner_id=NEW.owner_id)
 THEN RAISE EXCEPTION 'CISNE18_OS_GATE_OWNER'; END IF;
 RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER cisne18_os_gate_owner BEFORE INSERT OR UPDATE ON enterprise_os_execution_gates
 FOR EACH ROW EXECUTE FUNCTION cisne18_os_gate_scope();
--> statement-breakpoint
-- Opt-in transition guard: legacy OS without an execution gate retain their existing lifecycle.
CREATE FUNCTION cisne18_os_release_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NEW.status='executing' AND NEW.status IS DISTINCT FROM OLD.status
 AND EXISTS(SELECT 1 FROM enterprise_os_execution_gates g WHERE g.order_id=NEW.id AND
  g.owner_id=NEW.owner_id AND g.state<>'released')
 THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='CISNE18_OS_NOT_RELEASED'; END IF;
 RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER cisne18_os_release_guard BEFORE UPDATE OF status ON service_orders
 FOR EACH ROW EXECUTE FUNCTION cisne18_os_release_guard();
--> statement-breakpoint
CREATE TABLE rental_inspections(
 id text PRIMARY KEY,owner_id text NOT NULL,
 rental_id text NOT NULL REFERENCES rental_jobs(id),
 stage text NOT NULL CHECK(stage IN ('delivery','return')),
 condition text NOT NULL CHECK(condition IN ('good','worn','damaged')),
 notes text NOT NULL CHECK(length(trim(notes)) BETWEEN 8 AND 2000),
 damage_estimate_scaled integer NOT NULL DEFAULT 0 CHECK(damage_estimate_scaled>=0),
 meter_milli bigint NOT NULL CHECK(meter_milli>=0),
 actor_id text NOT NULL,request_hash text NOT NULL,result jsonb NOT NULL,
 correlation_id text NOT NULL,created_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(rental_id,stage)
);
--> statement-breakpoint
CREATE INDEX cisne18_rental_inspections_owner ON rental_inspections(owner_id,rental_id,created_at);
--> statement-breakpoint
CREATE FUNCTION cisne18_rental_inspection_scope() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NOT EXISTS(SELECT 1 FROM rental_jobs r WHERE r.id=NEW.rental_id AND r.owner_id=NEW.owner_id)
 OR NEW.actor_id<>NEW.owner_id
 THEN RAISE EXCEPTION 'CISNE18_RENTAL_INSPECTION_SCOPE'; END IF;
 RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER cisne18_rental_inspection_guard BEFORE INSERT ON rental_inspections
 FOR EACH ROW EXECUTE FUNCTION cisne18_rental_inspection_scope();
--> statement-breakpoint
CREATE TABLE transport_occurrences(
 id text PRIMARY KEY,owner_id text NOT NULL,
 transport_id text NOT NULL REFERENCES transport_jobs(id),
 kind text NOT NULL CHECK(kind IN ('delay','breakdown','safety','route_change','other')),
 severity text NOT NULL CHECK(severity IN ('low','medium','high','critical')),
 description text NOT NULL CHECK(length(trim(description)) BETWEEN 10 AND 2000),
 estimated_cost_scaled integer NOT NULL DEFAULT 0 CHECK(estimated_cost_scaled>=0),
 job_version integer NOT NULL CHECK(job_version>0),
 actor_id text NOT NULL,request_hash text NOT NULL,result jsonb NOT NULL,
 correlation_id text NOT NULL,created_at timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE INDEX cisne18_transport_occurrences_owner ON transport_occurrences(owner_id,transport_id,created_at DESC);
--> statement-breakpoint
CREATE FUNCTION cisne18_transport_occurrence_scope() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NOT EXISTS(SELECT 1 FROM transport_jobs t WHERE t.id=NEW.transport_id AND t.owner_id=NEW.owner_id)
 OR NEW.actor_id<>NEW.owner_id
 THEN RAISE EXCEPTION 'CISNE18_TRANSPORT_OCCURRENCE_SCOPE'; END IF;
 RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER cisne18_transport_occurrence_guard BEFORE INSERT ON transport_occurrences
 FOR EACH ROW EXECUTE FUNCTION cisne18_transport_occurrence_scope();
--> statement-breakpoint
CREATE TABLE purchase_requisition_decisions(
 id text PRIMARY KEY,owner_id text NOT NULL,
 requisition_id text NOT NULL REFERENCES purchase_requisitions(id),
 actor_id text NOT NULL,decision text NOT NULL CHECK(decision IN ('approve','reject')),
 reason text NOT NULL CHECK(length(trim(reason)) BETWEEN 10 AND 1200),
 row_version integer NOT NULL CHECK(row_version>0),
 request_hash text NOT NULL,result jsonb NOT NULL,correlation_id text NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(requisition_id)
);
--> statement-breakpoint
CREATE INDEX cisne18_requisition_decisions_owner ON purchase_requisition_decisions(owner_id,requisition_id);
--> statement-breakpoint
CREATE FUNCTION cisne18_requisition_decision_scope() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NOT EXISTS(SELECT 1 FROM purchase_requisitions r WHERE r.id=NEW.requisition_id AND r.owner_id=NEW.owner_id)
 OR NEW.actor_id<>NEW.owner_id
 THEN RAISE EXCEPTION 'CISNE18_REQUISITION_DECISION_SCOPE'; END IF;
 RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER cisne18_requisition_decision_guard BEFORE INSERT ON purchase_requisition_decisions
 FOR EACH ROW EXECUTE FUNCTION cisne18_requisition_decision_scope();
--> statement-breakpoint
CREATE TABLE finance_collection_escalations(
 id text PRIMARY KEY,owner_id text NOT NULL,
 case_id text NOT NULL REFERENCES finance_collection_cases(id),
 status text NOT NULL CHECK(status IN ('open','resolved')),
 severity text NOT NULL CHECK(severity IN ('normal','high','critical')),
 due_on date NOT NULL,reason text NOT NULL CHECK(length(trim(reason)) BETWEEN 8 AND 1200),
 resolution text,
 row_version integer NOT NULL DEFAULT 1 CHECK(row_version>0),
 created_at timestamptz NOT NULL DEFAULT now(),updated_at timestamptz NOT NULL DEFAULT now(),
 CHECK((status='open' AND resolution IS NULL) OR
       (status='resolved' AND length(trim(resolution)) BETWEEN 8 AND 1200))
);
--> statement-breakpoint
CREATE UNIQUE INDEX cisne18_collection_one_open_escalation ON finance_collection_escalations(case_id)
 WHERE status='open';
--> statement-breakpoint
CREATE INDEX cisne18_collection_escalations_owner ON finance_collection_escalations(owner_id,status,due_on,id);
--> statement-breakpoint
CREATE TABLE finance_collection_escalation_events(
 id text PRIMARY KEY,escalation_id text NOT NULL REFERENCES finance_collection_escalations(id),
 owner_id text NOT NULL,actor_id text NOT NULL,
 action text NOT NULL CHECK(action IN ('open','resolve')),
 row_version integer NOT NULL CHECK(row_version>0),
 request_hash text NOT NULL,result jsonb NOT NULL,correlation_id text NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE FUNCTION cisne18_collection_escalation_scope() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NOT EXISTS(SELECT 1 FROM finance_collection_cases c WHERE c.id=NEW.case_id AND c.actor_id=NEW.owner_id)
 THEN RAISE EXCEPTION 'CISNE18_COLLECTION_ESCALATION_SCOPE'; END IF;
 RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER cisne18_collection_escalation_owner BEFORE INSERT OR UPDATE ON finance_collection_escalations
 FOR EACH ROW EXECUTE FUNCTION cisne18_collection_escalation_scope();
--> statement-breakpoint
CREATE TABLE accounting_operational_costs(
 id text PRIMARY KEY,owner_id text NOT NULL,
 order_id text NOT NULL REFERENCES service_orders(id),
 cost_center_id text NOT NULL REFERENCES accounting_cost_centers(id),
 source_kind text NOT NULL CHECK(source_kind IN ('rental','transport')),
 source_id text NOT NULL,
 kind text NOT NULL CHECK(kind IN ('allocate','reverse')),
 amount_scaled bigint NOT NULL CHECK(amount_scaled>0),
 effective_on date NOT NULL,
 reverses_id text UNIQUE REFERENCES accounting_operational_costs(id),
 actor_id text NOT NULL,request_hash text NOT NULL,result jsonb NOT NULL,
 correlation_id text NOT NULL,created_at timestamptz NOT NULL DEFAULT now(),
 CHECK((kind='allocate' AND reverses_id IS NULL) OR(kind='reverse' AND reverses_id IS NOT NULL))
);
--> statement-breakpoint
CREATE UNIQUE INDEX cisne18_cost_source_unique ON accounting_operational_costs(owner_id,source_kind,source_id)
 WHERE kind='allocate';
--> statement-breakpoint
CREATE INDEX cisne18_costs_owner_center_date ON accounting_operational_costs(owner_id,cost_center_id,effective_on,id);
--> statement-breakpoint
CREATE TABLE accounting_operational_cost_journal_links(
 id text PRIMARY KEY,owner_id text NOT NULL,
 cost_id text NOT NULL UNIQUE REFERENCES accounting_operational_costs(id),
 journal_id text NOT NULL UNIQUE REFERENCES journal_entries(id),
 actor_id text NOT NULL,request_hash text NOT NULL,result jsonb NOT NULL,
 correlation_id text NOT NULL,created_at timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE TABLE accounting_operational_cost_events(
 id text PRIMARY KEY,owner_id text NOT NULL,actor_id text NOT NULL,
 order_id text NOT NULL REFERENCES service_orders(id),
 allocation_id text NOT NULL REFERENCES accounting_operational_costs(id),
 action text NOT NULL CHECK(action IN ('allocate','reverse','linkJournal')),
 request_hash text NOT NULL,result jsonb NOT NULL,correlation_id text NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE FUNCTION cisne18_cost_source_scope() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE origin_order text;original accounting_operational_costs%ROWTYPE;
BEGIN
 IF NOT EXISTS(SELECT 1 FROM service_orders o WHERE o.id=NEW.order_id AND o.owner_id=NEW.owner_id)
 OR NOT EXISTS(SELECT 1 FROM accounting_cost_centers c WHERE c.id=NEW.cost_center_id AND c.owner_id=NEW.owner_id)
 OR NEW.actor_id<>NEW.owner_id
 THEN RAISE EXCEPTION 'CISNE18_COST_TENANT_INVARIANT'; END IF;
 IF NEW.source_kind='rental' THEN
  SELECT r.order_id INTO origin_order FROM rental_jobs r
   WHERE r.id=NEW.source_id AND r.owner_id=NEW.owner_id AND r.status='returned';
 ELSE
  SELECT t.order_id INTO origin_order FROM transport_jobs t
   WHERE t.id=NEW.source_id AND t.owner_id=NEW.owner_id AND t.status='completed';
 END IF;
 IF origin_order IS NULL OR origin_order<>NEW.order_id
 THEN RAISE EXCEPTION 'CISNE18_COST_SOURCE_INVARIANT'; END IF;
 IF NEW.kind='reverse' THEN
  SELECT * INTO original FROM accounting_operational_costs WHERE id=NEW.reverses_id;
  IF NOT FOUND OR original.owner_id<>NEW.owner_id OR original.kind<>'allocate'
     OR original.source_id<>NEW.source_id OR original.source_kind<>NEW.source_kind
     OR original.cost_center_id<>NEW.cost_center_id OR original.amount_scaled<>NEW.amount_scaled
  THEN RAISE EXCEPTION 'CISNE18_COST_REVERSAL_INVARIANT'; END IF;
 END IF;
 RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER cisne18_cost_source_guard BEFORE INSERT ON accounting_operational_costs
 FOR EACH ROW EXECUTE FUNCTION cisne18_cost_source_scope();
--> statement-breakpoint
CREATE FUNCTION cisne18_cost_journal_scope() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NOT EXISTS(
  SELECT 1 FROM accounting_operational_costs c
  JOIN journal_entries j ON j.id=NEW.journal_id AND j.actor_id=c.owner_id AND j.status='posted'
  WHERE c.id=NEW.cost_id AND c.owner_id=NEW.owner_id AND c.kind='allocate'
   AND NEW.actor_id=NEW.owner_id
 ) THEN RAISE EXCEPTION 'CISNE18_COST_JOURNAL_OWNER'; END IF;
 RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER cisne18_cost_journal_guard BEFORE INSERT ON accounting_operational_cost_journal_links
 FOR EACH ROW EXECUTE FUNCTION cisne18_cost_journal_scope();
--> statement-breakpoint
-- All command receipts and physical evidence are append-only at the database boundary.
CREATE TRIGGER cisne18_crm_plan_events_immutable BEFORE UPDATE OR DELETE ON crm_activity_plan_events
 FOR EACH ROW EXECUTE FUNCTION svc_forbid_mutation();
--> statement-breakpoint
CREATE TRIGGER cisne18_os_gate_events_immutable BEFORE UPDATE OR DELETE ON enterprise_os_execution_gate_events
 FOR EACH ROW EXECUTE FUNCTION svc_forbid_mutation();
--> statement-breakpoint
CREATE TRIGGER cisne18_rental_inspections_immutable BEFORE UPDATE OR DELETE ON rental_inspections
 FOR EACH ROW EXECUTE FUNCTION svc_forbid_mutation();
--> statement-breakpoint
CREATE TRIGGER cisne18_transport_occurrences_immutable BEFORE UPDATE OR DELETE ON transport_occurrences
 FOR EACH ROW EXECUTE FUNCTION svc_forbid_mutation();
--> statement-breakpoint
CREATE TRIGGER cisne18_requisition_decisions_immutable BEFORE UPDATE OR DELETE ON purchase_requisition_decisions
 FOR EACH ROW EXECUTE FUNCTION svc_forbid_mutation();
--> statement-breakpoint
CREATE TRIGGER cisne18_escalation_events_immutable BEFORE UPDATE OR DELETE ON finance_collection_escalation_events
 FOR EACH ROW EXECUTE FUNCTION svc_forbid_mutation();
--> statement-breakpoint
CREATE TRIGGER cisne18_costs_immutable BEFORE UPDATE OR DELETE ON accounting_operational_costs
 FOR EACH ROW EXECUTE FUNCTION svc_forbid_mutation();
--> statement-breakpoint
CREATE TRIGGER cisne18_cost_links_immutable BEFORE UPDATE OR DELETE ON accounting_operational_cost_journal_links
 FOR EACH ROW EXECUTE FUNCTION svc_forbid_mutation();
--> statement-breakpoint
CREATE TRIGGER cisne18_cost_events_immutable BEFORE UPDATE OR DELETE ON accounting_operational_cost_events
 FOR EACH ROW EXECUTE FUNCTION svc_forbid_mutation();
