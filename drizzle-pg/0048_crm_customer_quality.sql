-- Duplicate candidates and reviewed decisions. Never auto-merge client IDs or rewrite downstream books.
CREATE TABLE crm_customer_quality_reviews (
 id text PRIMARY KEY,
 owner_id text NOT NULL,
 client_a_id text NOT NULL,
 client_b_id text NOT NULL,
 decision text NOT NULL CHECK(decision IN ('same_entity','different_entities','needs_research')),
 reason text NOT NULL CHECK(length(trim(reason)) BETWEEN 8 AND 1000),
 reviewer_actor_id text NOT NULL,
 review_type text NOT NULL DEFAULT 'manual',
 observed_document_a text,
 observed_document_b text,
 recorded_at timestamptz NOT NULL DEFAULT now(),
 FOREIGN KEY(owner_id,client_a_id) REFERENCES clients(owner_id,id),
 FOREIGN KEY(owner_id,client_b_id) REFERENCES clients(owner_id,id),
 CHECK(client_a_id<client_b_id),
 CHECK(client_a_id<>client_b_id)
);
--> statement-breakpoint
CREATE INDEX crm_quality_reviews_by_pair ON crm_customer_quality_reviews(owner_id,client_a_id,client_b_id,recorded_at DESC);
--> statement-breakpoint
CREATE OR REPLACE FUNCTION crm_quality_review_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'CISNE_CRM_QUALITY_AUDIT_IMMUTABLE'; END $$;
--> statement-breakpoint
CREATE TRIGGER crm_quality_review_immutable BEFORE UPDATE OR DELETE ON crm_customer_quality_reviews
 FOR EACH ROW EXECUTE FUNCTION crm_quality_review_immutable();
