import test from 'node:test';
import assert from 'node:assert/strict';
import {certifySignedPayableIsolation} from '../scripts/hml-rbac-positive-controls.mjs';
const id='10f91e42-d99f-4373-9357-86fef538606a';
const proof={sourceId:id,owner:{status:200,value:{projection:{identity:{id}}}},otherOwner:{status:404},employee:{status:404}};
test('a known SQL payable with a genuine authenticated owner 200 and two spoofed negative 404s is auditable',()=>{
 const result=certifySignedPayableIsolation(proof);
 assert.equal(result.positiveOwnerRead,true);
 assert.equal(result.crossOwnerDenied,true);
 assert.equal(result.employeeDenied,true);
 assert.equal(result.spoofedActorHeaderIgnored,true);
 assert.equal(result.source,'postgres_authoritative_payable');
});
test('a missing or wrong-type source cannot be counted as a tenant isolation proof',()=>{
 assert.throws(()=>certifySignedPayableIsolation({...proof,sourceId:''}),/AUTHORITATIVE_SOURCE_MISSING/);
 assert.throws(()=>certifySignedPayableIsolation({...proof,sourceId:'invoice-proof-not-a-payable'}),/AUTHORITATIVE_SOURCE_MISSING/);
 assert.throws(()=>certifySignedPayableIsolation({...proof,owner:{status:404}}),/POSITIVE_OWNER_READ_NOT_PROVEN/);
 assert.throws(()=>certifySignedPayableIsolation({...proof,owner:{status:200,value:{projection:{identity:{id:'wrong-id'}}}}}),/POSITIVE_OWNER_READ_NOT_PROVEN/);
});
test('cross-tenant, employee and forged-actor access must all stay denied',()=>{
 assert.throws(()=>certifySignedPayableIsolation({...proof,otherOwner:{status:200}}),/CROSS_OWNER_DENIAL_NOT_PROVEN/);
 assert.throws(()=>certifySignedPayableIsolation({...proof,employee:{status:200}}),/EMPLOYEE_DENIAL_NOT_PROVEN/);
 assert.throws(()=>certifySignedPayableIsolation({...proof,employee:{status:403}}),/EMPLOYEE_DENIAL_NOT_PROVEN/);
});
test('verification output never exposes business document identifiers or any login values',()=>{
 const result=certifySignedPayableIsolation(proof);
 assert.ok(!JSON.stringify(result).includes(id));
 assert.ok(!JSON.stringify(result).includes('passphrase'));
});
