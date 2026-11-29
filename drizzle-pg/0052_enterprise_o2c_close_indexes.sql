-- Superlote ERP Tier1 wave5: additive owner-scoped query acceleration.
-- No business data backfill, no index rename, no production rollback surprises.
CREATE INDEX IF NOT EXISTS erp_o2c_orders_owner_created
 ON service_orders(owner_id,created_at DESC,id DESC);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS erp_o2c_measurements_order_state
 ON measurements(order_id,status,id);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS erp_o2c_invoices_order_measurement
 ON invoices(order_id,measurement_id,id);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS erp_o2c_receivables_invoice
 ON receivables(invoice_id,id);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS erp_o2c_settlements_receivable_kind_date
 ON receivable_settlements(receivable_id,kind,effective_date,id);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS erp_bank_reconciliation_receipt_active
 ON bank_reconciliation_events(receipt_id,kind,reverses_id)
 WHERE receipt_id IS NOT NULL;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS erp_bank_reconciliation_payment_active
 ON bank_reconciliation_events(payment_id,kind,reverses_id)
 WHERE payment_id IS NOT NULL;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS erp_bank_reconciliation_undo
 ON bank_reconciliation_events(reverses_id)
 WHERE reverses_id IS NOT NULL;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS erp_bank_statement_line_posting_date
 ON bank_statement_lines(statement_id,booked_date,id);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS erp_payable_payments_actor_kind_date
 ON payable_payments(actor_id,kind,effective_date,id);
