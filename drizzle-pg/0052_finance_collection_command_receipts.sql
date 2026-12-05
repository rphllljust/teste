-- Wave 17: command receipts are immutable on the existing append-only collection event.
-- Nullable for historical records, so no reinterpretation/backfill of legacy actions.
-- Commands after this migration record their exact committed result for safe replays.
ALTER TABLE finance_collection_events ADD COLUMN command_result jsonb;
