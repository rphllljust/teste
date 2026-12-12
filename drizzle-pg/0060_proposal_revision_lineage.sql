-- Canonical sales revisions form one immutable linked chain per owner.
-- NULL predecessor_id is intentionally permitted for independent initial drafts.
-- Existing documents and history are not updated or removed.
-- Fail closed if historical data violates the single-successor invariant.
CREATE UNIQUE INDEX IF NOT EXISTS "proposal_one_successor_per_owner"
 ON "proposals" ("owner_id", "predecessor_id");
