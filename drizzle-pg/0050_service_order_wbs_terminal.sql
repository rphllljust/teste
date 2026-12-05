-- Wave 17 B. OS completion/cancellation must respect the REAL work-breakdown state.
-- Guard at the PostgreSQL boundary, including non-HTTP command paths and retries.
CREATE FUNCTION cisne_wbs_os_terminal_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF (NEW.status IN ('completed','cancelled')) AND NEW.status IS DISTINCT FROM OLD.status
   AND EXISTS(SELECT 1 FROM enterprise_os_work_packages p
     WHERE p.owner_id=NEW.owner_id AND p.order_id=NEW.id
       AND p.state IN ('draft','ready','in_progress'))
 THEN
   RAISE EXCEPTION USING ERRCODE='23514',
      MESSAGE='CISNE_OS_WBS_PENDING',
      DETAIL='Close or cancel every outstanding work package before finalizing the service order';
 END IF;
 RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER cisne_os_wbs_terminal_guard BEFORE UPDATE OF status ON service_orders
 FOR EACH ROW EXECUTE FUNCTION cisne_wbs_os_terminal_guard();
