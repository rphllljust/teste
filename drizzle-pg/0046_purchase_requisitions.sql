-- Wave 17 E. Immutable material requisition -> approval -> native supplier PO -> receipt/AP.
-- No supplier payment or fiscal transmission. Quantity milli and money x10000.
CREATE UNIQUE INDEX IF NOT EXISTS requisition_order_owner_unique ON service_orders(owner_id,id);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS requisition_item_owner_unique ON inventory_items(owner_id,id);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS requisition_supplier_owner_unique ON suppliers(owner_id,id);
--> statement-breakpoint
CREATE TABLE purchase_requisitions(
 id text PRIMARY KEY,
 owner_id text NOT NULL,
 service_order_id text,
 supplier_id text NOT NULL,
 reference text NOT NULL CHECK(length(trim(reference)) BETWEEN 3 AND 160),
 justification text NOT NULL CHECK(length(trim(justification)) BETWEEN 8 AND 1000),
 expected_on date NOT NULL,
 freight_scaled integer NOT NULL DEFAULT 0 CHECK(freight_scaled>=0),
 additional_costs_scaled integer NOT NULL DEFAULT 0 CHECK(additional_costs_scaled>=0),
 status text NOT NULL DEFAULT 'draft' CHECK(status IN ('draft','approved','converted','cancelled')),
 row_version integer NOT NULL DEFAULT 1 CHECK(row_version>0),
 requested_by text NOT NULL,
 approved_by text,
 purchase_order_id text UNIQUE REFERENCES supplier_purchase_orders(id),
 created_at timestamptz NOT NULL DEFAULT now(),
 updated_at timestamptz NOT NULL DEFAULT now(),
 CHECK((status='converted' AND approved_by IS NOT NULL AND purchase_order_id IS NOT NULL)
   OR (status='approved' AND approved_by IS NOT NULL AND purchase_order_id IS NULL)
   OR (status IN ('draft','cancelled') AND purchase_order_id IS NULL)),
 FOREIGN KEY(owner_id,service_order_id) REFERENCES service_orders(owner_id,id),
 FOREIGN KEY(owner_id,supplier_id) REFERENCES suppliers(owner_id,id)
);
--> statement-breakpoint
CREATE INDEX purchase_requisitions_owner_idx ON purchase_requisitions(owner_id,status,created_at DESC,id);
--> statement-breakpoint
CREATE TABLE purchase_requisition_lines(
 id text PRIMARY KEY,
 requisition_id text NOT NULL REFERENCES purchase_requisitions(id),
 owner_id text NOT NULL,
 item_id text NOT NULL,
 quantity_milli integer NOT NULL CHECK(quantity_milli>0),
 unit_price_scaled integer NOT NULL CHECK(unit_price_scaled>0),
 discount_scaled integer NOT NULL DEFAULT 0 CHECK(discount_scaled>=0),
 tax_scaled integer NOT NULL DEFAULT 0 CHECK(tax_scaled>=0),
 position integer NOT NULL CHECK(position>0),
 UNIQUE(requisition_id,item_id),
 UNIQUE(requisition_id,position),
 FOREIGN KEY(owner_id,item_id) REFERENCES inventory_items(owner_id,id)
);
--> statement-breakpoint
CREATE TABLE purchase_requisition_events(
 id text PRIMARY KEY,
 requisition_id text NOT NULL REFERENCES purchase_requisitions(id),
 owner_id text NOT NULL,
 actor_id text NOT NULL,
 action text NOT NULL CHECK(action IN ('create','approve','convert','cancel')),
 row_version integer NOT NULL CHECK(row_version>0),
 request_hash text NOT NULL,
 result jsonb NOT NULL,
 correlation_id text NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE INDEX purchase_requisition_events_order ON purchase_requisition_events(owner_id,requisition_id,created_at,id);
--> statement-breakpoint
CREATE TRIGGER purchase_requisition_events_immutable BEFORE UPDATE OR DELETE ON purchase_requisition_events
 FOR EACH ROW EXECUTE FUNCTION svc_forbid_mutation();
--> statement-breakpoint
CREATE FUNCTION cisne_requisition_order_scope() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NEW.purchase_order_id IS NOT NULL AND NOT EXISTS
 (SELECT 1 FROM supplier_purchase_orders po WHERE po.id=NEW.purchase_order_id
   AND po.owner_id=NEW.owner_id AND po.supplier_id=NEW.supplier_id)
 THEN RAISE EXCEPTION 'CISNE_REQUISITION_PO_SCOPE'; END IF;
 RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER purchase_requisition_po_scope BEFORE INSERT OR UPDATE ON purchase_requisitions
 FOR EACH ROW EXECUTE FUNCTION cisne_requisition_order_scope();
