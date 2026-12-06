import test from 'node:test';
import assert from 'node:assert/strict';
import { CRM_RELATIONSHIP_FIELDS,canonicalCrmRelationshipSnapshot,digestCrmRelationshipSnapshot } from '../lib/integrations/nextcrm/crm-profile-mirror';

test('NextCRM owns only an allowlisted relationship profile; ERP legal/OS fields never mirrored',()=>{
  const input={
    name:'Legal name belongs to CISNE ERP',vat:'LEGALLY-PROTECTED',
    email:'crm@example.invalid',officePhone:'555-01',
    description:'CRM relationship',
    status:'cancelled',type:'Customer',companyId:'FOREIGN',
    erpOwnerId:'untrusted',serviceOrderStatus:'completed',
  };
  const snapshot=canonicalCrmRelationshipSnapshot(input as never);
  assert.deepEqual(Object.keys(snapshot),[...CRM_RELATIONSHIP_FIELDS]);
  assert.equal(snapshot.email,'crm@example.invalid');
  assert.equal(snapshot.description,'CRM relationship');
  for(const key of ['name','vat','companyId','status','type','erpOwnerId','serviceOrderStatus']){
    assert.equal(Object.hasOwn(snapshot,key),false);
  }
  const other=canonicalCrmRelationshipSnapshot({
    ...input,name:'Changed outside the CRM relationship',vat:'NEW-TAX-ID',
  } as never);
  assert.equal(digestCrmRelationshipSnapshot(other),digestCrmRelationshipSnapshot(snapshot));
  const modified={...snapshot,email:'changed@example.invalid'};
  assert.notEqual(digestCrmRelationshipSnapshot(modified),digestCrmRelationshipSnapshot(snapshot));
});

test('Absent/oversized CRM data is denied, null/undefined become canonical null',()=>{
  assert.throws(()=>canonicalCrmRelationshipSnapshot(null),/NEXTCRM_PROFILE_ABSENT/);
  assert.throws(()=>canonicalCrmRelationshipSnapshot({email:'x'.repeat(501)} as never),
    /NEXTCRM_PROFILE_FIELD_INVALID/);
  const snapshot=canonicalCrmRelationshipSnapshot({email:null} as never);
  assert.equal(snapshot.email,null);
  assert.equal(snapshot.officePhone,null);
});
