-- CRM Tier 1: append-only communications, operational agenda and follow-up queue.
CREATE TABLE IF NOT EXISTS crm_tier1_command_receipts (
  id text PRIMARY KEY,
  owner_id text NOT NULL,
  request_hash text NOT NULL,
  action text NOT NULL,
  result jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS crm_tier1_receipts_owner ON crm_tier1_command_receipts(owner_id,created_at DESC);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS crm_sales_activities (
  id text PRIMARY KEY,
  owner_id text NOT NULL,
  opportunity_id text,
  lead_id text,
  kind text NOT NULL CHECK(kind IN ('task','call','meeting','followup')),
  title text NOT NULL CHECK(length(title) BETWEEN 3 AND 180),
  description text NOT NULL DEFAULT '',
  priority text NOT NULL DEFAULT 'normal' CHECK(priority IN ('low','normal','high')),
  status text NOT NULL DEFAULT 'open' CHECK(status IN ('open','completed','cancelled')),
  due_at timestamptz,
  starts_at timestamptz,
  ends_at timestamptz,
  timezone text NOT NULL DEFAULT 'America/Sao_Paulo',
  completed_at timestamptz,
  row_version integer NOT NULL DEFAULT 1 CHECK(row_version>0),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT crm_activity_opportunity_fk FOREIGN KEY(owner_id,opportunity_id) REFERENCES crm_opportunities(owner_id,id),
  CONSTRAINT crm_activity_lead_fk FOREIGN KEY(owner_id,lead_id) REFERENCES crm_leads(owner_id,id),
  CONSTRAINT crm_activity_schedule_ck CHECK ((starts_at IS NULL AND ends_at IS NULL) OR (starts_at IS NOT NULL AND ends_at IS NOT NULL AND ends_at>starts_at)),
  CONSTRAINT crm_activity_completion_ck CHECK (status <> 'completed' OR completed_at IS NOT NULL),
  CONSTRAINT crm_activity_origin_ck CHECK(opportunity_id IS NOT NULL OR lead_id IS NOT NULL)
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS crm_activity_due ON crm_sales_activities(owner_id,status,due_at,id);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS crm_activity_agenda ON crm_sales_activities(owner_id,starts_at,id) WHERE starts_at IS NOT NULL;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS crm_communication_journal (
  id text PRIMARY KEY,
  owner_id text NOT NULL,
  opportunity_id text,
  lead_id text,
  activity_id text,
  channel text NOT NULL CHECK(channel IN ('email','phone','meeting','message','note')),
  direction text NOT NULL CHECK(direction IN ('incoming','outgoing','internal')),
  subject text NOT NULL CHECK(length(subject) BETWEEN 3 AND 180),
  body text NOT NULL CHECK(length(body) BETWEEN 1 AND 10000),
  occurred_at timestamptz NOT NULL,
  recorded_at timestamptz NOT NULL DEFAULT now(),
  actor_id text NOT NULL,
  source text NOT NULL DEFAULT 'manual' CHECK(source IN ('manual','verified_connector')),
  FOREIGN KEY(owner_id,opportunity_id) REFERENCES crm_opportunities(owner_id,id),
  FOREIGN KEY(owner_id,lead_id) REFERENCES crm_leads(owner_id,id),
  FOREIGN KEY(activity_id) REFERENCES crm_sales_activities(id),
  CONSTRAINT crm_journal_origin_ck CHECK(opportunity_id IS NOT NULL OR lead_id IS NOT NULL)
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS crm_journal_owner_time ON crm_communication_journal(owner_id,occurred_at DESC,id);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS crm_followup_queue (
  id text PRIMARY KEY,
  owner_id text NOT NULL,
  activity_id text NOT NULL REFERENCES crm_sales_activities(id),
  due_at timestamptz NOT NULL,
  state text NOT NULL DEFAULT 'scheduled' CHECK(state IN ('scheduled','done','cancelled')),
  completed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT crm_followup_activity_unique UNIQUE(owner_id,activity_id),
  CONSTRAINT crm_followup_done_ck CHECK(state<>'done' OR completed_at IS NOT NULL)
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS crm_followup_due ON crm_followup_queue(owner_id,state,due_at,id);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS crm_sales_activity_events (
  id text PRIMARY KEY,
  activity_id text NOT NULL REFERENCES crm_sales_activities(id),
  owner_id text NOT NULL,
  actor_id text NOT NULL,
  action text NOT NULL,
  detail jsonb NOT NULL,
  recorded_at timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS crm_activity_events_owner ON crm_sales_activity_events(owner_id,activity_id,recorded_at DESC);
--> statement-breakpoint
CREATE OR REPLACE FUNCTION crm_communication_no_mutation() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'CISNE_COMMUNICATION_IMMUTABLE';
END;
$$;
--> statement-breakpoint
DROP TRIGGER IF EXISTS crm_communication_immutable ON crm_communication_journal;
--> statement-breakpoint
CREATE TRIGGER crm_communication_immutable BEFORE UPDATE OR DELETE ON crm_communication_journal FOR EACH ROW EXECUTE FUNCTION crm_communication_no_mutation();
--> statement-breakpoint
CREATE OR REPLACE FUNCTION crm_activity_events_no_mutation() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'CISNE_ACTIVITY_EVENT_IMMUTABLE';
END;
$$;
--> statement-breakpoint
DROP TRIGGER IF EXISTS crm_activity_events_immutable ON crm_sales_activity_events;
--> statement-breakpoint
CREATE TRIGGER crm_activity_events_immutable BEFORE UPDATE OR DELETE ON crm_sales_activity_events FOR EACH ROW EXECUTE FUNCTION crm_activity_events_no_mutation();
