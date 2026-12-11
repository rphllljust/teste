/**
 * DOC-01: executable negative-path controls around the actual ERP -> NextCRM
 * transport, without contacting any external destination.
 * Only exercises HML; it does not certify complete host-level egress filtering.
 *
 * node --experimental-strip-types --test test/cisne-s30-egress-runtime-contract.test.mjs
 */
import assert from 'node:assert/strict';
import {test, after} from 'node:test';
import {getNextcrmBridgeConfig, NEXTCRM_HML28_PRIVATE_ORIGIN} from '../lib/integrations/nextcrm/config.ts';
import {createNextcrmHttpDocumentVerifier} from '../lib/integrations/nextcrm/nextcrm-http-document-verifier.ts';
import {createNextcrmHttpAccountVerifier} from '../lib/integrations/nextcrm/nextcrm-http-account-verifier.ts';
import {requestNextcrmFileTicket} from '../lib/integrations/nextcrm/nextcrm-private-file-ticket.ts';
import {NEXTCRM_BRIDGE_PATH, NEXTCRM_ACCOUNT_LOOKUP_PATH} from '../lib/integrations/nextcrm/bridge-protocol.ts';

const names=['RAILWAY_ENVIRONMENT_NAME','CISNE_HML_RELEASE_CHANNEL','CISNE_NEXTCRM_BASE_URL',
 'CISNE_NEXTCRM_BRIDGE_SECRET','CISNE_NEXTCRM_INSTANCE_KEY','NODE_ENV'];
const previous=new Map(names.map(k=>[k,process.env[k]]));
Object.assign(process.env,{
 RAILWAY_ENVIRONMENT_NAME:'homologation',CISNE_HML_RELEASE_CHANNEL:'superlote28',
 CISNE_NEXTCRM_BASE_URL:'http://nextcrm-gateway-hml.railway.internal:8080',
 CISNE_NEXTCRM_BRIDGE_SECRET:'a'.repeat(64),CISNE_NEXTCRM_INSTANCE_KEY:'tenant-hml',
 NODE_ENV:'production',
});
after(()=>{for(const [key,value] of previous){if(value===undefined)delete process.env[key];else process.env[key]=value;}});

const owner='11111111-1111-4111-8111-111111111111';
const erpClient='22222222-2222-4222-8222-222222222222';
const account='33333333-3333-4333-8333-333333333333';
const document='44444444-4444-4444-8444-444444444444';
const validTicketInput={
 documentId:document,subjectId:owner,accountId:account,erpClientId:erpClient,
 tenantKey:'tenant-hml',expectedVersion:1,expectedSha256:'b'.repeat(64),
};
const allowedMinio='https://nextcrm-minio-hml-homologation.up.railway.app';
const validConfig=()=>({
 baseUrl:NEXTCRM_HML28_PRIVATE_ORIGIN,secret:'a'.repeat(64),
 instanceKey:'tenant-hml',timeoutMs:700,
 minioPublicOrigin:allowedMinio,minioBucket:'nextcrm',
});

test('HML bridge configuration is pinned exactly, even when an environment variable is attacker-controlled',()=>{
 assert.equal(getNextcrmBridgeConfig().baseUrl,NEXTCRM_HML28_PRIVATE_ORIGIN);
 for(const candidate of [
  'https://attacker.invalid',
  'http://nextcrm-gateway-hml.railway.internal:8080.attacker.invalid',
  'http://nextcrm-gateway-hml.railway.internal:8080@attacker.invalid',
  'http://nextcrm-gateway-hml.railway.internal:8080/redirect',
  'https://nextcrm-gateway-hml.railway.internal:8080',
  'http://nextcrm-gateway-hml.railway.internal:8081',
  'http://nextcrm-web-hml.railway.internal:3000',
  'http://127.0.0.1:5555',
 ]) {
  process.env.CISNE_NEXTCRM_BASE_URL=candidate;
  assert.throws(()=>getNextcrmBridgeConfig(),{message:'NEXTCRM_BRIDGE_CONFIGURATION_INVALID'},candidate);
 }
 process.env.CISNE_NEXTCRM_BASE_URL=NEXTCRM_HML28_PRIVATE_ORIGIN;
 assert.equal(getNextcrmBridgeConfig().baseUrl,NEXTCRM_HML28_PRIVATE_ORIGIN);
});

