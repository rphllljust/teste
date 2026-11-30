#!/usr/bin/env node
/**
 * Read-only BLACK-BOX homologation of the EXACT existing Railway staging site.
 * No authenticated credentials, mutating methods, test fixtures, snapshots of
 * business data, or external-provider attestations are used or asserted.
 *
 * These checks complement, but cannot replace, 3-persona authenticated UAT.
 */
import assert from 'node:assert/strict';
import { chromium } from 'playwright';

const base='https://cisne-web-staging-staging.up.railway.app';
const requested=process.env.CISNE_HML_BASE_URL??base;
assert.equal(new URL(requested).origin,base,'NO_GO: test only CISNE Railway staging');
assert.equal(new URL(requested).href,base+'/','NO_GO: no alternate URL or query');
const profiles=[
 {name:'desktop',width:1440,height:900},
 {name:'tablet',width:768,height:1024},
 {name:'mobile',width:390,height:844},
];
const protectedRoutes=[
 {wave:'9A P2P',path:'/api/enterprise/procure-to-pay/portfolio?page=1'},
 {wave:'9B CRM SOD',path:'/api/crm/tier1/governance'},
 {wave:'9C Fiscal',path:'/api/fiscal/origins?page=1'},
 {wave:'9D Close',path:'/api/finance/periods/close?page=1'},
 {wave:'9E Money',path:'/api/enterprise/monetary-readiness'},
 {wave:'9F Integrity',path:'/api/enterprise/tier1-readiness'},
 {wave:'9G O2C',path:'/api/enterprise/order-to-cash?page=1&pageSize=25'},
 {wave:'9H Supplier',path:'/api/procurement/00000000-0000-4000-8000-000000000000/supplier-invoice'},
];
const controller=await chromium.launch({headless:true});
let passed=0;
try{
 for(const profile of profiles){
  const context=await controller.newContext({
   locale:'pt-BR',
   viewport:{width:profile.width,height:profile.height},
   serviceWorkers:'block',
  });
  const page=await context.newPage();
  const browserErrors=[];
  page.on('pageerror',e=>browserErrors.push(String(e.message).slice(0,160)));
  try{
   const landing=await page.goto(base+'/',{waitUntil:'domcontentloaded',timeout:30000});
   assert.equal(landing?.status(),200,'staging shell HTTP '+profile.name);
   const title=await page.title();
   assert.match(title,/CISNE/i,'real enterprise app title '+profile.name);
   await page.locator('body').waitFor({state:'visible',timeout:15000});
   const viewport=await page.evaluate(()=>({
    available:document.documentElement.clientWidth,
    scroll:document.documentElement.scrollWidth,
   }));
   assert.ok(viewport.scroll-viewport.available<=24,
    'NO_GO root horizontal overflow '+profile.name);

   const health=await context.request.get(base+'/api/health/ready',{timeout:30000});
   assert.equal(health.status(),200,'live PostgreSQL business readiness '+profile.name);
   const status=await health.json();
   assert.deepEqual(status,{ready:true},'health must not expose owner or tenant data');
   const auth=await context.request.get(base+'/api/auth/staging-login',{timeout:30000});
   assert.equal(auth.status(),200,'auth-mode endpoint '+profile.name);
   const mode=(await auth.json()).authMode;
   assert.ok(['shared','individual'].includes(mode),'NO_GO: HML auth mode not recognized');
   console.log('HML_WAVE9_AUTH_MODE '+JSON.stringify({
    viewport:profile.name,mode,
    threePersonaReadiness:mode==='individual'?'IDENTITIES_STILL_REQUIRED':'BLOCKED_SHARED_SESSION'
   }));

   for(const probe of protectedRoutes){
    const denied=await context.request.get(base+probe.path,{timeout:30000});
    assert.equal(denied.status(),403,probe.wave+' denies anonymous GET '+profile.name);
    // Forged public headers MUST NOT elevate identity, even on a live HML site.
    const forged=await context.request.get(base+probe.path,{
     timeout:30000,
     headers:{
      'oai-authenticated-user-id':'unauthenticated-forgery',
      'x-cisne-dispatch-secret':'wrong',
      'x-cisne-actor-id':'another-tenant',
     },
    });
    assert.equal(forged.status(),403,probe.wave+' denies forged actor '+profile.name);
    console.log('UAT9_SECURITY '+JSON.stringify({
     wave:probe.wave,viewport:profile.name,anonymous:'DENIED',
     forged:'DENIED',
    }));
    passed+=2;
   }
   assert.deepEqual(browserErrors,[],'NO_GO browser runtime errors on '+profile.name);
   console.log('UAT9_PUBLIC '+JSON.stringify({
    viewport:profile.name,root:'HTTP_200',health:'HTTP_200',
    probes:protectedRoutes.length,leakedRecords:false,overflowPx:Math.max(0,viewport.scroll-viewport.available)
   }));
   passed+=2;
  }finally{await context.close()}
 }
}finally{await controller.close()}
console.log('HML_WAVE9_UNAUTHENTICATED_ACCEPTANCE PASS checks='+passed);
console.log('HML_WAVE9_SIGNED_TRANSACTION_ACCEPTANCE NOT_VERIFIED');
console.log('HML_WAVE9_BANK_FISCAL_EXTERNAL_ACCEPTANCE NOT_VERIFIED');
console.log('HML_WAVE9_GO_PRODUCTION NO_GO');
