-- Wave 17 D. Internal transport dispatch is a real OS-linked operation, no GPS integration.
-- Vehicle and driver both reserve the canonical no-overlap allocation ledger.
CREATE UNIQUE INDEX IF NOT EXISTS transport_order_owner_unique ON service_orders(owner_id,id);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS transport_assets_owner_unique ON assets(owner_id,id);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS transport_professionals_owner_unique ON professionals(owner_id,id);
--> statement-breakpoint
CREATE TABLE transport_jobs (
 id text PRIMARY KEY,
 owner_id text NOT NULL,
 order_id text NOT NULL,
 vehicle_id text NOT NULL,
 driver_id text NOT NULL,
 vehicle_allocation_id text NOT NULL UNIQUE REFERENCES resource_allocations(id),
 driver_allocation_id text NOT NULL UNIQUE REFERENCES resource_allocations(id),
 origin text NOT NULL CHECK(length(trim(origin)) BETWEEN 3 AND 200),
 destination text NOT NULL CHECK(length(trim(destination)) BETWEEN 3 AND 200),
 cost_per_km_scaled integer NOT NULL CHECK(cost_per_km_scaled>=0),
 planned_start_at timestamptz NOT NULL,
 planned_end_at timestamptz NOT NULL,
 status text NOT NULL DEFAULT 'scheduled' CHECK(status IN ('scheduled','in_transit','completed','cancelled')),
 row_version integer NOT NULL DEFAULT 1 CHECK(row_version>0),
 departure_at timestamptz,
 arrival_at timestamptz,
 odometer_start_milli bigint,
 odometer_end_milli bigint,
 execution_entry_id text UNIQUE REFERENCES execution_entries(id),
 created_at timestamptz NOT NULL DEFAULT now(),
 updated_at timestamptz NOT NULL DEFAULT now(),
 CHECK(planned_end_at>planned_start_at),
 CHECK((status='scheduled' AND departure_at IS NULL AND arrival_at IS NULL) OR
       (status='in_transit' AND departure_at IS NOT NULL AND arrival_at IS NULL) OR
       (status='completed' AND departure_at IS NOT NULL AND arrival_at IS NOT NULL AND execution_entry_id IS NOT NULL) OR
       (status='cancelled' AND departure_at IS NULL AND arrival_at IS NULL)),
 CHECK(odometer_end_milli IS NULL OR (odometer_start_milli IS NOT NULL AND odometer_end_milli>odometer_start_milli)),
 FOREIGN KEY(owner_id,order_id) REFERENCES service_orders(owner_id,id),
 FOREIGN KEY(owner_id,vehicle_id) REFERENCES assets(owner_id,id),
 FOREIGN KEY(owner_id,driver_id) REFERENCES professionals(owner_id,id)
);
--> statement-breakpoint
CREATE INDEX transport_jobs_owner_order ON transport_jobs(owner_id,order_id,created_at DESC,id);
--> statement-breakpoint
CREATE INDEX transport_jobs_owner_vehicle ON transport_jobs(owner_id,vehicle_id,status,planned_start_at);
--> statement-breakpoint
CREATE TABLE transport_job_events(
 id text PRIMARY KEY,
 job_id text NOT NULL REFERENCES transport_jobs(id),
 owner_id text NOT NULL,
 actor_id text NOT NULL,
 action text NOT NULL CHECK(action IN ('schedule','depart','arrive','cancel')),
 version integer NOT NULL CHECK(version>0),
 request_hash text NOT NULL,
 result jsonb NOT NULL,
 correlation_id text NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE INDEX transport_job_events_history ON transport_job_events(owner_id,job_id,created_at,id);
--> statement-breakpoint
CREATE TRIGGER transport_job_events_immutable BEFORE UPDATE OR DELETE ON transport_job_events
 FOR EACH ROW EXECUTE FUNCTION svc_forbid_mutation();
--> statement-breakpoint
CREATE FUNCTION cisne_transport_scope_check() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NOT EXISTS(SELECT 1 FROM resource_allocations a
  WHERE a.id=NEW.vehicle_allocation_id AND a.owner_id=NEW.owner_id
   AND a.order_id=NEW.order_id AND a.resource_type='asset' AND a.resource_id=NEW.vehicle_id
   AND a.starts_at=NEW.planned_start_at AND a.ends_at=NEW.planned_end_at)
 THEN RAISE EXCEPTION 'CISNE_TRANSPORT_VEHICLE_SCOPE'; END IF;
 IF NOT EXISTS(SELECT 1 FROM resource_allocations a
  WHERE a.id=NEW.driver_allocation_id AND a.owner_id=NEW.owner_id
   AND a.order_id=NEW.order_id AND a.resource_type='professional' AND a.resource_id=NEW.driver_id
   AND a.starts_at=NEW.planned_start_at AND a.ends_at=NEW.planned_end_at)
 THEN RAISE EXCEPTION 'CISNE_TRANSPORT_DRIVER_SCOPE'; END IF;
 RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER transport_jobs_scope BEFORE INSERT OR UPDATE ON transport_jobs
 FOR EACH ROW EXECUTE FUNCTION cisne_transport_scope_check();
