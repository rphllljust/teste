ALTER TABLE cash_transfers
  ADD COLUMN reversal_id text,
  ADD COLUMN reversal_effective_date text,
  ADD COLUMN reversal_reference text,
  ADD COLUMN reversal_request_hash text;

-- Preserve legacy reversals with the only durable event timestamp available.
UPDATE cash_transfers
SET reversal_id = id || ':legacy-reversal',
    reversal_effective_date = (created_at::timestamptz AT TIME ZONE 'UTC')::date::text,
    reversal_reference = 'Legacy reversal (date inferred from audit timestamp)',
    reversal_request_hash = 'legacy:' || request_hash
WHERE status = 'reversed';

ALTER TABLE cash_transfers ADD CONSTRAINT cash_transfer_reversal_fields CHECK (
  (status = 'posted' AND reversal_id IS NULL AND reversal_effective_date IS NULL AND reversal_reference IS NULL AND reversal_request_hash IS NULL)
  OR (status = 'reversed' AND reversal_id IS NOT NULL AND reversal_effective_date IS NOT NULL AND reversal_reference IS NOT NULL AND reversal_request_hash IS NOT NULL)
);
CREATE UNIQUE INDEX cash_transfer_reversal_id ON cash_transfers(reversal_id);
CREATE UNIQUE INDEX cash_transfer_reversal_actor_hash ON cash_transfers(actor_id,reversal_request_hash);
CREATE INDEX cash_transfer_actor_reversal_date ON cash_transfers(actor_id,reversal_effective_date,id);
