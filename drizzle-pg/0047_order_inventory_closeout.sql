-- Wave 17 B. Closing a service order releases unused material commitments
-- without inventing stock movements or erasing consumed quantities.
CREATE TABLE inventory_reservation_closeout_events(
 id text PRIMARY KEY,
 owner_id text NOT NULL,
 order_id text NOT NULL REFERENCES service_orders(id),
 reservation_id text NOT NULL REFERENCES inventory_reservations(id),
 item_id text NOT NULL REFERENCES inventory_items(id),
 command_key text NOT NULL,
 action text NOT NULL CHECK(action IN ('release_on_complete','release_on_cancel')),
 consumed_quantity_milli bigint NOT NULL CHECK(consumed_quantity_milli>=0),
 released_quantity_milli bigint NOT NULL CHECK(released_quantity_milli>0),
 actor_id text NOT NULL,
 correlation_id text NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(reservation_id,command_key)
);
--> statement-breakpoint
CREATE INDEX inventory_reservation_closeout_owner_order_idx
 ON inventory_reservation_closeout_events(owner_id,order_id,created_at,id);
--> statement-breakpoint
CREATE TRIGGER inventory_reservation_closeout_events_immutable
 BEFORE UPDATE OR DELETE ON inventory_reservation_closeout_events
 FOR EACH ROW EXECUTE FUNCTION svc_forbid_mutation();
--> statement-breakpoint
CREATE FUNCTION cisne_inventory_closeout_scope() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NOT EXISTS(SELECT 1 FROM inventory_reservations r WHERE r.id=NEW.reservation_id
   AND r.owner_id=NEW.owner_id AND r.item_id=NEW.item_id
   AND r.source_document_type='service-order' AND r.source_document_id=NEW.order_id)
 THEN RAISE EXCEPTION 'CISNE_CLOSEOUT_RESERVATION_OWNER_SCOPE'; END IF;
 RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER inventory_reservation_closeout_scope BEFORE INSERT ON inventory_reservation_closeout_events
 FOR EACH ROW EXECUTE FUNCTION cisne_inventory_closeout_scope();
