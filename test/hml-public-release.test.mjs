import test from 'node:test';
import assert from 'node:assert/strict';
import {checkPublicHml,HML_ORIGIN} from '../scripts/verify-hml-public-release.mjs';

const mock=async url=>{
 const path=url.slice(HML_ORIGIN.length);
 const body=path==='/api/health/ready'?{ready:true}:
  path==='/api/auth/staging-login'?{configured:true,authMode:'individual'}:{};
 return {status:path==='/'||path==='/api/health/ready'||
  path==='/api/auth/staging-login'?200:403,json:async()=>body};
};
test('HML release gate verifies HTTP, schema, individual login and anonymous isolation',async()=>{
 const r=await checkPublicHml(mock);
 assert.equal(r.ok,true);assert.equal(r.checks.length,8);
});
test('HML gate refuses missing login readiness or a falsely successful anonymous API',async()=>{
 await assert.rejects(()=>checkPublicHml(async url=>{
  const r=await mock(url);
  if(url.endsWith('/api/auth/staging-login'))r.json=async()=>({configured:false,authMode:'shared'});
  return r;
 }),/HML_PROBE_INDIVIDUAL_AUTH_NOT_READY/);
 await assert.rejects(()=>checkPublicHml(async url=>{
  const r=await mock(url);if(url.endsWith('/api/orders'))r.status=200;return r;
 }),/HML_PROBE_FAILED/);
});
test('HML probe cannot be redirected to another host',async()=>{
 await assert.rejects(()=>checkPublicHml(mock,'https://example.invalid/'),
  /HML_PROBE_INVALID_TARGET/);
});
