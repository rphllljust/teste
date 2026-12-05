-- Wave 17 F. Internal collections follow-up workflow; promises are not cash receipts.
CREATE TABLE finance_collection_followups (
 id text PRIMARY KEY,
 owner_id text NOT NULL,
 case_id text NOT NULL REFERENCES finance_collection_cases(id),
 kind text NOT NULL CHECK(kind IN ('call','email','meeting','review')),
 subject text NOT NULL CHECK(length(trim(subject)) BETWEEN 5 AND 200),
 due_on date NOT NULL,
 status text NOT NULL DEFAULT 'open' CHECK(status IN ('open','done','cancelled')),
 completed_note text,
 row_version integer NOT NULL DEFAULT 1 CHECK(row_version>0),
 created_at timestamptz NOT NULL DEFAULT now(),
 updated_at timestamptz NOT NULL DEFAULT now(),
 CHECK((status='open' AND completed_note IS NULL) OR
       (status='done' AND length(trim(completed_note)) BETWEEN 5 AND 1000) OR
       (status='cancelled' AND completed_note IS NOT NULL AND length(trim(completed_note)) BETWEEN 5 AND 1000))
);
--> statement-breakpoint
CREATE INDEX finance_collection_followups_cases ON finance_collection_followups(owner_id,case_id,status,due_on,id);
--> statement-breakpoint
CREATE TABLE finance_collection_followup_events (
 id text PRIMARY KEY,
 owner_id text NOT NULL,
 case_id text NOT NULL REFERENCES finance_collection_cases(id),
 followup_id text NOT NULL REFERENCES finance_collection_followups(id),
 actor_id text NOT NULL,
 action text NOT NULL CHECK(action IN ('create','complete','cancel')),
 row_version integer NOT NULL CHECK(row_version>0),
 request_hash text NOT NULL,
 result jsonb NOT NULL,
 correlation_id text NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE INDEX finance_collection_followup_events_history ON finance_collection_followup_events(owner_id,case_id,created_at,id);
--> statement-breakpoint
CREATE TRIGGER finance_collection_followup_events_immutable BEFORE UPDATE OR DELETE ON finance_collection_followup_events
 FOR EACH ROW EXECUTE FUNCTION svc_forbid_mutation();
--> statement-breakpoint
CREATE FUNCTION cisne_collection_followup_owner_check() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NOT EXISTS(SELECT 1 FROM finance_collection_cases c
  WHERE c.id=NEW.case_id AND c.actor_id=NEW.owner_id)
 THEN RAISE EXCEPTION 'CISNE_COLLECTION_FOLLOWUP_OWNER'; END IF;
 RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER finance_collection_followup_owner BEFORE INSERT OR UPDATE ON finance_collection_followups
 FOR EACH ROW EXECUTE FUNCTION cisne_collection_followup_owner_check();
