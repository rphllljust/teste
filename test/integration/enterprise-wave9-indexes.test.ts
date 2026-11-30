import test,{after} from 'node:test';
import assert from 'node:assert/strict';
import {Pool} from 'pg';
import {closeDatabase} from '../../db/raw';

if(process.env.NODE_ENV!=='test'||!process.env.DATABASE_URL)throw Error('NO-GO: PostgreSQL-only indexes test');
const uri=new URL(process.env.DATABASE_URL);
if(!['localhost','127.0.0.1'].includes(uri.hostname)||
 !['/cisne_ci','/cisne_test'].includes(uri.pathname)||
 !['cisne_ci','cisne_test'].includes(uri.username))
 throw Error('NO-GO: never inspect production index catalog in tests');
const pool=new Pool({connectionString:process.env.DATABASE_URL,max:1});
after(async()=>{await closeDatabase();await pool.end()});
const indexes=[
 'erp9_crm_leads_owner_recent','erp9_crm_opportunities_owner_recent',
 'erp9_fiscal_owner_period_status_recent','erp9_finance_closes_owner_recent',
 'erp9_readiness_last_action_owner_rule','erp9_payable_postings_owner_source',
 'erp9_settlement_postings_owner_source','erp9_procurement_po_lines_owner_position',
 'erp9_procurement_receipt_line_order','erp9_project_cost_payable_owner',
 'erp9_journal_owner_date_status','erp9_approval_delegation_actor_state',
];
test('Tier 1 wave9 creates 12 safe owner-led B-tree indexes in the actual PostgreSQL catalog',async()=>{
 const result=await pool.query(
  "SELECT indexname,indexdef FROM pg_indexes WHERE schemaname=current_schema() AND indexname=ANY($1::text[])",
  [indexes]);
 assert.equal(result.rowCount,indexes.length);
 const names=new Set(result.rows.map(r=>String(r.indexname)));
 for(const name of indexes)assert.ok(names.has(name),'missing applied index '+name);
 for(const row of result.rows){
  assert.match(row.indexdef,/USING btree/);
  assert.ok(!row.indexdef.includes('UNIQUE'),'wave9 must not change transactional cardinality');
 }
 const migrations=await pool.query("SELECT count(*)::int n FROM _cisne_schema_migrations WHERE id='0054_erp_wave9_operational_indexes'");
 assert.equal(migrations.rows[0]?.n,1);
});
