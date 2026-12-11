import assert from 'node:assert/strict';
import test from 'node:test';
import {createNextcrmHttpAccountVerifier, NextcrmAccountLookupUnavailable} from '../lib/integrations/nextcrm/nextcrm-http-account-verifier.ts';
import {createNextcrmHttpDocumentVerifier, NextcrmBridgeUnavailable} from '../lib/integrations/nextcrm/nextcrm-http-document-verifier.ts';

const hml='http://nextcrm-gateway-hml.railway.internal:8080';
const prod='https://nextcrm-bridge-gateway-production.up.railway.app';
const secret='a'.repeat(64);
const config=(baseUrl:string)=>({baseUrl,secret,instanceKey:'cisne-s28-hml-20261206',timeoutMs:3000});

test('only S28 HML allows exact private gateway account and document verifiers',()=>{
 const oldEnv=process.env.RAILWAY_ENVIRONMENT_NAME;
 const oldChannel=process.env.CISNE_HML_RELEASE_CHANNEL;
 try {
  process.env.RAILWAY_ENVIRONMENT_NAME='homologation';
  process.env.CISNE_HML_RELEASE_CHANNEL='superlote28';
  assert.equal(typeof createNextcrmHttpAccountVerifier(config(hml)).lookupAccountForClient,'function');
  assert.equal(typeof createNextcrmHttpDocumentVerifier(config(hml)).verifyDocumentForLink,'function');
  for(const invalid of [hml+'/other','http://nextcrm-gateway-hml.railway.internal:8081',
   'http://nextcrm-web-hml.railway.internal:3000','http://localhost:8080',
   'http://nextcrm-gateway-hml.railway.internal.evil.invalid:8080']) {
   assert.throws(()=>createNextcrmHttpAccountVerifier(config(invalid)),NextcrmAccountLookupUnavailable);
   assert.throws(()=>createNextcrmHttpDocumentVerifier(config(invalid)),NextcrmBridgeUnavailable);
  }
  delete process.env.CISNE_HML_RELEASE_CHANNEL;
  assert.throws(()=>createNextcrmHttpAccountVerifier(config(hml)),NextcrmAccountLookupUnavailable);
  assert.throws(()=>createNextcrmHttpDocumentVerifier(config(hml)),NextcrmBridgeUnavailable);
  process.env.RAILWAY_ENVIRONMENT_NAME='production';
  process.env.CISNE_HML_RELEASE_CHANNEL='superlote28';
  assert.throws(()=>createNextcrmHttpAccountVerifier(config(hml)),NextcrmAccountLookupUnavailable);
  assert.throws(()=>createNextcrmHttpDocumentVerifier(config(hml)),NextcrmBridgeUnavailable);
  assert.equal(typeof createNextcrmHttpAccountVerifier(config(prod)).lookupAccountForClient,'function');
  assert.equal(typeof createNextcrmHttpDocumentVerifier(config(prod)).verifyDocumentForLink,'function');
 }finally{
  if(oldEnv===undefined) delete process.env.RAILWAY_ENVIRONMENT_NAME;
  else process.env.RAILWAY_ENVIRONMENT_NAME=oldEnv;
  if(oldChannel===undefined) delete process.env.CISNE_HML_RELEASE_CHANNEL;
  else process.env.CISNE_HML_RELEASE_CHANNEL=oldChannel;
 }
});
