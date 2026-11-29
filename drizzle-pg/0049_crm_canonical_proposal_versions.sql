-- Capture exact canonical ERP proposal rows and line items at each CRM-linked command version.
-- Separate from quote estimates: no version is invented for preexisting historical updates.
CREATE TABLE crm_canonical_proposal_versions (
 id text PRIMARY KEY,
 owner_id text NOT NULL,
 proposal_id text NOT NULL,
 proposal_row_version integer NOT NULL CHECK(proposal_row_version>0),
 state text NOT NULL,
 snapshot jsonb NOT NULL CHECK(jsonb_typeof(snapshot)='object'),
 total_scaled bigint NOT NULL CHECK(total_scaled>=0),
 captured_by text NOT NULL,
 captured_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(owner_id,proposal_id,proposal_row_version),
 FOREIGN KEY(owner_id,proposal_id) REFERENCES proposals(owner_id,id)
);
--> statement-breakpoint
CREATE INDEX crm_canonical_versions_by_proposal ON crm_canonical_proposal_versions(owner_id,proposal_id,proposal_row_version DESC);
--> statement-breakpoint
CREATE OR REPLACE FUNCTION crm_canonical_versions_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'CISNE_CRM_CANONICAL_VERSION_IMMUTABLE'; END $$;
--> statement-breakpoint
CREATE TRIGGER crm_canonical_versions_immutable BEFORE UPDATE OR DELETE ON crm_canonical_proposal_versions
 FOR EACH ROW EXECUTE FUNCTION crm_canonical_versions_immutable();
--> statement-breakpoint
CREATE OR REPLACE FUNCTION crm_proposal_policy_gate() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE v_policy record;v_revision record;v_approval text;
BEGIN
 IF NEW.status NOT IN ('issued','accepted') OR OLD.status=NEW.status THEN RETURN NEW; END IF;
 SELECT threshold_cents,minimum_margin_bp INTO v_policy FROM crm_quote_approval_policies
  WHERE owner_id=NEW.owner_id;
 IF NOT FOUND OR NOT EXISTS(SELECT 1 FROM crm_opportunity_proposals cp
  WHERE cp.owner_id=NEW.owner_id AND cp.proposal_id=NEW.id) THEN RETURN NEW; END IF;
 SELECT id,gross_cents,margin_basis_points INTO v_revision FROM crm_proposal_revisions
  WHERE owner_id=NEW.owner_id AND proposal_id=NEW.id ORDER BY revision_number DESC LIMIT 1;
 IF NOT FOUND OR v_revision.gross_cents*100<>NEW.total THEN
  RAISE EXCEPTION 'CISNE_CRM_APPROVAL_CONFLICT: canonical proposal and commercial revision must agree';
 END IF;
 IF v_revision.gross_cents>=v_policy.threshold_cents OR v_revision.margin_basis_points<v_policy.minimum_margin_bp THEN
  SELECT a.state INTO v_approval FROM crm_quote_approvals a
   WHERE a.owner_id=NEW.owner_id AND a.revision_id=v_revision.id;
  IF COALESCE(v_approval,'pending')<>'approved' THEN
   RAISE EXCEPTION 'CISNE_CRM_APPROVAL_REQUIRED: reviewed quote approval required';
  END IF;
 END IF;
 RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER crm_proposal_policy_gate BEFORE UPDATE OF status ON proposals
 FOR EACH ROW EXECUTE FUNCTION crm_proposal_policy_gate();
