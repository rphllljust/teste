import test,{after} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {Pool} from 'pg';
import {closeDatabase} from '../../db/raw';
import {setTestIdentity} from '../../lib/api/test-identity.mjs';
import {POST as decide} from '../../app/api/procurement/requisition-decisions/route';
import {GET as listEscalations,POST as escalate} from '../../app/api/finance/collections/escalations/route';
import {POST as supplierCommand} from '../../app/api/procurement/route';
if(process.env.NODE_ENV!=='test'||!process.env.DATABASE_URL)
 throw Error('SUPERLOTE18_FINANCE_TEST_NEEDS_DISPOSABLE_POSTGRES');
if(!['localhost','127.0.0.1','::1'].includes(new URL(process.env.DATABASE_URL).hostname))
 throw Error('SUPERLOTE18_SHARED_POSTGRES_FORBIDDEN');
const pool=new Pool({connectionString:process.env.DATABASE_URL});
after(async()=>{await pool.end();await closeDatabase();});
const owner=randomUUID(),outsider=randomUUID();
const request=(path:string,body:unknown,actor=owner)=>setTestIdentity(new Request('http://localhost'+path,{
 method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)}),actor);
test('procurement decisions have immutable motives, exact replays and no cross-owner effects',async()=>{
 const supplier=randomUUID(),now=new Date().toISOString();
 const s=await supplierCommand(request('/api/procurement',{type:'supplier',id:supplier,
  legalName:'Fornecedor decisão E18',document:'DOC-E18-'+supplier.slice(0,8),email:''}));
 assert.equal(s.status,201,JSON.stringify(await s.clone().json()));
 const accepted=randomUUID(),rejected=randomUUID(),os=randomUUID();
 await pool.query(`INSERT INTO service_orders(id,owner_id,title,client,category,description,status,created_at)
 VALUES($1,$2,'OS compras E18','Cliente','Serviços','Demanda aprovada','authorized',$3)`,[os,owner,now]);
 for(const id of [accepted,rejected])await pool.query(`INSERT INTO purchase_requisitions
 (id,owner_id,service_order_id,supplier_id,reference,justification,expected_on,requested_by)
 VALUES($1,$2,$3,$4,$5,'Justificativa de material registrada','2097-03-15',$2)`,
 [id,owner,os,supplier,'RQ-'+id.slice(0,8)]);
 const material=randomUUID();
 await pool.query(`INSERT INTO inventory_items(id,owner_id,sku,name,unit,minimum,created_at,request_hash)
 VALUES($1,$2,$3,'Material E18','un',0,$4,'e18-material')`,
 [material,owner,'MAT-'+material.slice(0,8),now]);
 await pool.query(`INSERT INTO purchase_requisition_lines
 (id,requisition_id,owner_id,item_id,quantity_milli,unit_price_scaled,position)
 VALUES($1,$2,$3,$4,1000,250000,1)`,[randomUUID(),accepted,owner,material]);
 const emptyApproval=await decide(request('/api/procurement/requisition-decisions',{
  key:randomUUID(),requisitionId:rejected,expectedVersion:1,decision:'approve',
  reason:'Tentativa de aprovar compra sem material algum'}));
 assert.equal(emptyApproval.status,409,'no approved purchase without requested items');
 const decision={key:randomUUID(),requisitionId:accepted,expectedVersion:1,
  decision:'approve',reason:'Material conferido e aprovado para execução'};
 const first=await decide(request('/api/procurement/requisition-decisions',decision));
 assert.equal(first.status,200,JSON.stringify(await first.clone().json()));
 assert.equal((await decide(request('/api/procurement/requisition-decisions',decision))).status,200);
 assert.equal((await decide(request('/api/procurement/requisition-decisions',
  {...decision,key:randomUUID()},outsider))).status,404);
 const deny={key:randomUUID(),requisitionId:rejected,expectedVersion:1,decision:'reject',
  reason:'Fornecedor não apresenta capacidade contratual'};
 assert.equal((await decide(request('/api/procurement/requisition-decisions',deny))).status,200);
 assert.deepEqual((await pool.query(`SELECT status FROM purchase_requisitions
  WHERE id=ANY($1::text[]) ORDER BY id`,[[accepted,rejected].sort()])).rows.map(x=>x.status).sort(),
 ['approved','cancelled']);
 assert.equal((await pool.query('SELECT COUNT(*)::int n FROM purchase_requisition_decisions WHERE owner_id=$1',
 [owner])).rows[0].n,2);
 await assert.rejects(pool.query('DELETE FROM purchase_requisition_decisions WHERE owner_id=$1',[owner]),
 /CISNE_SERVICE_NEED_APPEND_ONLY/);
});
test('receivable collection escalation preserves outstanding balance, versions and owner',async()=>{
 const order=randomUUID(),measurement=randomUUID(),invoice=randomUUID(),title=randomUUID(),caseId=randomUUID(),
 escalation=randomUUID(),now=new Date().toISOString();
 await pool.query(`INSERT INTO service_orders(id,owner_id,title,client,category,description,created_at)
 VALUES($1,$2,'OS cobrança E18','Cliente CI','Serviços','Fatura real de teste',$3)`,[order,owner,now]);
 await pool.query(`INSERT INTO measurements(id,order_id,description,amount,status,created_at)
 VALUES($1,$2,'Medição E18',150000,'approved',$3)`,[measurement,order,now]);
 await pool.query(`INSERT INTO invoices(id,measurement_id,order_id,amount,due_date,created_at)
 VALUES($1,$2,$3,150000,'2097-03-12',$4)`,[invoice,measurement,order,now]);
 await pool.query(`INSERT INTO receivables(id,invoice_id,amount,due_date,created_at)
 VALUES($1,$2,150000,'2097-03-12',$3)`,[title,invoice,now]);
 await pool.query(`INSERT INTO finance_collection_cases(id,actor_id,receivable_id,status,row_version,
 source_note,request_hash,correlation_id,created_at,updated_at)
 VALUES($1,$2,$3,'open',1,'Contato de cobrança pendente','e18','e18',$4,$4)`,
 [caseId,owner,title,now]);
 const opened={action:'open',key:randomUUID(),id:escalation,caseId,
  severity:'high',dueOn:'2097-03-20',reason:'Cliente não cumpriu prazo contratual'};
 const first=await escalate(request('/api/finance/collections/escalations',opened));
 assert.equal(first.status,201,JSON.stringify(await first.clone().json()));
 assert.equal((await escalate(request('/api/finance/collections/escalations',opened))).status,200);
 assert.equal((await escalate(request('/api/finance/collections/escalations',{...opened,key:randomUUID(),id:randomUUID()}))).status,409);
 assert.equal((await escalate(request('/api/finance/collections/escalations',{
  action:'resolve',key:randomUUID(),id:escalation,expectedVersion:1,resolution:'Tentativa de acesso indevida'},outsider))).status,404);
 assert.equal((await escalate(request('/api/finance/collections/escalations',{
  action:'resolve',key:randomUUID(),id:escalation,expectedVersion:1,
  resolution:'Plano de cobrança reavaliado pela equipe'}))).status,200);
 const listed=await listEscalations(setTestIdentity(new Request(
  'http://localhost/api/finance/collections/escalations?caseId='+caseId+'&page=1'),owner));
 assert.equal(listed.status,200,JSON.stringify(await listed.clone().json()));
 const page=await listed.json() as {items:Array<{id:string;status:string;caseId:string}>;pageInfo:{hasMore:boolean;total:number}};
 assert.equal(page.items.length,1);assert.equal(page.items[0].id,escalation);
 assert.equal(page.items[0].status,'resolved');assert.equal(page.items[0].caseId,caseId);
 assert.equal(page.pageInfo.total,1);assert.equal(page.pageInfo.hasMore,false);
 const stranger=await listEscalations(setTestIdentity(new Request(
  'http://localhost/api/finance/collections/escalations?caseId='+caseId),outsider));
 assert.equal((await stranger.json() as {items:unknown[]}).items.length,0);
 assert.equal((await listEscalations(setTestIdentity(new Request(
  'http://localhost/api/finance/collections/escalations?page=0'),owner))).status,400);
 assert.equal((await pool.query('SELECT amount FROM receivables WHERE id=$1',[title])).rows[0].amount,150000);
 assert.equal((await pool.query('SELECT COUNT(*)::int n FROM receivable_settlements WHERE receivable_id=$1',
 [title])).rows[0].n,0);
});
