-- Observed CRM-to-cash evidence. Never creates invoices/contracts/OS or syncs unverified identities.
CREATE TABLE IF NOT EXISTS crm_operational_chain_evidence (
 id text PRIMARY KEY,
 owner_id text NOT NULL,
 opportunity_id text NOT NULL,
 actor_id text NOT NULL,
 snapshot jsonb NOT NULL CHECK(jsonb_typeof(snapshot)='object'),
 complete boolean NOT NULL,
 nextcrm_live_verified boolean NOT NULL DEFAULT false,
 correlation_id text NOT NULL,
 observed_at timestamptz NOT NULL DEFAULT now(),
 FOREIGN KEY(owner_id,opportunity_id) REFERENCES crm_opportunities(owner_id,id)
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS crm_chain_evidence_owner ON crm_operational_chain_evidence(owner_id,opportunity_id,observed_at DESC);
--> statement-breakpoint
CREATE OR REPLACE FUNCTION crm_chain_evidence_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'CISNE_CRM_CHAIN_EVIDENCE_IMMUTABLE'; END;
$$;
--> statement-breakpoint
CREATE TRIGGER crm_chain_evidence_immutable BEFORE UPDATE OR DELETE ON crm_operational_chain_evidence
 FOR EACH ROW EXECUTE FUNCTION crm_chain_evidence_immutable();
