import {databasePool} from '../../../../db/raw';
import {failure,requestContext,respond,type RequestContext} from '../../../../lib/api/http';
import type {PoolClient} from 'pg';
export const dynamic='force-dynamic';

const fields=[
 {table:'proposals',column:'total',scope:'commercial',
  sql:'SELECT COALESCE(MAX(ABS(total::numeric)),0)::text AS max FROM proposals WHERE owner_id=$1'},
 {table:'proposal_lines',column:'amount',scope:'commercial',
  sql:'SELECT COALESCE(MAX(ABS(l.amount::numeric)),0)::text AS max FROM proposal_lines l JOIN proposals p ON p.id=l.proposal_id WHERE p.owner_id=$1'},
 {table:'invoices',column:'amount',scope:'finance',
  sql:'SELECT COALESCE(MAX(ABS(i.amount::numeric)),0)::text AS max FROM invoices i JOIN service_orders o ON o.id=i.order_id WHERE o.owner_id=$1'},
 {table:'receivables',column:'amount',scope:'finance',
  sql:'SELECT COALESCE(MAX(ABS(r.amount::numeric)),0)::text AS max FROM receivables r JOIN invoices i ON i.id=r.invoice_id JOIN service_orders o ON o.id=i.order_id WHERE o.owner_id=$1'},
 {table:'payables',column:'amount',scope:'procurement',
  sql:'SELECT COALESCE(MAX(ABS(amount::numeric)),0)::text AS max FROM payables WHERE actor_id=$1'},
 {table:'supplier_purchase_orders',column:'total',scope:'procurement',
  sql:'SELECT COALESCE(MAX(ABS(total::numeric)),0)::text AS max FROM supplier_purchase_orders WHERE owner_id=$1'},
 {table:'procurement_supplier_invoices',column:'amount',scope:'procurement',
  sql:'SELECT COALESCE(MAX(ABS(amount::numeric)),0)::text AS max FROM procurement_supplier_invoices WHERE owner_id=$1'},
 {table:'journal_lines',column:'debit',scope:'accounting',
  sql:'SELECT COALESCE(MAX(ABS(l.debit::numeric)),0)::text AS max FROM journal_lines l JOIN journal_entries j ON j.id=l.entry_id WHERE j.actor_id=$1'},
 {table:'journal_lines',column:'credit',scope:'accounting',
  sql:'SELECT COALESCE(MAX(ABS(l.credit::numeric)),0)::text AS max FROM journal_lines l JOIN journal_entries j ON j.id=l.entry_id WHERE j.actor_id=$1'},
] as const;
const max32=2147483647n;
const near32=(max32*9n)/10n;

/** Financial schema capacity can be objectively measured, never guessed.
 * This endpoint is read-only and does not widen columns or backfill postings.
 */
export async function GET(request:Request){
 let context:RequestContext|undefined,client:PoolClient|undefined;
 try{
  context=requestContext(request);
  client=await databasePool().connect();
  await client.query('BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');
  const schema=await client.query(
   "SELECT table_name,column_name,data_type,numeric_precision FROM information_schema.columns "+
   "WHERE table_schema='public' AND table_name=ANY($1::text[])",
   [[...new Set(fields.map(f=>f.table))]]);
  const catalog=new Map(schema.rows.map(row=>[String(row.table_name)+'.'+String(row.column_name),row] as const));
  const rows=[];
  for(const field of fields){
   const key=field.table+'.'+field.column;
   const col=catalog.get(key);
   // If a required column is absent, block rather than report a fictitious
   // healthy zero balance. Only run SQL against verified columns.
   const sample=col?(await client.query(field.sql,[context.actorId])).rows[0]:undefined;
   const maxScaled=String(sample?.max??'0');
   const datatype=String(col?.data_type??'missing');
   const supported=['bigint','numeric','decimal'].includes(datatype);
   const capHit=BigInt(maxScaled)>=near32;
   rows.push({column:key,domain:field.scope,dataType:datatype,
    numericPrecision:col?.numeric_precision??null,maxObservedScaled:maxScaled,
    safeFor64Bit: supported,nearInteger32Limit:capHit,
    status:datatype==='missing'?'MISSING_SCHEMA':
     !supported?'MIGRATION_REQUIRED':capHit?'HIGH_VALUE_REVIEW':'SCHEMA_READY'});
  }
  await client.query('COMMIT');
  const blockers=rows.filter(r=>!r.safeFor64Bit).map(r=>r.column);
  return respond({
   status:blockers.length?'NOT_READY':'SCHEMA_CAPACITY_READY',
   enterpriseMonetaryReady:blockers.length===0,
   checkedColumns:rows.length,blockers,columns:rows,
   integer32MaxScaled:max32.toString(),integer32NearCapScaled:near32.toString(),
   externalReconciliationVerified:false,
   policy:'Leitura estrita de catálogo e valores por titular; capacidade de coluna não comprova APIs, contratos, relatórios ou fechamento de ponta a ponta. Nenhuma migração é executada.',
   checkedAt:new Date().toISOString()
  },context);
 }catch(error){
  if(client)try{await client.query('ROLLBACK')}catch{/* keep original error */}
  return failure(error,context);
 }finally{client?.release()}
}
