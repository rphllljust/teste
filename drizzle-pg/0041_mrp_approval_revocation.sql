-- CISNE Tier1: explicit approval revocation for changed MRP demand.
-- Old immutable event rows retain their historic null reason; approved revocations
-- must carry a meaningful user justification in the authoritative ledger.
ALTER TABLE mrp_events ADD COLUMN reason text;
--> statement-breakpoint
ALTER TABLE mrp_events ADD CONSTRAINT mrp_revocation_reason
 CHECK(command<>'reject' OR from_status<>'approved' OR
  (reason IS NOT NULL AND length(trim(reason)) BETWEEN 8 AND 1000));
