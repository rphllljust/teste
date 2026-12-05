import test from 'node:test';
import assert from 'node:assert/strict';
import {validateCrmPages} from '../app/CRMWorkspace';

const page=(name:'leads'|'opportunities'|'clients',items:unknown[]=[],overrides={})=>({
  [name]:items,pageInfo:{page:1,pageSize:25,total:items.length,hasMore:false,...overrides},
});
const pages=()=>[page('leads'),page('opportunities'),page('clients')];

test('CRM accepts three coherent independently paginated portfolios',()=>{
  const input=[page('leads',[{id:'lead'}],{total:40,hasMore:true}),page('opportunities'),page('clients')];
  assert.equal(validateCrmPages(input as never),input);
});

test('CRM rejects partial, inconsistent or malformed pages instead of showing stale counts',()=>{
  assert.throws(()=>validateCrmPages(pages().slice(0,2) as never));
  for(const invalid of [{total:0},{page:0},{pageSize:0},{hasMore:'yes'}]){
    const input=[page('leads',[{id:'lead'}],invalid),page('opportunities'),page('clients')];
    assert.throws(()=>validateCrmPages(input as never),/paginação/);
  }
});
