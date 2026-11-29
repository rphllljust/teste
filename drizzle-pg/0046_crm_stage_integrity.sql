-- CRM transactional integrity. Future evidence is authoritative; historical contradictions are reported for controlled repair.
-- Additive: existing UAT records are NEVER silently rewritten.
CREATE TABLE crm_stage_events (
 id text PRIMARY KEY,
 owner_id text NOT NULL,
 opportunity_id text NOT NULL,
 prior_stage text NOT NULL,
 next_stage text NOT NULL,
 origin_table text NOT NULL,
 origin_id text NOT NULL,
 actor_id text,
 recorded_at timestamptz NOT NULL DEFAULT now(),
 FOREIGN KEY(owner_id,opportunity_id) REFERENCES crm_opportunities(owner_id,id)
);
--> statement-breakpoint
CREATE INDEX crm_stage_events_owner ON crm_stage_events(owner_id,opportunity_id,recorded_at DESC,id);
--> statement-breakpoint
CREATE OR REPLACE FUNCTION crm_stage_events_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'CISNE_CRM_STAGE_EVENT_IMMUTABLE'; END $$;
--> statement-breakpoint
CREATE TRIGGER crm_stage_events_immutable BEFORE UPDATE OR DELETE ON crm_stage_events FOR EACH ROW EXECUTE FUNCTION crm_stage_events_immutable();
--> statement-breakpoint
CREATE OR REPLACE FUNCTION crm_verified_document_stage(p_owner text,p_opp text) RETURNS text
 LANGUAGE sql STABLE AS $$
 SELECT CASE
 WHEN EXISTS (
  SELECT 1 FROM crm_opportunity_proposals cp
  WHERE cp.owner_id=p_owner AND cp.opportunity_id=p_opp AND (
   EXISTS(SELECT 1 FROM contracts c WHERE c.proposal_id=cp.proposal_id AND c.owner_id=cp.owner_id AND c.status IN ('active','closed'))
   OR EXISTS(SELECT 1 FROM service_orders so JOIN contracts c ON c.id=so.contract_id AND c.owner_id=so.owner_id
     WHERE c.proposal_id=cp.proposal_id AND c.owner_id=cp.owner_id AND so.status IN ('authorized','executing','completed'))
   OR EXISTS(SELECT 1 FROM invoices i JOIN service_orders so ON so.id=i.order_id
      JOIN contracts c ON c.id=so.contract_id AND c.owner_id=so.owner_id
      WHERE c.proposal_id=cp.proposal_id AND c.owner_id=cp.owner_id)
  )
 ) THEN 'won'
 WHEN EXISTS (
  SELECT 1 FROM crm_opportunity_proposals cp
  JOIN proposals p ON p.id=cp.proposal_id AND p.owner_id=cp.owner_id
  WHERE cp.owner_id=p_owner AND cp.opportunity_id=p_opp AND (
    p.status='accepted' OR EXISTS(
      SELECT 1 FROM purchase_orders po WHERE po.proposal_id=p.id AND po.owner_id=p.owner_id AND po.status='registered')
  )
 ) THEN 'negotiation'
 ELSE NULL END;
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION crm_guard_downstream_loss() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NEW.stage='lost' AND OLD.stage IS DISTINCT FROM 'lost' AND
    crm_verified_document_stage(NEW.owner_id,NEW.id) IS NOT NULL THEN
  RAISE EXCEPTION 'CISNE_CRM_DOWNSTREAM_CONFLICT: cannot lose an opportunity with accepted commercial evidence';
 END IF;
 RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER crm_downstream_loss_gate BEFORE UPDATE OF stage ON crm_opportunities
 FOR EACH ROW EXECUTE FUNCTION crm_guard_downstream_loss();
