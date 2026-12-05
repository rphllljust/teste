-- P0 money capacity: widening only, preserves existing scaled integer units verbatim.
-- No data multiplication, division, rewrite of historical migrations or destructive DROP.
-- Preflight and restore verification are mandatory before applying to a persistent DB.
-- Run first against disposable PostgreSQL and an isolated restore copy.
SET LOCAL lock_timeout = '5s';
--> statement-breakpoint
SET LOCAL statement_timeout = '120s';
--> statement-breakpoint
ALTER TABLE "measurements"
  ALTER COLUMN "amount" TYPE bigint USING "amount"::bigint;
--> statement-breakpoint
ALTER TABLE "invoices"
  ALTER COLUMN "amount" TYPE bigint USING "amount"::bigint;
--> statement-breakpoint
ALTER TABLE "receivables"
  ALTER COLUMN "amount" TYPE bigint USING "amount"::bigint;
--> statement-breakpoint
ALTER TABLE "receivable_settlements"
  ALTER COLUMN "amount" TYPE bigint USING "amount"::bigint;
--> statement-breakpoint
ALTER TABLE "payables"
  ALTER COLUMN "amount" TYPE bigint USING "amount"::bigint;
--> statement-breakpoint
ALTER TABLE "payable_payments"
  ALTER COLUMN "amount" TYPE bigint USING "amount"::bigint;
--> statement-breakpoint
ALTER TABLE "bank_statements"
  ALTER COLUMN "opening_balance" TYPE bigint USING "opening_balance"::bigint,
  ALTER COLUMN "closing_balance" TYPE bigint USING "closing_balance"::bigint;
--> statement-breakpoint
ALTER TABLE "bank_statement_lines"
  ALTER COLUMN "amount" TYPE bigint USING "amount"::bigint;
--> statement-breakpoint
ALTER TABLE "journal_lines"
  ALTER COLUMN "debit" TYPE bigint USING "debit"::bigint,
  ALTER COLUMN "credit" TYPE bigint USING "credit"::bigint;
--> statement-breakpoint
ALTER TABLE "professionals"
  ALTER COLUMN "hourly_cost" TYPE bigint USING "hourly_cost"::bigint;
--> statement-breakpoint
ALTER TABLE "assets"
  ALTER COLUMN "hourly_cost" TYPE bigint USING "hourly_cost"::bigint;
--> statement-breakpoint
ALTER TABLE "cash_transfers"
  ALTER COLUMN "amount" TYPE bigint USING "amount"::bigint;
--> statement-breakpoint
ALTER TABLE "proposals"
  ALTER COLUMN "total" TYPE bigint USING "total"::bigint;
--> statement-breakpoint
ALTER TABLE "proposal_lines"
  ALTER COLUMN "unit_price" TYPE bigint USING "unit_price"::bigint,
  ALTER COLUMN "amount" TYPE bigint USING "amount"::bigint;
--> statement-breakpoint
ALTER TABLE "supplier_purchase_orders"
  ALTER COLUMN "unit_price" TYPE bigint USING "unit_price"::bigint,
  ALTER COLUMN "total" TYPE bigint USING "total"::bigint,
  ALTER COLUMN "freight" TYPE bigint USING "freight"::bigint,
  ALTER COLUMN "additional_costs" TYPE bigint USING "additional_costs"::bigint;
--> statement-breakpoint
ALTER TABLE "supplier_purchase_order_lines"
  ALTER COLUMN "unit_price" TYPE bigint USING "unit_price"::bigint,
  ALTER COLUMN "discount" TYPE bigint USING "discount"::bigint,
  ALTER COLUMN "tax" TYPE bigint USING "tax"::bigint,
  ALTER COLUMN "subtotal" TYPE bigint USING "subtotal"::bigint;
--> statement-breakpoint
ALTER TABLE "accounting_invoice_links"
  ALTER COLUMN "amount" TYPE bigint USING "amount"::bigint;
--> statement-breakpoint
ALTER TABLE "accounting_settlement_links"
  ALTER COLUMN "amount" TYPE bigint USING "amount"::bigint;
--> statement-breakpoint
ALTER TABLE "accounting_payable_links"
  ALTER COLUMN "amount" TYPE bigint USING "amount"::bigint;
--> statement-breakpoint
ALTER TABLE "accounting_payable_payment_links"
  ALTER COLUMN "amount" TYPE bigint USING "amount"::bigint;
--> statement-breakpoint
ALTER TABLE "procurement_supplier_invoices"
  ALTER COLUMN "amount" TYPE bigint USING "amount"::bigint;
--> statement-breakpoint
ALTER TABLE "procurement_supplier_invoice_lines"
  ALTER COLUMN "unit_price" TYPE bigint USING "unit_price"::bigint,
  ALTER COLUMN "subtotal" TYPE bigint USING "subtotal"::bigint;
--> statement-breakpoint
ALTER TABLE "enterprise_project_cost_allocations"
  ALTER COLUMN "amount" TYPE bigint USING "amount"::bigint;
--> statement-breakpoint
