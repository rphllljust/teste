-- Wave 10: multiple MANUAL supplier documents for one purchase order.
-- Existing immutable documents, payables, owner/supplier identity and receipt-line
-- uniqueness stay unchanged. This migration does not issue any fiscal document.
ALTER TABLE procurement_supplier_invoices
 DROP CONSTRAINT IF EXISTS procurement_supplier_invoices_order_id_key;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS erp10_supplier_documents_order_history
 ON procurement_supplier_invoices(owner_id,order_id,created_at DESC,id DESC);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS erp10_supplier_invoice_lines_order_allocation
 ON procurement_supplier_invoice_lines(order_line_id,supplier_invoice_id);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS erp10_supplier_receipts_invoice
 ON procurement_supplier_invoice_receipts(supplier_invoice_id,receipt_line_id);
