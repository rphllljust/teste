-- Wave 6: immutable, explicitly NON-CERTIFYING financial period snapshots.
-- Never backfills postings, rewrites prior attestations or changes period state.
CREATE TABLE erp_period_close_evidence (
 id uuid PRIMARY KEY,
 owner_id text NOT NULL CHECK(length(owner_id) BETWEEN 1 AND 200),
 period_start date NOT NULL,
 period_end date NOT NULL,
 event_status text NOT NULL CHECK(event_status IN ('BLOCKED','INTERNAL_CHECKS_CLEAR')),
 command_key uuid NOT NULL,
 request_hash text NOT NULL CHECK(request_hash ~ '^[0-9a-f]{64}$'),
 snapshot_hash text NOT NULL CHECK(snapshot_hash ~ '^[0-9a-f]{64}$'),
 snapshot jsonb NOT NULL CHECK(jsonb_typeof(snapshot)='object'),
 reason text NOT NULL CHECK(length(trim(reason)) BETWEEN 15 AND 1500),
 recorded_by_actor_id text NOT NULL,
 correlation_id text NOT NULL CHECK(length(correlation_id)>0),
 external_bank_verified boolean NOT NULL DEFAULT false CHECK(NOT external_bank_verified),
 production_go boolean NOT NULL DEFAULT false CHECK(NOT production_go),
 recorded_at timestamptz NOT NULL DEFAULT now(),
 CHECK(period_start<=period_end),
 UNIQUE(owner_id,command_key)
);
--> statement-breakpoint
CREATE INDEX erp_period_close_evidence_owner_period
 ON erp_period_close_evidence(owner_id,period_start,period_end,recorded_at DESC,id DESC);
--> statement-breakpoint
CREATE TRIGGER erp_period_close_evidence_immutable
 BEFORE UPDATE OR DELETE ON erp_period_close_evidence
 FOR EACH ROW EXECUTE FUNCTION erp_readiness_forbid_mutation();
