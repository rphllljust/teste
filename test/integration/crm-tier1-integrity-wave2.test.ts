import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {Pool} from 'pg';
import {captureCanonicalCrmProposalVersion} from '../../lib/application/crm-canonical-versions';

if(process.env.NODE_ENV!=='test'||!process.env.DATABASE_URL)
 throw Error('CRM governance integration requires NODE_ENV=test and disposable PostgreSQL');
const u=new URL(process.env.DATABASE_URL);
if(!['localhost','127.0.0.1'].includes(u.hostname)||!['/cisne_test','/cisne_ci'].includes(u.pathname))
 throw Error('CRM_WAVE2_NO_GO_NON_DISPOSABLE_DATABASE');

test('CRM wave2: accepted proposal advances pipeline, loss is guarded, active contract closes sale and canonical versions are immutable',async()=>{
 const pool=new Pool({connectionString:process.env.DATABASE_URL,max:1});
 const q=await pool.connect();
 const id=()=>randomUUID(),owner=id(),customer=id(),lead=id(),opp=id(),proposal=id(),po=id(),contract=id(),order=id(),measurement=id(),invoice=id();
 const now=new Date().toISOString();
 try{
  await q.query('BEGIN');
  const relation=await q.query("SELECT to_regclass('crm_stage_events') IS NOT NULL AS stage,to_regclass('crm_canonical_proposal_versions') IS NOT NULL AS revisions");
  assert.equal(relation.rows[0].stage,true);
  assert.equal(relation.rows[0].revisions,true);
  await q.query("INSERT INTO clients(id,owner_id,legal_name,status,created_at,updated_at) VALUES($1,$2,'Cliente exclusivamente sintético','active',$3,$3)",[customer,owner,now]);
  await q.query("INSERT INTO crm_leads(id,owner_id,contact_name,company_name,source,status,client_id,created_at,updated_at) VALUES($1,$2,'Pessoa de Teste','Organização Sintética','manual','qualified',$3,$4,$4)",[lead,owner,customer,now]);
  await q.query("INSERT INTO crm_opportunities(id,owner_id,lead_id,client_id,title,amount_cents,stage,created_at,updated_at) VALUES($1,$2,$3,$4,'Cenário de governança',125000,'proposal',$5,$5)",[opp,owner,lead,customer,now]);
  await q.query("INSERT INTO proposals(id,owner_id,client_id,title,scope,valid_until,status,total,created_at,updated_at) VALUES($1,$2,$3,'Proposta sintética','Integração controlada','2027-12-31','draft',12500000,$4,$4)",[proposal,owner,customer,now]);
  await q.query('INSERT INTO proposal_lines(id,proposal_id,position,description,unit,quantity,unit_price,amount) VALUES($1,$2,1,$3,$4,1000000,12500000,12500000)',[id(),proposal,'Serviço fictício','unidade']);
  await q.query('INSERT INTO crm_opportunity_proposals(owner_id,opportunity_id,proposal_id,command_key,created_at) VALUES($1,$2,$3,$4,$5)',[owner,opp,proposal,id(),now]);

  const captured=await captureCanonicalCrmProposalVersion((sql,params)=>q.query(sql,params),owner,proposal,owner);
  assert.equal(captured,true);
  assert.equal(await captureCanonicalCrmProposalVersion((sql,params)=>q.query(sql,params),owner,proposal,owner),false,'same version is idempotent');
  const v=await q.query('SELECT snapshot,total_scaled FROM crm_canonical_proposal_versions WHERE owner_id=$1 AND proposal_id=$2',[owner,proposal]);
  assert.equal(v.rows.length,1);
  assert.equal(v.rows[0].snapshot.lines.length,1);
  assert.equal(String(v.rows[0].total_scaled),'12500000');

  await q.query("UPDATE proposals SET status='accepted',row_version=row_version+1 WHERE id=$1",[proposal]);
  const stage1=await q.query('SELECT stage,row_version FROM crm_opportunities WHERE id=$1',[opp]);
  assert.equal(stage1.rows[0].stage,'negotiation');
  assert.equal(stage1.rows[0].row_version,2);
  await q.query('SAVEPOINT invalid_loss');
  await assert.rejects(()=>q.query("UPDATE crm_opportunities SET stage='lost' WHERE id=$1",[opp]),/CISNE_CRM_DOWNSTREAM_CONFLICT/);
  await q.query('ROLLBACK TO SAVEPOINT invalid_loss');
  await q.query("INSERT INTO purchase_orders(id,owner_id,client_id,proposal_id,reference,received_date,status,created_at,updated_at) VALUES($1,$2,$3,$4,'CI-PO-1','2026-11-28','registered',$5,$5)",[po,owner,customer,proposal,now]);
  await q.query("INSERT INTO contracts(id,owner_id,client_id,proposal_id,purchase_order_id,reference,scope,starts_on,status,created_at,updated_at) VALUES($1,$2,$3,$4,$5,'CI-CONTRACT-1','Escopo de teste','2026-11-28','draft',$6,$6)",[contract,owner,customer,proposal,po,now]);
  await q.query("UPDATE contracts SET status='active' WHERE id=$1",[contract]);
  const won=await q.query('SELECT stage,row_version FROM crm_opportunities WHERE id=$1',[opp]);
  assert.equal(won.rows[0].stage,'won');
  assert.equal(won.rows[0].row_version,3);
  await q.query("INSERT INTO service_orders(id,owner_id,client_id,contract_id,title,client,category,description,status,created_at) VALUES($1,$2,$3,$4,'OS fictícia','Empresa UAT','maintenance','Teste de sincronização','completed',$5)",[order,owner,customer,contract,now]);
  await q.query("INSERT INTO measurements(id,order_id,description,amount,status,created_at) VALUES($1,$2,'Medição fictícia',12500000,'approved',$3)",[measurement,order,now]);
  await q.query("INSERT INTO invoices(id,order_id,measurement_id,amount,due_date,created_at) VALUES($1,$2,$3,12500000,'2027-01-15',$4)",[invoice,order,measurement,now]);
  const latest=await q.query('SELECT stage,row_version FROM crm_opportunities WHERE id=$1',[opp]);
  assert.equal(latest.rows[0].stage,'won');
  assert.equal(latest.rows[0].row_version,3,'further downstream documents do not duplicate transition');
  const evidence=await q.query("SELECT origin_table,prior_stage,next_stage FROM crm_stage_events WHERE owner_id=$1 AND opportunity_id=$2 ORDER BY recorded_at,id",[owner,opp]);
  assert.equal(evidence.rows.length,2);
  assert.ok(evidence.rows.some(x=>x.origin_table==='proposals'&&x.next_stage==='negotiation'));
  assert.ok(evidence.rows.some(x=>x.origin_table==='contracts'&&x.next_stage==='won'));
  await q.query('SAVEPOINT immutable_history');
  await assert.rejects(()=>q.query('DELETE FROM crm_stage_events WHERE owner_id=$1',[owner]),/CISNE_CRM_STAGE_EVENT_IMMUTABLE/);
  await q.query('ROLLBACK TO SAVEPOINT immutable_history');
  await q.query('SAVEPOINT immutable_version');
  await assert.rejects(()=>q.query('UPDATE crm_canonical_proposal_versions SET state=$1 WHERE proposal_id=$2',['tampered',proposal]),/CISNE_CRM_CANONICAL_VERSION_IMMUTABLE/);
  await q.query('ROLLBACK TO SAVEPOINT immutable_version');
  // No real customers, account, bank, or financial close are touched by this test.
 }finally{await q.query('ROLLBACK').catch(()=>{});q.release();await pool.end();}
});
