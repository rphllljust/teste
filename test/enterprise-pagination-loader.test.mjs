import test from 'node:test';
import assert from 'node:assert/strict';
import {loadEveryEnterprisePage} from '../lib/api/enterprise-client-pagination.ts';

test('all 305 authorized records remain selectable despite 50-row API pages',async t=>{
 const original=globalThis.fetch;t.after(()=>{globalThis.fetch=original;});
 let calls=0;
 globalThis.fetch=async input=>{
  const u=new URL(String(input),'http://localhost'),page=Number(u.searchParams.get('page'));calls++;
  assert.equal(u.searchParams.get('q'),'ABC');
  assert.equal(u.searchParams.get('pageSize'),'50');
  return Response.json({items:Array.from({length:page===7?5:50},(_,i)=>({id:'item-'+((page-1)*50+i)})),
   pageInfo:{page,hasMore:page<7}});
 };
 const items=await loadEveryEnterprisePage('/api/assets?q=ABC');
 assert.equal(items.length,305);assert.equal(items[304].id,'item-304');assert.equal(calls,7);
});

test('unavailable later page must reject the lookup, not silently return 50 records',async t=>{
 const original=globalThis.fetch;t.after(()=>{globalThis.fetch=original;});
 globalThis.fetch=async input=>{
  const page=Number(new URL(String(input),'http://localhost').searchParams.get('page'));
  return page===2?Response.json({error:'Acesso revogado'},{status:403}):
   Response.json({items:[{id:'first'}],pageInfo:{page:1,hasMore:true}});
 };
 await assert.rejects(loadEveryEnterprisePage('/api/professionals'),/Acesso revogado/);
});

test('no-progress page contract rejects rather than creating an infinite loop',async t=>{
 const original=globalThis.fetch;t.after(()=>{globalThis.fetch=original;});
 globalThis.fetch=async()=>Response.json({items:[],pageInfo:{page:1,hasMore:true}});
 await assert.rejects(loadEveryEnterprisePage('/api/orders'),/sem avanço/);
});

test('duplicate cross-page data is treated as an inconsistent query result',async t=>{
 const original=globalThis.fetch;t.after(()=>{globalThis.fetch=original;});
 globalThis.fetch=async input=>{
  const page=Number(new URL(String(input),'http://localhost').searchParams.get('page'));
  return Response.json({
   items:page===1?[{id:'duplicated'}]:[{id:'duplicated'}],
   pageInfo:{page,hasMore:page===1},
  });
 };
 await assert.rejects(loadEveryEnterprisePage('/api/assets'),/registro repetido/);
});
