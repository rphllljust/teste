import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { closeDatabase } from '../../db/raw';
import { setTestIdentity } from '../../lib/api/test-identity.mjs';
import { POST as registerProposal } from '../../app/api/proposals/route';
import { GET as proposalDetail } from '../../app/api/proposals/[id]/route';
import { POST as changeProposal } from '../../app/api/proposals/[id]/commands/route';
import { POST as crmCommand } from '../../app/api/crm/route';

if (process.env.NODE_ENV !== 'test' || !process.env.DATABASE_URL)
  throw new Error('PROPOSAL_REVISION_NO_GO: requires disposable PostgreSQL');
const dbUrl = new URL(process.env.DATABASE_URL);
if (!['localhost','127.0.0.1'].includes(dbUrl.hostname) ||
    !['/cisne_test','/cisne_ci'].includes(dbUrl.pathname) ||
    !['cisne_test','cisne_ci'].includes(dbUrl.username))
  throw new Error('PROPOSAL_REVISION_NO_GO: no shared or production database');

const owner = randomUUID(), outsider = randomUUID();
const clientId = randomUUID(), sourceId = randomUUID(), leadId = randomUUID(), opportunityId = randomUUID();
const pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 2 });
const request = (method: 'GET' | 'POST', path: string, actor: string, payload?: unknown) =>
  setTestIdentity(new Request('http://localhost' + path, {
    method, headers: {'content-type':'application/json'},
    body: payload === undefined ? undefined : JSON.stringify(payload),
  }), actor);
const change = (id: string, actor: string, payload: object) =>
  changeProposal(request('POST','/api/proposals/'+id+'/commands',actor,payload),
    {params:Promise.resolve({id})});
const detail = (id: string, actor: string) =>
  proposalDetail(request('GET','/api/proposals/'+id,actor),{params:Promise.resolve({id})});
const crm = (payload:object) =>
  crmCommand(request('POST','/api/crm',owner,payload));
async function status(response:Response, expected:number) {
  assert.equal(response.status,expected,JSON.stringify(await response.clone().json()));
  return response.json() as Promise<Record<string,unknown>>;
}
after(async()=>{
  try {
    await pool.query('DELETE FROM crm_opportunity_proposals WHERE owner_id=$1',[owner]);
    await pool.query('DELETE FROM business_commands WHERE actor_id=$1',[owner]);
    await pool.query('DELETE FROM proposal_lines WHERE proposal_id IN(SELECT id FROM proposals WHERE owner_id=$1)',[owner]);
    await pool.query('DELETE FROM proposals WHERE owner_id=$1',[owner]);
    await pool.query('DELETE FROM crm_commands WHERE actor_id=$1',[owner]);
    await pool.query('DELETE FROM crm_opportunities WHERE owner_id=$1',[owner]);
    await pool.query('DELETE FROM crm_leads WHERE owner_id=$1',[owner]);
    await pool.query('DELETE FROM clients WHERE owner_id=$1',[owner]);
  } finally { await closeDatabase(); await pool.end(); }
});

