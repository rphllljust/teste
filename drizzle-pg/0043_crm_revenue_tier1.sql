-- CRM Tier 1 revenue operations: probabilities, dates, dimensions, targets, commission rules, loss taxonomy.
ALTER TABLE crm_opportunities ADD COLUMN IF NOT EXISTS probability_bp integer CHECK(probability_bp BETWEEN 0 AND 10000);
--> statement-breakpoint
ALTER TABLE crm_opportunities ADD COLUMN IF NOT EXISTS expected_close_on date;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS crm_lost_reason_codes (
  code text PRIMARY KEY,
  label text NOT NULL,
  active boolean NOT NULL DEFAULT true
);
--> statement-breakpoint
INSERT INTO crm_lost_reason_codes(code,label) VALUES
 ('PRICE','Preço fora do orçamento'),('COMPETITOR','Concorrência'),('TIMING','Prazo incompatível'),
 ('SCOPE','Escopo não atendido'),('BUDGET','Orçamento indisponível'),
 ('NO_DECISION','Sem decisão do cliente'),('OTHER','Outro motivo justificado')
 ON CONFLICT(code) DO NOTHING;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS crm_opportunity_losses (
  opportunity_id text PRIMARY KEY,
  owner_id text NOT NULL,
  reason_code text NOT NULL REFERENCES crm_lost_reason_codes(code),
  explanation text NOT NULL DEFAULT '',
  actor_id text NOT NULL,
  recorded_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY(owner_id,opportunity_id) REFERENCES crm_opportunities(owner_id,id)
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS crm_losses_owner ON crm_opportunity_losses(owner_id,reason_code,recorded_at DESC);
--> statement-breakpoint
CREATE OR REPLACE FUNCTION crm_require_lost_reason() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NEW.stage='lost' AND OLD.stage IS DISTINCT FROM 'lost' AND NOT EXISTS(
   SELECT 1 FROM crm_opportunity_losses l WHERE l.opportunity_id=NEW.id AND l.owner_id=NEW.owner_id
 ) THEN
  RAISE EXCEPTION 'CISNE_CRM_LOSS_REASON_REQUIRED';
 END IF;
 RETURN NEW;
END;
$$;
--> statement-breakpoint
DROP TRIGGER IF EXISTS crm_loss_reason_gate ON crm_opportunities;
--> statement-breakpoint
CREATE TRIGGER crm_loss_reason_gate BEFORE UPDATE OF stage ON crm_opportunities
 FOR EACH ROW EXECUTE FUNCTION crm_require_lost_reason();
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS crm_sales_dimensions (
 id text PRIMARY KEY,
 owner_id text NOT NULL,
 kind text NOT NULL CHECK(kind IN ('team','territory')),
 label text NOT NULL CHECK(length(label) BETWEEN 2 AND 120),
 active boolean NOT NULL DEFAULT true,
 created_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(owner_id,id), UNIQUE(owner_id,kind,label)
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS crm_opportunity_sales_assignment (
 opportunity_id text PRIMARY KEY,
 owner_id text NOT NULL,
 seller_actor_id text NOT NULL,
 team_id text,
 territory_id text,
 updated_at timestamptz NOT NULL DEFAULT now(),
 FOREIGN KEY(owner_id,opportunity_id) REFERENCES crm_opportunities(owner_id,id),
 FOREIGN KEY(owner_id,team_id) REFERENCES crm_sales_dimensions(owner_id,id),
 FOREIGN KEY(owner_id,territory_id) REFERENCES crm_sales_dimensions(owner_id,id)
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS crm_sales_targets (
 id text PRIMARY KEY,
 owner_id text NOT NULL,
 scope text NOT NULL CHECK(scope IN ('seller','team','territory')),
 seller_actor_id text,
 dimension_id text,
 period_start date NOT NULL CHECK(EXTRACT(day FROM period_start)=1),
 target_cents bigint NOT NULL CHECK(target_cents>=0),
 created_at timestamptz NOT NULL DEFAULT now(),
 updated_at timestamptz NOT NULL DEFAULT now(),
 FOREIGN KEY(owner_id,dimension_id) REFERENCES crm_sales_dimensions(owner_id,id),
 CONSTRAINT crm_targets_scope_ck CHECK(
 (scope='seller' AND seller_actor_id IS NOT NULL AND dimension_id IS NULL) OR
 (scope<>'seller' AND seller_actor_id IS NULL AND dimension_id IS NOT NULL)
 )
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS crm_targets_seller_uniq ON crm_sales_targets(owner_id,seller_actor_id,period_start) WHERE scope='seller';
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS crm_targets_dimension_uniq ON crm_sales_targets(owner_id,dimension_id,period_start) WHERE scope<>'seller';
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS crm_commission_policies (
 id text PRIMARY KEY,
 owner_id text NOT NULL,
 title text NOT NULL CHECK(length(title) BETWEEN 3 AND 120),
 rate_bp integer NOT NULL CHECK(rate_bp BETWEEN 0 AND 10000),
 valid_from date NOT NULL,
 valid_until date,
 active boolean NOT NULL DEFAULT true,
 created_at timestamptz NOT NULL DEFAULT now(),
 CHECK(valid_until IS NULL OR valid_until>=valid_from)
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS crm_commission_policies_owner ON crm_commission_policies(owner_id,active,valid_from DESC);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS crm_revenue_events (
 id text PRIMARY KEY,
 owner_id text NOT NULL,
 opportunity_id text,
 action text NOT NULL,
 actor_id text NOT NULL,
 detail jsonb NOT NULL,
 recorded_at timestamptz NOT NULL DEFAULT now(),
 FOREIGN KEY(owner_id,opportunity_id) REFERENCES crm_opportunities(owner_id,id)
);
--> statement-breakpoint
CREATE OR REPLACE FUNCTION crm_revenue_events_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'CISNE_REVENUE_AUDIT_IMMUTABLE'; END;
$$;
--> statement-breakpoint
DROP TRIGGER IF EXISTS crm_revenue_events_immutable ON crm_revenue_events;
--> statement-breakpoint
CREATE TRIGGER crm_revenue_events_immutable BEFORE UPDATE OR DELETE ON crm_revenue_events
 FOR EACH ROW EXECUTE FUNCTION crm_revenue_events_immutable();
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS crm_revenue_events_owner ON crm_revenue_events(owner_id,recorded_at DESC);
