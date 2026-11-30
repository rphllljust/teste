-- CISNE Superlote 9: additive B-tree indexes for owner-scoped Tier 1 workflows.
-- Changes only indexes, never account balances, statuses, sources or historic documents.
-- The migrator runs migrations transactionally in PostgreSQL under advisory lock.
-- Leading-wildcard ILIKE remains a separate pg_trgm/backfill capacity decision.

CREATE INDEX IF NOT EXISTS erp9_crm_leads_owner_recent
 ON crm_leads(owner_id,created_at DESC,id DESC);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS erp9_crm_opportunities_owner_recent
 ON crm_opportunities(owner_id,created_at DESC,id DESC);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS erp9_fiscal_owner_period_status_recent
 ON fiscal_documents(actor_id,period,status,issued_on DESC,id DESC);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS erp9_finance_closes_owner_recent
 ON finance_period_closes(actor_id,period_end DESC,id DESC);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS erp9_readiness_last_action_owner_rule
 ON erp_readiness_actions(owner_id,rule_code,created_at DESC,id DESC);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS erp9_payable_postings_owner_source
 ON accounting_payable_payment_links(payment_id,actor_id);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS erp9_settlement_postings_owner_source
 ON accounting_settlement_links(settlement_id,actor_id);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS erp9_procurement_po_lines_owner_position
 ON supplier_purchase_order_lines(order_id,owner_id,position,id);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS erp9_procurement_receipt_line_order
 ON procurement_receipt_lines(order_line_id,receipt_id);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS erp9_project_cost_payable_owner
 ON enterprise_project_cost_allocations(payable_id,actor_id);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS erp9_journal_owner_date_status
 ON journal_entries(actor_id,effective_date,status,id);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS erp9_approval_delegation_actor_state
 ON crm_approval_delegations(owner_id,reviewer_actor_id,active);
