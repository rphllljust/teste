-- CRM Tier 1 commercial governance with canonical catalogue binding and immutable quote revisions.
CREATE TABLE IF NOT EXISTS crm_catalog_offers (
 id text PRIMARY KEY, owner_id text NOT NULL,
 kind text NOT NULL CHECK(kind IN ('service','inventory')),
 inventory_item_id text REFERENCES inventory_items(id),
 sku text NOT NULL CHECK(length(sku) BETWEEN 2 AND 80),
 label text NOT NULL CHECK(length(label) BETWEEN 3 AND 180),
 unit text NOT NULL CHECK(length(unit) BETWEEN 1 AND 24),
 price_cents bigint NOT NULL CHECK(price_cents>0 AND price_cents<=100000000000000),
 cost_cents bigint NOT NULL CHECK(cost_cents>=0 AND cost_cents<=price_cents),
 valid_from date NOT NULL, valid_until date,
 active boolean NOT NULL DEFAULT true, version integer NOT NULL DEFAULT 1 CHECK(version>0),
 created_at timestamptz NOT NULL DEFAULT now(),updated_at timestamptz NOT NULL DEFAULT now(),
 CHECK(valid_until IS NULL OR valid_until>=valid_from),
 CHECK((kind='inventory' AND inventory_item_id IS NOT NULL) OR (kind='service' AND inventory_item_id IS NULL)),
 UNIQUE(owner_id,sku),UNIQUE(owner_id,id)
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS crm_catalog_offers_owner ON crm_catalog_offers(owner_id,active,valid_from,id);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS crm_quote_line_drafts (
 id text PRIMARY KEY,owner_id text NOT NULL,
 opportunity_id text NOT NULL,
 offer_id text NOT NULL,
 offer_version integer NOT NULL CHECK(offer_version>0),
 quantity_milli bigint NOT NULL CHECK(quantity_milli BETWEEN 1 AND 1000000000),
 price_cents bigint NOT NULL CHECK(price_cents>0),
 cost_cents bigint NOT NULL CHECK(cost_cents>=0),
 created_at timestamptz NOT NULL DEFAULT now(),
 FOREIGN KEY(owner_id,opportunity_id) REFERENCES crm_opportunities(owner_id,id),
 FOREIGN KEY(owner_id,offer_id) REFERENCES crm_catalog_offers(owner_id,id)
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS crm_quote_lines_opp ON crm_quote_line_drafts(owner_id,opportunity_id,created_at,id);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS crm_proposal_revisions (
 id text PRIMARY KEY,owner_id text NOT NULL,
 opportunity_id text NOT NULL,
 proposal_id text NOT NULL REFERENCES proposals(id),
 revision_number integer NOT NULL CHECK(revision_number>0),
 snapshot jsonb NOT NULL CHECK(jsonb_typeof(snapshot)='object'),
 gross_cents bigint NOT NULL CHECK(gross_cents>0),
 estimated_cost_cents bigint NOT NULL CHECK(estimated_cost_cents>=0),
 margin_basis_points integer NOT NULL CHECK(margin_basis_points BETWEEN -100000 AND 10000),
 created_by text NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now(),
 FOREIGN KEY(owner_id,opportunity_id) REFERENCES crm_opportunities(owner_id,id),
 UNIQUE(owner_id,proposal_id,revision_number),
 UNIQUE(owner_id,id)
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS crm_revision_opportunity ON crm_proposal_revisions(owner_id,opportunity_id,revision_number DESC);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS crm_approval_delegations (
 id text PRIMARY KEY, owner_id text NOT NULL,
 reviewer_actor_id text NOT NULL REFERENCES cisne_login_accounts(actor_id),
 active boolean NOT NULL DEFAULT true,
 created_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(owner_id,reviewer_actor_id),
 CHECK(owner_id<>reviewer_actor_id)
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS crm_quote_approval_policies (
 owner_id text PRIMARY KEY,
 threshold_cents bigint NOT NULL CHECK(threshold_cents>=0),
 minimum_margin_bp integer NOT NULL CHECK(minimum_margin_bp BETWEEN 0 AND 10000),
 reviewer_actor_id text NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now(),
 updated_at timestamptz NOT NULL DEFAULT now(),
 FOREIGN KEY(owner_id,reviewer_actor_id) REFERENCES crm_approval_delegations(owner_id,reviewer_actor_id)
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS crm_quote_approvals (
 id text PRIMARY KEY,
 owner_id text NOT NULL,
 revision_id text NOT NULL,
 state text NOT NULL DEFAULT 'pending' CHECK(state IN ('pending','approved','rejected')),
 requested_by text NOT NULL,
 reviewer_actor_id text NOT NULL,
 decided_by text,
 decision_note text,
 requested_at timestamptz NOT NULL DEFAULT now(),
 decided_at timestamptz,
 row_version integer NOT NULL DEFAULT 1 CHECK(row_version>0),
 UNIQUE(owner_id,revision_id),
 FOREIGN KEY(owner_id,revision_id) REFERENCES crm_proposal_revisions(owner_id,id),
 FOREIGN KEY(owner_id,reviewer_actor_id) REFERENCES crm_approval_delegations(owner_id,reviewer_actor_id),
 CHECK(requested_by<>reviewer_actor_id),
 CHECK(state='pending' OR (decided_by=reviewer_actor_id AND decided_at IS NOT NULL))
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS crm_quote_approval_inbox ON crm_quote_approvals(reviewer_actor_id,state,requested_at,id);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS crm_commercial_governance_events (
 id text PRIMARY KEY, owner_id text NOT NULL, resource_type text NOT NULL,
 resource_id text NOT NULL, action text NOT NULL,
 actor_id text NOT NULL, detail jsonb NOT NULL,
 recorded_at timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE OR REPLACE FUNCTION crm_commercial_events_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'CISNE_CRM_GOVERNANCE_IMMUTABLE'; END;
$$;
--> statement-breakpoint
CREATE TRIGGER crm_revision_immutable BEFORE UPDATE OR DELETE ON crm_proposal_revisions FOR EACH ROW EXECUTE FUNCTION crm_commercial_events_immutable();
--> statement-breakpoint
CREATE TRIGGER crm_governance_event_immutable BEFORE UPDATE OR DELETE ON crm_commercial_governance_events FOR EACH ROW EXECUTE FUNCTION crm_commercial_events_immutable();
