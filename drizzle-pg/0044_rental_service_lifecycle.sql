-- Wave 17 C. Owner-scoped rental reservation -> delivery -> actual usage -> return.
-- Booking uses canonical resource_allocations exclusion constraint; no external billing.
CREATE UNIQUE INDEX IF NOT EXISTS rental_contract_owner_index ON contracts(owner_id,id);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS rental_order_owner_index ON service_orders(owner_id,id);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS rental_asset_owner_index ON assets(owner_id,id);
--> statement-breakpoint
CREATE TABLE rental_jobs(
 id text PRIMARY KEY,
 owner_id text NOT NULL,
 contract_id text NOT NULL,
 order_id text NOT NULL,
 asset_id text NOT NULL,
 allocation_id text NOT NULL UNIQUE REFERENCES resource_allocations(id),
 starts_at timestamptz NOT NULL,
 ends_at timestamptz NOT NULL,
 status text NOT NULL DEFAULT 'reserved'
  CHECK(status IN ('reserved','delivered','returned','cancelled')),
 row_version integer NOT NULL DEFAULT 1 CHECK(row_version>0),
 hourly_rate_scaled integer NOT NULL CHECK(hourly_rate_scaled>0),
 delivery_meter_milli bigint,
 return_meter_milli bigint,
 delivery_at timestamptz,
 return_at timestamptz,
 execution_entry_id text UNIQUE REFERENCES execution_entries(id),
 created_at timestamptz NOT NULL DEFAULT now(),
 updated_at timestamptz NOT NULL DEFAULT now(),
 CHECK(ends_at>starts_at),
 CHECK(return_meter_milli IS NULL OR (delivery_meter_milli IS NOT NULL AND return_meter_milli>delivery_meter_milli)),
 CHECK((status='reserved' AND delivery_at IS NULL AND return_at IS NULL) OR
       (status='delivered' AND delivery_at IS NOT NULL AND return_at IS NULL) OR
       (status='returned' AND delivery_at IS NOT NULL AND return_at IS NOT NULL AND execution_entry_id IS NOT NULL) OR
       (status='cancelled' AND delivery_at IS NULL AND return_at IS NULL)),
 FOREIGN KEY(owner_id,contract_id) REFERENCES contracts(owner_id,id),
 FOREIGN KEY(owner_id,order_id) REFERENCES service_orders(owner_id,id),
 FOREIGN KEY(owner_id,asset_id) REFERENCES assets(owner_id,id)
);
--> statement-breakpoint
CREATE INDEX rental_jobs_owner_order ON rental_jobs(owner_id,order_id,created_at DESC,id);
--> statement-breakpoint
CREATE INDEX rental_jobs_owner_asset ON rental_jobs(owner_id,asset_id,status,starts_at,ends_at);
--> statement-breakpoint
CREATE TABLE rental_job_events(
 id text PRIMARY KEY,
 rental_id text NOT NULL REFERENCES rental_jobs(id),
 owner_id text NOT NULL,
 actor_id text NOT NULL,
 action text NOT NULL CHECK(action IN ('reserve','deliver','return','cancel')),
 row_version integer NOT NULL CHECK(row_version>0),
 request_hash text NOT NULL,
 result jsonb NOT NULL,
 correlation_id text NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE INDEX rental_job_events_history ON rental_job_events(owner_id,rental_id,created_at,id);
--> statement-breakpoint
CREATE TRIGGER rental_job_events_immutable BEFORE UPDATE OR DELETE ON rental_job_events
 FOR EACH ROW EXECUTE FUNCTION svc_forbid_mutation();
--> statement-breakpoint
CREATE FUNCTION cisne_rental_scope_check() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NOT EXISTS(SELECT 1 FROM service_orders o JOIN contracts c
  ON c.id=o.contract_id AND c.owner_id=o.owner_id WHERE o.id=NEW.order_id AND o.owner_id=NEW.owner_id AND c.id=NEW.contract_id)
 THEN RAISE EXCEPTION 'CISNE_RENTAL_CONTRACT_ORDER_SCOPE'; END IF;
 IF NOT EXISTS(SELECT 1 FROM resource_allocations a
  WHERE a.id=NEW.allocation_id AND a.owner_id=NEW.owner_id
   AND a.order_id=NEW.order_id AND a.resource_type='asset' AND a.resource_id=NEW.asset_id
   AND a.starts_at=NEW.starts_at AND a.ends_at=NEW.ends_at)
 THEN RAISE EXCEPTION 'CISNE_RENTAL_ALLOCATION_SCOPE'; END IF;
 RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER rental_jobs_scope BEFORE INSERT OR UPDATE ON rental_jobs
 FOR EACH ROW EXECUTE FUNCTION cisne_rental_scope_check();
