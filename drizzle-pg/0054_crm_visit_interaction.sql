-- Superlote 18: allow visit engagements without changing existing command history.
ALTER TABLE crm_engagements DROP CONSTRAINT IF EXISTS crm_engagements_kind_check;
--> statement-breakpoint
ALTER TABLE crm_engagements ADD CONSTRAINT crm_engagements_kind_check CHECK(kind IN ('call','meeting','visit','email','task'));
