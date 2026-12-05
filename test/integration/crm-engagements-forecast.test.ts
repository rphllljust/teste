import test,{after} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {Pool} from 'pg';
import {closeDatabase} from '../../db/raw';
import {setTestIdentity} from '../../lib/api/test-identity.mjs';
import {GET,POST} from '../../app/api/crm/engagements/route';
if(process.env.NODE_ENV!=='test'||!process.env.DATABASE_URL)
 throw Error('CRM_PIPELINE_TEST_REQUIRES_ISOLATED_POSTGRES');
const url=new URL(process.env.DATABASE_URL);
if(!['localhost','127.0.0.1','::1'].includes(url.hostname))
 throw Error('CRM_PIPELINE_TEST_FORBIDS_SHARED_DATABASE');
const pool=new Pool({connectionString:process.env.DATABASE_URL});
after(async()=>{await pool.end();await closeDatabase();});
const actor=randomUUID(),stranger=randomUUID(),lead=randomUUID(),opportunity=randomUUID();
function request(body:unknown,who=actor){
 return setTestIdentity(new Request('http://localhost/api/crm/engagements',{
  method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body),
 }),who);
}
const read=(who:string,path='/api/crm/engagements')=>GET(setTestIdentity(
 new Request('http://localhost'+path),who));
test('CRM engagement/follow-up and forecast share owner-scoped SQL and immutable decision history',async()=>{
 const migrated=await pool.query("SELECT id FROM _cisne_schema_migrations WHERE id='0043_crm_engagements_forecast'");
 assert.equal(migrated.rowCount,1);
 const now=new Date().toISOString();
 await pool.query(`INSERT INTO crm_leads(id,owner_id,contact_name,company_name,status,created_at,updated_at)
  VALUES($1,$2,'Contato CI','Empresa CI','qualified',$3,$3)`,[lead,actor,now]);
 await pool.query(`INSERT INTO crm_opportunities(id,owner_id,lead_id,title,amount_cents,stage,created_at,updated_at)
  VALUES($1,$2,$3,'Proposta real',250000,'proposal',$4,$4)`,[opportunity,actor,lead,now]);
 const activity=randomUUID(),key=randomUUID();
 const payload={action:'createEngagement',key,engagement:{id:activity,opportunityId:opportunity,
  kind:'task',subject:'Confirmar aceite comercial',detail:'Ligar para o comprador',dueAt:'2027-01-09T12:00:00.000Z'}};
 const [a,b]=await Promise.all([POST(request(payload)),POST(request(payload))]);
 assert.deepEqual([a.status,b.status],[201,201]);
 assert.equal((await pool.query('SELECT count(*)::int n FROM crm_engagements WHERE id=$1',[activity])).rows[0].n,1);
 assert.equal((await pool.query('SELECT count(*)::int n FROM crm_pipeline_commands WHERE id=$1',[key])).rows[0].n,1);
 const forbidden=await POST(request(payload,stranger));assert.equal(forbidden.status,409);
 const foreign=await read(stranger);assert.equal(foreign.status,200);
 assert.equal(((await foreign.json()) as {items:unknown[]}).items.length,0,'foreign user sees no task');
 const wrong=await POST(request({action:'completeEngagement',key:randomUUID(),engagementId:activity,expectedVersion:1},stranger));
 assert.equal(wrong.status,404);
 const closed=await POST(request({action:'completeEngagement',key:randomUUID(),engagementId:activity,expectedVersion:1}));
 assert.equal(closed.status,200);
 const repeat=await POST(request({action:'cancelEngagement',key:randomUUID(),engagementId:activity,expectedVersion:2}));
 assert.equal(repeat.status,409);
 assert.deepEqual((await pool.query('SELECT status,row_version FROM crm_engagements WHERE id=$1',[activity])).rows[0],{status:'done',row_version:2});
 const fkey=randomUUID(),forecast={action:'setForecast',key:fkey,opportunityId:opportunity,
  expectedVersion:0,probabilityBps:3750,expectedCloseOn:'2027-02-12'};
 assert.equal((await POST(request(forecast))).status,200);
 assert.equal((await POST(request(forecast))).status,200);
 const stale=await POST(request({...forecast,key:randomUUID(),probabilityBps:9000}));
 assert.equal(stale.status,409);
 const updated=await POST(request({...forecast,key:randomUUID(),expectedVersion:1,probabilityBps:6000}));
 assert.equal(updated.status,200);
 const own=await read(actor,'/api/crm/engagements?opportunityId='+opportunity);
 assert.equal(own.status,200);const json=(await own.json()) as {items:unknown[];forecasts:Array<{probabilityBps:number;weightedAmountCents:string}>;pageInfo:{total:number}};
 assert.equal(json.items.length,1);assert.equal(json.forecasts[0].probabilityBps,6000);
 assert.equal(json.forecasts[0].weightedAmountCents,'150000.00');
 assert.equal(json.pageInfo.total,1);
 const events=await pool.query('SELECT action,request_hash FROM crm_pipeline_commands WHERE owner_id=$1 ORDER BY created_at,id',[actor]);
 assert.equal(events.rowCount,4,'one task creation, completion, forecast and revision');
 await assert.rejects(pool.query('DELETE FROM crm_pipeline_commands WHERE owner_id=$1',[actor]),/CISNE_CRM_AUDIT_IMMUTABLE/);
});
test('terminal lost opportunities reject tasks/forecasts and cannot be accessed cross-owner',async()=>{
 const lost=randomUUID(),now=new Date().toISOString();
 await pool.query(`INSERT INTO crm_opportunities(id,owner_id,lead_id,title,amount_cents,stage,created_at,updated_at)
 VALUES($1,$2,$3,'Perdida CI',1000,'lost',$4,$4)`,[lost,actor,lead,now]);
 const command={action:'createEngagement',key:randomUUID(),engagement:{id:randomUUID(),opportunityId:lost,
  kind:'call',subject:'Proposta perdida',detail:'',dueAt:null}};
 assert.equal((await POST(request(command))).status,409);
 assert.equal((await POST(request({...command,key:randomUUID()},stranger))).status,404);
 assert.equal((await POST(request({action:'setForecast',key:randomUUID(),opportunityId:lost,
  expectedVersion:0,probabilityBps:9000,expectedCloseOn:'2027-02-10'}))).status,409);
 assert.equal((await pool.query('SELECT count(*)::int n FROM crm_engagements WHERE opportunity_id=$1',[lost])).rows[0].n,0);
});