test('rejected proposal revision creates one immutable successor, preserves CRM origin and prevents replay duplication',async()=>{
  const now=new Date().toISOString();
  await pool.query('INSERT INTO clients(id,owner_id,legal_name,status,created_at,updated_at) '+
    "VALUES($1,$2,'Cliente de revisão CI','active',$3,$3)",[clientId,owner,now]);

  await status(await crm({action:'createLead',key:randomUUID(),lead:{
    id:leadId,contactName:'Contato Revisão CI',companyName:'Empresa Revisão CI',
    contactEmail:null,source:'manual',
  }}),201);
  await status(await crm({action:'qualifyLead',key:randomUUID(),leadId,expectedVersion:1,
    outcome:'qualified',clientId}),200);
  await status(await crm({action:'createOpportunity',key:randomUUID(),opportunity:{
    id:opportunityId,leadId,title:'Origem comercial CI',amountCents:25000,
  }}),201);
  await status(await crm({action:'changeStage',key:randomUUID(),opportunityId,
    expectedVersion:1,stage:'proposal'}),200);

  const initialData={
    title:'Proposta comercial original',scope:'Escopo anterior para substituição',
    validUntil:'2099-12-31',
    lines:[{description:'Visita inicial',unit:'un',quantity:'1',unitPrice:'100,00'}],
  };
  await status(await registerProposal(request('POST','/api/proposals',owner,{
    id:sourceId,clientId,clientVersion:1,data:initialData,
  })),201);
  await pool.query('INSERT INTO crm_opportunity_proposals '+
    '(owner_id,opportunity_id,proposal_id,command_key,created_at) VALUES($1,$2,$3,$4,$5)',
    [owner,opportunityId,sourceId,randomUUID(),now]);

  await status(await change(sourceId,owner,{key:randomUUID(),version:1,command:'issue'}),200);
  await status(await change(sourceId,owner,{key:randomUUID(),version:2,command:'reject'}),200);
  const rejected=await status(await detail(sourceId,owner),200) as {
    projection:{availableCommands:Array<{id:string}>;origin:{opportunityId:string}|null};
  };
  assert.ok(rejected.projection.availableCommands.some(x=>x.id==='revision'));

  const revisionKey=randomUUID();
  const changedData={title:'Proposta comercial revisada',scope:'Escopo revisado aprovado para nova proposta',
    validUntil:'2099-12-31',
    lines:[{description:'Nova visita',unit:'un',quantity:'2',unitPrice:'125,00'}]};
  const revised={key:revisionKey,version:3,command:'revision',data:changedData};
  const result=await status(await change(sourceId,owner,revised),200);
  assert.deepEqual(result.resource,{type:'proposal',id:revisionKey,rowVersion:1});
  assert.equal(result.state,'draft');
  const replay=await status(await change(sourceId,owner,revised),200);
  assert.equal((replay.resource as {id:string}).id,revisionKey);
  assert.equal((await change(sourceId,owner,{...revised,key:randomUUID()})).status,409);
  assert.equal((await change(sourceId,owner,{...revised,data:{...changedData,title:'Mutação da mesma chave'}})).status,409);
  assert.equal((await change(sourceId,outsider,{...revised,key:randomUUID()})).status,404);
  assert.equal((await detail(revisionKey,outsider)).status,404);

  const versions=await pool.query('SELECT id,status,row_version,predecessor_id,title,total FROM proposals '+
    'WHERE id=ANY($1::text[]) ORDER BY id',[[sourceId,revisionKey]]);
  assert.equal(versions.rowCount,2);
  const old=versions.rows.find(x=>x.id===sourceId);
  const current=versions.rows.find(x=>x.id===revisionKey);
  assert.equal(old?.status,'rejected');
  assert.equal(old?.predecessor_id,null);
  assert.equal(old?.total,1000000);
  assert.equal(current?.status,'draft');
  assert.equal(current?.row_version,1);
  assert.equal(current?.predecessor_id,sourceId);
  assert.equal(current?.total,2500000);
  const oldLine=await pool.query('SELECT count(*)::int n,sum(amount)::bigint amount FROM proposal_lines WHERE proposal_id=$1',[sourceId]);
  assert.equal(oldLine.rows[0].n,1);
  assert.equal(oldLine.rows[0].amount,1000000);

  const oldDetail=await status(await detail(sourceId,owner),200) as {
    projection:{origin:{opportunityId:string}|null;related:{revisionId:string|null};availableCommands:Array<{id:string}>};
  };
  const childDetail=await status(await detail(revisionKey,owner),200) as {
    projection:{predecessorId:string|null;origin:{opportunityId:string}|null};
  };
  assert.equal(oldDetail.projection.related.revisionId,revisionKey);
  assert.equal(oldDetail.projection.availableCommands.some(x=>x.id==='revision'),false);
  assert.equal(oldDetail.projection.origin?.opportunityId,opportunityId);
  assert.equal(childDetail.projection.predecessorId,sourceId);
  assert.equal(childDetail.projection.origin?.opportunityId,opportunityId);
  const mapping=await pool.query('SELECT proposal_id FROM crm_opportunity_proposals '+
    'WHERE owner_id=$1 AND opportunity_id=$2',[owner,opportunityId]);
  assert.equal(mapping.rows[0]?.proposal_id,revisionKey);

  await status(await change(revisionKey,owner,{key:randomUUID(),version:1,command:'issue'}),200);
  await status(await change(revisionKey,owner,{key:randomUUID(),version:2,
    command:'accept',reference:'ACEITE-REVISAO-TESTE'}),200);
  assert.equal((await change(revisionKey,owner,{key:randomUUID(),version:3,
    command:'revision',data:changedData})).status,409);
  const won=await pool.query('SELECT stage FROM crm_opportunities WHERE id=$1 AND owner_id=$2',
    [opportunityId,owner]);
  assert.equal(won.rows[0]?.stage,'won');
  const audit=await pool.query('SELECT count(*)::int n FROM crm_commands '+
    "WHERE actor_id=$1 AND action='proposalRevised' AND resource_id=$2",[owner,opportunityId]);
  assert.equal(audit.rows[0]?.n,1);
});
