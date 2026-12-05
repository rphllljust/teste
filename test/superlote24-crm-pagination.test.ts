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

test('CRM rejects stale, partial or duplicated pages before rendering three independent worklists',()=>{
 const full=Array.from({length:25},(_,i)=>({id:'lead-'+i}));
 const first=page('leads',full,{page:1,total:26,hasMore:true});
 const second=page('opportunities',[{id:'op-1'}],{page:2,total:26,hasMore:false});
 const third=page('clients',[{id:'client-1'}]);
 const data=[first,second,third];
 assert.equal(validateCrmPages(data as never,[1,2,1]),data);
 assert.throws(()=>validateCrmPages(data as never,[2,2,1]),/paginação/);
 assert.throws(()=>validateCrmPages([page('leads',full.slice(1),{page:1,total:26,hasMore:true}),second,third] as never,[1,2,1]),/paginação/);
 assert.throws(()=>validateCrmPages([page('leads',[...full.slice(0,24),full[0]],{page:1,total:26,hasMore:true}),second,third] as never,[1,2,1]),/paginação/);
 assert.throws(()=>validateCrmPages([page('leads',full,{page:1,total:26,hasMore:false}),second,third] as never,[1,2,1]),/paginação/);
 assert.throws(()=>validateCrmPages([first,page('opportunities',[],{page:2,total:26,hasMore:false}),third] as never,[1,2,1]),/paginação/);
 assert.equal(validateCrmPages(pages() as never,[1,1,1]).length,3,
  'a genuinely empty actor-scoped page remains a legitimate zero-document result');
});
