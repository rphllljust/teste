-- Wave 17 A. Commercial activities, immutable decisions and explicit weighted forecast.
-- Owner + opportunity composite FK; no fabricated probability for unsized forecasts.
CREATE UNIQUE INDEX IF NOT EXISTS crm_opportunities_owner_id_unique ON crm_opportunities(owner_id,id);
--> statement-breakpoint
CREATE TABLE crm_engagements (
 id text PRIMARY KEY,
 owner_id text NOT NULL,
 opportunity_id text NOT NULL,
 kind text NOT NULL CHECK(kind IN ('call','meeting','email','task')),
 subject text NOT NULL CHECK(length(trim(subject)) BETWEEN 3 AND 200),
 detail text NOT NULL DEFAULT '' CHECK(length(detail)<=3000),
 due_at timestamptz,
 status text NOT NULL DEFAULT 'open' CHECK(status IN ('open','done','cancelled')),
 row_version integer NOT NULL DEFAULT 1 CHECK(row_version>0),
 created_at timestamptz NOT NULL DEFAULT now(),
 updated_at timestamptz NOT NULL DEFAULT now(),
 FOREIGN KEY(owner_id,opportunity_id) REFERENCES crm_opportunities(owner_id,id)
);
--> statement-breakpoint
CREATE INDEX crm_engagements_owner_due ON crm_engagements(owner_id,status,due_at,id);
--> statement-breakpoint
CREATE INDEX crm_engagements_opportunity ON crm_engagements(owner_id,opportunity_id,created_at DESC,id);
--> statement-breakpoint
CREATE TABLE crm_forecast_settings (
 opportunity_id text PRIMARY KEY,
 owner_id text NOT NULL,
 probability_bps integer NOT NULL CHECK(probability_bps BETWEEN 0 AND 10000),
 expected_close_on date NOT NULL,
 row_version integer NOT NULL DEFAULT 1 CHECK(row_version>0),
 updated_by text NOT NULL,
 updated_at timestamptz NOT NULL DEFAULT now(),
 FOREIGN KEY(owner_id,opportunity_id) REFERENCES crm_opportunities(owner_id,id)
);
--> statement-breakpoint
CREATE INDEX crm_forecast_owner_due ON crm_forecast_settings(owner_id,expected_close_on,opportunity_id);
--> statement-breakpoint
CREATE TABLE crm_pipeline_commands (
 id text PRIMARY KEY,
 owner_id text NOT NULL,
 actor_id text NOT NULL,
 action text NOT NULL CHECK(action IN ('createEngagement','completeEngagement','cancelEngagement','setForecast')),
 resource_id text NOT NULL,
 opportunity_id text NOT NULL,
 request_hash text NOT NULL,
 result jsonb NOT NULL,
 correlation_id text NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now(),
 FOREIGN KEY(owner_id,opportunity_id) REFERENCES crm_opportunities(owner_id,id)
);
--> statement-breakpoint
CREATE INDEX crm_pipeline_commands_opportunity ON crm_pipeline_commands(owner_id,opportunity_id,created_at DESC,id);
--> statement-breakpoint
CREATE FUNCTION cisne_crm_pipeline_event_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
 BEGIN RAISE EXCEPTION 'CISNE_CRM_AUDIT_IMMUTABLE'; END $$;
--> statement-breakpoint
CREATE TRIGGER crm_pipeline_commands_immutable BEFORE UPDATE OR DELETE ON crm_pipeline_commands
 FOR EACH ROW EXECUTE FUNCTION cisne_crm_pipeline_event_immutable();