test('document and account verifiers reject hostile origins before any fetch',()=>{
 let requests=0;
 const fetchImpl=async()=>{requests++;throw Error('network must not be reached');};
 for(const baseUrl of [
  'https://attacker.invalid',
  'http://nextcrm-gateway-hml.railway.internal:8080@attacker.invalid',
  'http://nextcrm-gateway-hml.railway.internal:8080/path',
  'http://nextcrm-gateway-hml.railway.internal:8081',
  'http://127.0.0.1:4444',
 ]) {
  const c={baseUrl,secret:'a'.repeat(64),instanceKey:'tenant-hml',fetchImpl};
  assert.throws(()=>createNextcrmHttpDocumentVerifier(c));
  assert.throws(()=>createNextcrmHttpAccountVerifier(c));
 }
 assert.equal(requests,0,'No outgoing HTTP request on invalid origins');
});

test('S3 presigned ticket refuses mutated destination and credential origins BEFORE fetch',async()=>{
 let requests=0;
 const fetchImpl=async()=>{requests++;throw Error('network must not be reached');};
 for(const minioPublicOrigin of [
  'http://nextcrm-minio-hml-homologation.up.railway.app',
  'https://attacker.invalid',
  'https://nextcrm-minio-hml-homologation.up.railway.app.attacker.invalid',
  'https://nextcrm-minio-hml-homologation.up.railway.app:444',
  'https://user:pass@nextcrm-minio-hml-homologation.up.railway.app',
  'https://nextcrm-minio-hml-homologation.up.railway.app/redirect',
  'https://nextcrm-minio-hml-homologation.up.railway.app/?next=attacker.invalid',
  'https://nextcrm-minio-hml-homologation.up.railway.app/#fragment',
 ]) {
  await assert.rejects(
   requestNextcrmFileTicket({...validConfig(),minioPublicOrigin,fetchImpl},validTicketInput),
   {code:'NEXTCRM_BRIDGE_UNAVAILABLE'},minioPublicOrigin,
  );
 }
 for(const baseUrl of [
  'http://nextcrm-gateway-hml.railway.internal:8080@attacker.invalid',
  'http://nextcrm-gateway-hml.railway.internal:8080/path',
  'http://nextcrm-gateway-hml.railway.internal:8081',
 ]) {
  await assert.rejects(
   requestNextcrmFileTicket({...validConfig(),baseUrl,fetchImpl},validTicketInput),
   {code:'NEXTCRM_BRIDGE_UNAVAILABLE'},baseUrl,
  );
 }
 assert.equal(requests,0,'Invalid S3 destinations must never cause a fetch');
});

test('HML private document ticket sends only to the fixed HMAC path and refuses redirects',async()=>{
 let requests=0, seen;
 const fetchImpl=async(url,options)=>{
  requests++;seen={url:String(url),method:options.method,redirect:options.redirect};
  return new Response('service unavailable',{status:503});
 };
 await assert.rejects(
  requestNextcrmFileTicket({...validConfig(),fetchImpl},validTicketInput),
  {code:'NEXTCRM_BRIDGE_UNAVAILABLE'},
 );
 assert.equal(requests,1);
 assert.deepEqual(seen,{
  url:new URL(NEXTCRM_BRIDGE_PATH,NEXTCRM_HML28_PRIVATE_ORIGIN).href,
  method:'POST',redirect:'error',
 });
});

test('HML account lookup only calls the private signed endpoint and refuses redirects',async()=>{
 let requests=0, seen;
 const fetchImpl=async(url,options)=>{
  requests++;seen={url:String(url),method:options.method,redirect:options.redirect};
  return new Response('service unavailable',{status:503});
 };
 const verifier=createNextcrmHttpAccountVerifier({
  baseUrl:NEXTCRM_HML28_PRIVATE_ORIGIN,secret:'a'.repeat(64),
  instanceKey:'tenant-hml',timeoutMs:700,fetchImpl,
 });
 await assert.rejects(verifier.lookupAccountForClient(owner,erpClient,'tenant-hml'));
 assert.equal(requests,1);
 assert.deepEqual(seen,{
  url:new URL(NEXTCRM_ACCOUNT_LOOKUP_PATH,NEXTCRM_HML28_PRIVATE_ORIGIN).href,
  method:'POST',redirect:'error',
 });
});
