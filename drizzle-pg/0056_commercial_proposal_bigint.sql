-- Wave 10: exact scaled-4 commercial offers that exceed PostgreSQL int4.
-- Converting integers into int8 is lossless and retains all existing check
-- constraints, uniqueness, business identities and historical documents.
-- Deliberately limited to commercial offers: invoicing/GL remain separately
-- protected until the complete financial pipeline is proven at high value.
ALTER TABLE proposals ALTER COLUMN total TYPE bigint USING total::bigint;
--> statement-breakpoint
ALTER TABLE proposal_lines ALTER COLUMN amount TYPE bigint USING amount::bigint;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS erp10_proposal_lines_position
 ON proposal_lines(proposal_id,position,id);
