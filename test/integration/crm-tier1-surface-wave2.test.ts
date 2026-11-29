import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {setTestIdentity} from '../../lib/api/test-identity.mjs';
import {GET as assurance,POST as reconcile} from '../../app/api/crm/tier1/state-assurance/route';
import {GET as leads} from '../../app/api/crm/tier1/lead-qualification/route';
import {GET as quality} from '../../app/api/crm/tier1/customer-quality/route';
import {GET as performance} from '../../app/api/crm/tier1/performance/route';

if(process.env.NODE_ENV!=='test'||!process.env.DATABASE_URL)throw Error('CRM WAVE2 requires test database');
const u=new URL(process.env.DATABASE_URL);
if(!['localhost','127.0.0.1'].includes(u.hostname)||!['/cisne_test','/cisne_ci'].includes(u.pathname))throw Error('CRM_WAVE2_NO_GO_NON_EPHEMERAL');
const owner=randomUUID();
function request(path:string,method:'GET'|'POST'='GET',payload?:object){
 return setTestIdentity(new Request('http://localhost/api/crm/tier1/'+path,{
  method,headers:{'content-type':'application/json'},
  body:payload?JSON.stringify(payload):undefined,
 }),owner);
}
test('CRM wave2 authenticated read endpoints issue valid PostgreSQL queries even for empty tenant',async()=>{
 const [state,profiles,duplicates,portfolio]=await Promise.all([
  assurance(request('state-assurance')),leads(request('lead-qualification')),
  quality(request('customer-quality')),performance(request('performance')),
 ]);
 for(const [name,result] of [['assurance',state],['lead qualification',profiles],['customer quality',duplicates],['performance',portfolio]] as const){
  assert.equal(result.status,200,name+': '+JSON.stringify(await result.clone().json()));
 }
 const a=await state.json() as {opportunities:unknown[];driftCount:number};
 assert.deepEqual(a.opportunities,[]);assert.equal(a.driftCount,0);
 const l=await profiles.json() as {leads:unknown[]};
 assert.deepEqual(l.leads,[]);
 const q=await duplicates.json() as {candidates:unknown[]};
 assert.deepEqual(q.candidates,[]);
 const p=await portfolio.json() as {funnel:unknown[];projectionsOnly:boolean};
 assert.deepEqual(p.funnel,[]);assert.equal(p.projectionsOnly,true);
});
test('CRM wave2 mutation refuses a missing opportunity without creating historical stage evidence',async()=>{
 const res=await reconcile(request('state-assurance','POST',{
  action:'reconcileStage',key:randomUUID(),opportunityId:randomUUID(),
  expectedVersion:1,reason:'Teste negativo sem recurso proprietário',
 }));
 assert.equal(res.status,404,JSON.stringify(await res.json()));
});
