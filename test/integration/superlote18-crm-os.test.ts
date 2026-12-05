import test,{after} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {Pool} from 'pg';
import {closeDatabase} from '../../db/raw';
import {setTestIdentity} from '../../lib/api/test-identity.mjs';
import {GET as activityList,POST as activityPlan} from '../../app/api/crm/activity-plans/route';
import {GET as gateList,POST as gateCommand} from '../../app/api/operation/planning-gates/route';
if(process.env.NODE_ENV!=='test'||!process.env.DATABASE_URL)
 throw Error('SUPERLOTE18_REQUIRES_DISPOSABLE_POSTGRES');
if(!['localhost','127.0.0.1','::1'].includes(new URL(process.env.DATABASE_URL).hostname))
 throw Error('SUPERLOTE18_SHARED_DATABASE_FORBIDDEN');
const pool=new Pool({connectionString:process.env.DATABASE_URL});
after(async()=>{await pool.end();await closeDatabase();});
const owner=randomUUID(),other=randomUUID();
const request=(path:string,body:unknown,actor=owner)=>setTestIdentity(new Request('http://localhost'+path,{
 method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)}),actor);
test('CRM follow-up plan persists urgency, version, owner and exact replay',async()=>{
 assert.equal((await pool.query("SELECT id FROM _cisne_schema_migrations WHERE id='0053_superlote18_domain_events'")).rowCount,1);
 const lead=randomUUID(),opp=randomUUID(),activity=randomUUID(),now=new Date().toISOString();
 await pool.query(`INSERT INTO crm_leads(id,owner_id,contact_name,company_name,status,created_at,updated_at)
 VALUES($1,$2,'Contato E18','Empresa E18','qualified',$3,$3)`,[lead,owner,now]);
 await pool.query(`INSERT INTO crm_opportunities(id,owner_id,lead_id,title,amount_cents,stage,created_at,updated_at)
 VALUES($1,$2,$3,'Oportunidade E18',100000,'proposal',$4,$4)`,[opp,owner,lead,now]);
 await pool.query(`INSERT INTO crm_engagements(id,owner_id,opportunity_id,kind,subject,due_at,created_at,updated_at)
 VALUES($1,$2,$3,'task','Reunião comercial amanhã',$4,$5,$5)`,
 [activity,owner,opp,'2027-01-05T12:00:00Z',now]);
 const first={key:randomUUID(),engagementId:activity,expectedVersion:0,
  priority:'urgent',followupAt:'2027-01-04T12:00:00Z',note:'Agendar retorno com contratante'};
 const a=await activityPlan(request('/api/crm/activity-plans',first));
 assert.equal(a.status,200,JSON.stringify(await a.clone().json()));
 assert.equal((await activityPlan(request('/api/crm/activity-plans',first))).status,200);
 const stale=await activityPlan(request('/api/crm/activity-plans',{...first,key:randomUUID()}));
 assert.equal(stale.status,409);
 const outsider=await activityPlan(request('/api/crm/activity-plans',{...first,key:randomUUID()},other));
 assert.equal(outsider.status,404);
 const revised=await activityPlan(request('/api/crm/activity-plans',{
  ...first,key:randomUUID(),expectedVersion:1,priority:'high',note:'Retorno comercial reagendado'}));
 assert.equal(revised.status,200);
 const list=await activityList(setTestIdentity(new Request('http://localhost/api/crm/activity-plans'),owner));
 const data=await list.json() as {items:Array<{planVersion:number;priority:string}>};
 assert.equal(data.items.find(x=>x.planVersion===2)?.priority,'high');
 const scoped=await activityList(setTestIdentity(new Request(
  'http://localhost/api/crm/activity-plans?engagementIds='+activity),owner));
 assert.equal(scoped.status,200);
 const scopedData=await scoped.json() as {items:Array<{engagementId:string;priority:string;planVersion:number}>};
 assert.equal(scopedData.items.length,1);
 assert.equal(scopedData.items[0].engagementId,activity);
 assert.equal(scopedData.items[0].priority,'high');
 assert.equal(scopedData.items[0].planVersion,2);
 const malformed=await activityList(setTestIdentity(new Request(
  'http://localhost/api/crm/activity-plans?engagementIds='+activity+','+activity),owner));
 assert.equal(malformed.status,400);
 const overdue=await activityList(setTestIdentity(new Request(
  'http://localhost/api/crm/activity-plans?state=overdue'),owner));
 assert.equal(overdue.status,200,'status filter needs joined activity plan in count query');
 const outsiderScoped=await activityList(setTestIdentity(new Request(
  'http://localhost/api/crm/activity-plans?engagementIds='+activity),other));
 assert.equal(((await outsiderScoped.json()) as {items:unknown[]}).items.length,0);
 const hidden=await activityList(setTestIdentity(new Request('http://localhost/api/crm/activity-plans'),other));
 assert.equal(((await hidden.json()) as {items:unknown[]}).items.length,0);
 assert.equal((await pool.query('SELECT COUNT(*)::int n FROM crm_activity_plan_events WHERE engagement_id=$1',
  [activity])).rows[0].n,2);
 await assert.rejects(pool.query('DELETE FROM crm_activity_plan_events WHERE engagement_id=$1',[activity]),
  /CISNE_SERVICE_NEED_APPEND_ONLY/);
});
test('OS release gate blocks execution while draft; allows execution only after ready WBS approval',async()=>{
 const order=randomUUID(),step=randomUUID(),now=new Date().toISOString();
 await pool.query(`INSERT INTO service_orders(id,owner_id,title,client,category,description,status,created_at)
 VALUES($1,$2,'OS E18 Plano','Cliente E18','Serviços','Execução com etapas','authorized',$3)`,
 [order,owner,now]);
 await pool.query(`INSERT INTO enterprise_os_work_packages
 (id,owner_id,order_id,reference,title,description,category,state,planned_start_on,
 planned_end_on,created_at,updated_at)
 VALUES($1,$2,$3,'WBS-E18','Etapa liberável','Atividade conforme planejamento',
 'labor','ready','2097-01-01','2097-01-05',$4,$4)`,[step,owner,order,now]);
 const prepare={action:'prepare',key:randomUUID(),orderId:order,note:'Plano autorizado para avaliação'};
 const made=await gateCommand(request('/api/operation/planning-gates',prepare));
 assert.equal(made.status,200,JSON.stringify(await made.clone().json()));
 assert.equal((await gateCommand(request('/api/operation/planning-gates',prepare))).status,200);
 await assert.rejects(pool.query("UPDATE service_orders SET status='executing' WHERE id=$1",[order]),/CISNE18_OS_NOT_RELEASED/);
 assert.equal((await gateCommand(request('/api/operation/planning-gates',{
  action:'release',key:randomUUID(),orderId:order,expectedVersion:1,note:'Pronto para início da execução'},other))).status,404);
 const released=await gateCommand(request('/api/operation/planning-gates',{
  action:'release',key:randomUUID(),orderId:order,expectedVersion:1,note:'Todas as etapas estão prontas'}));
 assert.equal(released.status,200,JSON.stringify(await released.clone().json()));
 const list=await gateList(setTestIdentity(new Request('http://localhost/api/operation/planning-gates'),owner));
 assert.equal(((await list.json()) as {items:Array<{state:string}>}).items[0].state,'released');
 await pool.query("UPDATE service_orders SET status='executing' WHERE id=$1",[order]);
 assert.equal((await pool.query('SELECT status FROM service_orders WHERE id=$1',[order])).rows[0].status,'executing');
 assert.equal((await pool.query('SELECT COUNT(*)::int n FROM enterprise_os_execution_gate_events WHERE order_id=$1',
 [order])).rows[0].n,2);
});
