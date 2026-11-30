-- Wave 11A: zero-rounding, lossless PostgreSQL int4 -> int8 widening for
-- INTERNAL posted journal lines. Existing row values and check constraints
-- remain intact. No external fiscal services, billing, AR, AP or cash changes.
ALTER TABLE journal_lines ALTER COLUMN debit TYPE bigint USING debit::bigint;
--> statement-breakpoint
ALTER TABLE journal_lines ALTER COLUMN credit TYPE bigint USING credit::bigint;
