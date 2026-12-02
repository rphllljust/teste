-- CISNE Operational Flow 0025. Additive migration; no legacy rows rewritten.
-- Money and quantities retain the native 1/10000 and 1/1000000 scaled integers.
CREATE TABLE operational_service_needs (
 id text PRIMARY KEY,
 owner_id text NOT NULL,
 requester_id text NOT NULL,
 client_id text NOT NULL REFERENCES clients(id),
 client_version integer NOT NULL CHECK(client_version > 0),
 title text NOT NULL CHECK(length(trim(title)) BETWEEN 3 AND 160),
 description text NOT NULL CHECK(length(trim(description)) BETWEEN 3 AND 4000),
 category text NOT NULL CHECK(category IN ('Locação','Serviços','Transporte','Obra')),
 due_date text,
 status text NOT NULL DEFAULT 'draft' CHECK(status IN ('draft','submitted','approved','rejected','converted')),
 row_version integer NOT NULL DEFAULT 1 CHECK(row_version > 0),
 order_id text UNIQUE REFERENCES service_orders(id),
 created_at text NOT NULL,
 updated_at text NOT NULL
);
--> statement-breakpoint
CREATE INDEX operational_needs_owner_status_created_idx
 ON operational_service_needs(owner_id,status,created_at DESC,id DESC);
--> statement-breakpoint
CREATE INDEX operational_needs_client_created_idx
 ON operational_service_needs(client_id,created_at DESC,id DESC);
--> statement-breakpoint
CREATE TABLE operational_need_events (
 id text PRIMARY KEY,
 need_id text NOT NULL REFERENCES operational_service_needs(id),
 actor_id text NOT NULL,
 command text NOT NULL CHECK(command IN ('create','submit','approve','reject','convert')),
 from_status text,
 to_status text NOT NULL,
 request_hash text NOT NULL,
 result text NOT NULL,
 correlation_id text NOT NULL,
 created_at text NOT NULL
);
--> statement-breakpoint
CREATE INDEX operational_need_events_need_date_idx
 ON operational_need_events(need_id,created_at DESC,id DESC);
--> statement-breakpoint
CREATE TABLE operational_order_assignments (
 id text PRIMARY KEY,
 owner_id text NOT NULL,
 order_id text NOT NULL REFERENCES service_orders(id),
 assignee_actor_id text NOT NULL,
 assigned_by text NOT NULL,
 status text NOT NULL DEFAULT 'assigned'
   CHECK(status IN ('assigned','accepted','declined','revoked','completed')),
 row_version integer NOT NULL DEFAULT 1 CHECK(row_version > 0),
 assigned_at text NOT NULL,
 updated_at text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX operational_assignment_one_active_per_worker_idx
 ON operational_order_assignments(order_id,assignee_actor_id)
 WHERE status IN ('assigned','accepted');
--> statement-breakpoint
CREATE INDEX operational_assignments_worker_state_idx
 ON operational_order_assignments(assignee_actor_id,status,assigned_at DESC,id DESC);
--> statement-breakpoint
CREATE INDEX operational_assignments_owner_order_idx
 ON operational_order_assignments(owner_id,order_id,status);
--> statement-breakpoint
CREATE TABLE operational_assignment_events (
 id text PRIMARY KEY,
 assignment_id text NOT NULL REFERENCES operational_order_assignments(id),
 order_id text NOT NULL REFERENCES service_orders(id),
 actor_id text NOT NULL,
 command text NOT NULL CHECK(command IN ('assign','accept','decline','revoke')),
 from_status text,
 to_status text NOT NULL,
 request_hash text NOT NULL,
 result text NOT NULL,
 correlation_id text NOT NULL,
 created_at text NOT NULL
);
--> statement-breakpoint
CREATE INDEX operational_assignment_events_assignment_idx
 ON operational_assignment_events(assignment_id,created_at DESC,id DESC);
