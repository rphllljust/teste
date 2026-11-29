import type {QueryResult} from 'pg';

/** Immutable evidence of the actual ERP proposal (not a separate CRM price estimate).
 * Invoke inside the same PostgreSQL transaction and AFTER replacing proposal_lines. */
export async function captureCanonicalCrmProposalVersion(
 query:(sql:string,params?:unknown[])=>Promise<QueryResult>,
 ownerId:string,proposalId:string,actorId:string,
):Promise<boolean>{
 const result=await query(
  "INSERT INTO crm_canonical_proposal_versions(id,owner_id,proposal_id,proposal_row_version,state,snapshot,total_scaled,captured_by) "+
  "SELECT gen_random_uuid()::text,p.owner_id,p.id,p.row_version,p.status, "+
  "jsonb_build_object('title',p.title,'scope',p.scope,'validUntil',p.valid_until,'status',p.status, "+
  "'rowVersion',p.row_version,'totalScaled',p.total::text, "+
  "'lines',COALESCE((SELECT jsonb_agg(jsonb_build_object('id',pl.id,'position',pl.position,'description',pl.description, "+
  "'unit',pl.unit,'quantity',pl.quantity::text,'unitPrice',pl.unit_price::text,'amount',pl.amount::text) "+
  "ORDER BY pl.position,pl.id) FROM proposal_lines pl WHERE pl.proposal_id=p.id),'[]'::jsonb)), "+
  "p.total,$3 FROM proposals p "+
  "WHERE p.id=$1 AND p.owner_id=$2 AND EXISTS(SELECT 1 FROM crm_opportunity_proposals cp "+
  "WHERE cp.owner_id=p.owner_id AND cp.proposal_id=p.id) "+
  "ON CONFLICT(owner_id,proposal_id,proposal_row_version) DO NOTHING RETURNING id",
  [proposalId,ownerId,actorId],
 );
 return result.rowCount===1;
}
