import test from 'node:test';
import assert from 'node:assert/strict';
import {requireCrmReceipt} from '../lib/domain/crm-receipt.ts';

test('a matching persisted CRM receipt authorizes the success confirmation',()=>{
 const leadId='b8d2e4cf-31a8-4c77-b0d8-ec0d339a5f12';
 const command={action:'createLead',lead:{id:leadId}};
 const actual=requireCrmReceipt(command,{id:leadId,action:'createLead',state:'new',resourceType:'lead',rowVersion:1});
 assert.equal(actual.id,leadId);assert.equal(actual.rowVersion,1);
});

test('HTTP 200 without receipt is not equivalent to a committed mutation',()=>{
 const command={action:'changeStage',opportunityId:'a8cc05cc-b052-416d-a966-4f5f321055b9'};
 assert.throws(()=>requireCrmReceipt(command,undefined),/recibo transacional/);
 assert.throws(()=>requireCrmReceipt(command,{ok:true}),/corresponde/);
});

test('a reused idempotency command only accepts the originally requested object',()=>{
 const command={action:'createDraftProposal',proposalId:'73b7ce7b-8152-488a-abaa-4a405a476710'};
 for(const receipt of [
  {id:'d7b8a756-7650-41ff-8012-a4306cb6d94f',action:'createDraftProposal',state:'draft',resourceType:'proposal',rowVersion:1},
  {id:command.proposalId,action:'createLead',state:'draft',resourceType:'proposal',rowVersion:1},
  {id:command.proposalId,action:'createDraftProposal',state:'draft',resourceType:'proposal',rowVersion:0},
 ]){
  assert.throws(()=>requireCrmReceipt(command,receipt),/corresponde/);
 }
});
