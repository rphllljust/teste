/**
 * Serialize first-writer idempotency checks across concurrent PostgreSQL
 * transactions. SELECT ... FOR UPDATE cannot lock a row that does not exist.
 *
 * Namespace separates unrelated command tables. The advisory lock is
 * transaction-scoped (automatically released on COMMIT/ROLLBACK), not session-
 * scoped. Hash collisions only over-serialize unrelated commands.
 *
 * All writers of the same command namespace must acquire this lock before
 * reading the receipt. This is defense in depth alongside UNIQUE constraints.
 */
export async function lockIdempotencyKey(
 query: (sql:string,params?:unknown[])=>Promise<unknown>,
 namespace:'order_events'|'business_commands',
 key:string,
):Promise<void>{
 if(!/^[0-9a-f]{8}-[0-9a-f-]{27,}$/i.test(key))
  throw new Error('Invalid idempotency key');
 await query('SELECT pg_advisory_xact_lock(hashtextextended($1::text, 0))',[namespace+':'+key.toLowerCase()]);
}