--> statement-breakpoint
CREATE OR REPLACE FUNCTION crm_sync_commercial_document() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE v_owner text; v_proposal text; v_op text; v_stage text; v_target text; v_origin text;
BEGIN
 v_origin:=NEW.id;
 IF TG_TABLE_NAME='proposals' THEN
   IF NEW.status<>'accepted' THEN RETURN NEW; END IF;
   v_owner:=NEW.owner_id;v_proposal:=NEW.id;
 ELSIF TG_TABLE_NAME='purchase_orders' THEN
   IF NEW.status<>'registered' THEN RETURN NEW; END IF;
   v_owner:=NEW.owner_id;v_proposal:=NEW.proposal_id;
 ELSIF TG_TABLE_NAME='contracts' THEN
   IF NEW.status NOT IN ('active','closed') THEN RETURN NEW; END IF;
   v_owner:=NEW.owner_id;v_proposal:=NEW.proposal_id;
 ELSIF TG_TABLE_NAME='service_orders' THEN
   IF NEW.status NOT IN ('authorized','executing','completed') OR NEW.contract_id IS NULL THEN RETURN NEW; END IF;
   SELECT c.owner_id,c.proposal_id INTO v_owner,v_proposal
    FROM contracts c WHERE c.id=NEW.contract_id AND c.owner_id=NEW.owner_id;
 ELSIF TG_TABLE_NAME='invoices' THEN
   SELECT c.owner_id,c.proposal_id INTO v_owner,v_proposal
     FROM service_orders so JOIN contracts c ON c.id=so.contract_id AND c.owner_id=so.owner_id
    WHERE so.id=NEW.order_id;
 END IF;
 IF v_owner IS NULL OR v_proposal IS NULL THEN RETURN NEW; END IF;
 SELECT cp.opportunity_id INTO v_op FROM crm_opportunity_proposals cp
  WHERE cp.owner_id=v_owner AND cp.proposal_id=v_proposal;
 IF v_op IS NULL THEN RETURN NEW; END IF;
 SELECT o.stage INTO v_stage FROM crm_opportunities o
  WHERE o.owner_id=v_owner AND o.id=v_op FOR UPDATE;
 IF NOT FOUND THEN RETURN NEW; END IF;
 IF v_stage='lost' THEN
   RAISE EXCEPTION 'CISNE_CRM_DOWNSTREAM_CONFLICT: downstream document of lost opportunity';
 END IF;
 v_target:=crm_verified_document_stage(v_owner,v_op);
 IF v_target='won' AND v_stage<>'won' THEN
   UPDATE crm_opportunities SET stage='won',row_version=row_version+1,updated_at=now()::text
    WHERE id=v_op AND owner_id=v_owner;
   INSERT INTO crm_stage_events(id,owner_id,opportunity_id,prior_stage,next_stage,origin_table,origin_id)
    VALUES(gen_random_uuid()::text,v_owner,v_op,v_stage,'won',TG_TABLE_NAME,v_origin);
 ELSIF v_target='negotiation' AND v_stage IN ('discovery','proposal') THEN
   UPDATE crm_opportunities SET stage='negotiation',row_version=row_version+1,updated_at=now()::text
    WHERE id=v_op AND owner_id=v_owner;
   INSERT INTO crm_stage_events(id,owner_id,opportunity_id,prior_stage,next_stage,origin_table,origin_id)
    VALUES(gen_random_uuid()::text,v_owner,v_op,v_stage,'negotiation',TG_TABLE_NAME,v_origin);
 END IF;
 RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER crm_sync_proposal AFTER INSERT OR UPDATE OF status ON proposals
 FOR EACH ROW EXECUTE FUNCTION crm_sync_commercial_document();
--> statement-breakpoint
CREATE TRIGGER crm_sync_customer_po AFTER INSERT OR UPDATE OF status ON purchase_orders
 FOR EACH ROW EXECUTE FUNCTION crm_sync_commercial_document();
--> statement-breakpoint
CREATE TRIGGER crm_sync_contract AFTER INSERT OR UPDATE OF status ON contracts
 FOR EACH ROW EXECUTE FUNCTION crm_sync_commercial_document();
--> statement-breakpoint
CREATE TRIGGER crm_sync_service_order AFTER INSERT OR UPDATE OF status ON service_orders
 FOR EACH ROW EXECUTE FUNCTION crm_sync_commercial_document();
--> statement-breakpoint
CREATE TRIGGER crm_sync_billing AFTER INSERT ON invoices
 FOR EACH ROW EXECUTE FUNCTION crm_sync_commercial_document();
