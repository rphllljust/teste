import test from 'node:test';
import assert from 'node:assert/strict';
import {requireIndividualStagingAction} from '../../lib/api/individual-stage-guard';
import {ApiError} from '../../lib/api/http';

test('ERP Tier1: shared staging cannot attest employee or four-eyes financial operations',()=>{
 for(const action of ['recebimento da OS','apontamento de campo','aprovação de medição','anexo de campo','ocorrência de qualidade']){
  assert.throws(()=>requireIndividualStagingAction(action,{
   RAILWAY_ENVIRONMENT_NAME:'staging',CISNE_STAGING_AUTH_MODE:'shared',
  }),e=>e instanceof ApiError&&e.status===409&&e.code==='INDIVIDUAL_AUTH_REQUIRED');
 }
});
test('ERP Tier1: personal staging is permitted through environment boundary and still requires domain RBAC',()=>{
 assert.doesNotThrow(()=>requireIndividualStagingAction('apontamento',{
  RAILWAY_ENVIRONMENT_NAME:'staging',CISNE_STAGING_AUTH_MODE:'individual',
 }));
 assert.doesNotThrow(()=>requireIndividualStagingAction('apontamento',{
  RAILWAY_ENVIRONMENT_NAME:'production',CISNE_STAGING_AUTH_MODE:'shared',
 }));
});
