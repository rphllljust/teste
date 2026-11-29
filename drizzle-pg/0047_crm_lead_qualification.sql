-- Advanced qualification: explicit consent and owner scoped operational profile. Nothing inferred from a contact name.
CREATE TABLE crm_lead_profiles (
 lead_id text PRIMARY KEY,
 owner_id text NOT NULL,
 contact_phone text,
 job_title text,
 seller_actor_id text,
 team_id text,
 territory_id text,
 segment text,
 company_size text CHECK(company_size IS NULL OR company_size IN ('micro','small','medium','large','unknown')),
 potential_cents bigint CHECK(potential_cents IS NULL OR potential_cents BETWEEN 0 AND 100000000000000),
 lead_score integer CHECK(lead_score IS NULL OR lead_score BETWEEN 0 AND 100),
 temperature text NOT NULL DEFAULT 'unrated' CHECK(temperature IN ('unrated','cold','warm','hot')),
 consent_status text NOT NULL DEFAULT 'not_recorded' CHECK(consent_status IN ('not_recorded','granted','refused','revoked')),
 consent_basis text CHECK(consent_basis IS NULL OR length(consent_basis) BETWEEN 4 AND 300),
 consent_recorded_at timestamptz,
 source_detail text,
 campaign text,
 product_interest text,
 next_action_at timestamptz,
 sla_due_at timestamptz,
 row_version integer NOT NULL DEFAULT 1 CHECK(row_version>0),
 updated_by text NOT NULL,
 updated_at timestamptz NOT NULL DEFAULT now(),
 FOREIGN KEY(owner_id,lead_id) REFERENCES crm_leads(owner_id,id),
 FOREIGN KEY(owner_id,team_id) REFERENCES crm_sales_dimensions(owner_id,id),
 FOREIGN KEY(owner_id,territory_id) REFERENCES crm_sales_dimensions(owner_id,id),
 CHECK(contact_phone IS NULL OR length(contact_phone) BETWEEN 7 AND 40),
 CHECK(job_title IS NULL OR length(job_title)<=120),
 CHECK(segment IS NULL OR length(segment)<=120),
 CHECK(source_detail IS NULL OR length(source_detail)<=200),
 CHECK(campaign IS NULL OR length(campaign)<=120),
 CHECK(product_interest IS NULL OR length(product_interest)<=300),
 CHECK((consent_status='granted' AND consent_basis IS NOT NULL AND consent_recorded_at IS NOT NULL)
    OR consent_status<>'granted')
);
--> statement-breakpoint
CREATE INDEX crm_lead_profiles_owner_sales ON crm_lead_profiles(owner_id,seller_actor_id,team_id,territory_id);
--> statement-breakpoint
CREATE INDEX crm_lead_profiles_next_action ON crm_lead_profiles(owner_id,next_action_at) WHERE next_action_at IS NOT NULL;
--> statement-breakpoint
CREATE TABLE crm_lead_profile_events (
 id text PRIMARY KEY,
 owner_id text NOT NULL,
 lead_id text NOT NULL,
 actor_id text NOT NULL,
 action text NOT NULL,
 previous_version integer,
 next_version integer NOT NULL,
 changes jsonb NOT NULL CHECK(jsonb_typeof(changes)='object'),
 created_at timestamptz NOT NULL DEFAULT now(),
 FOREIGN KEY(owner_id,lead_id) REFERENCES crm_leads(owner_id,id)
);
--> statement-breakpoint
CREATE OR REPLACE FUNCTION crm_lead_profile_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'CISNE_CRM_LEAD_AUDIT_IMMUTABLE'; END $$;
--> statement-breakpoint
CREATE TRIGGER crm_lead_profile_events_immutable BEFORE UPDATE OR DELETE ON crm_lead_profile_events
 FOR EACH ROW EXECUTE FUNCTION crm_lead_profile_immutable();
