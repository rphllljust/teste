import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {prepareServiceMeasurement} from '../lib/application/service-measurements.ts';

// A deterministic white-box SQL boundary. The existing PostgreSQL integration
// suite exercises the real successful journey; this proves a historic NULL
// approved-sale-price cannot generate new accounting facts.
function measurementFixture(unpriced) {
 const writes=[];
 const q=async (sql) => {
  if (/^\s*INSERT\b/i.test(sql)) {
   writes.push(sql);
   return {rows:[]};
  }
  if (sql.includes('FROM enterprise_tenant_memberships m JOIN enterprise_tenants'))
   return {rows:[{role:'owner'}]};
  if (sql.includes('FROM cisne_erp_owner_declarations'))
   return {rows:[{verified:1}]};
  if (sql.includes('FROM svc_needs WHERE') && sql.includes('FOR UPDATE'))
   return {rows:[{
    status:'completed',order_id:randomUUID(),client_name:'Synthetic client',
    commercial_limit_cents:'3000',proposal_ref:null,contract_ref:null,
    po_ref:null,rc_ref:null,
   }]};
  if (sql.includes('FROM svc_need_events')) return {rows:[]};
  if (sql.includes('FROM service_orders WHERE')) return {rows:[{status:'completed'}]};
  if (sql.includes('FROM svc_measurement_links WHERE')) return {rows:[]};
  if (sql.includes('FROM measurements WHERE order_id=')) return {rows:[]};
  if (sql.includes('FROM svc_work_reports r JOIN svc_work_report_reviews'))
   return {rows:[{id:randomUUID(),actual_snapshot:[{quantityMilli:1000}],plan_revision:1,planned_snapshot:[]}]};
  if (sql.includes('FROM svc_commercial_terms_versions'))
   return {rows:[{pricing_mode:'global',global_sale_cents:'1500',max_financial_cents:'3000',
    payment_method:'invoice',payment_terms:'30d',customer_rules:null}]};
  if (sql.includes('FROM svc_additional_decisions'))
   return {rows:[{total:'0',unpriced}]};
  throw new Error('Unexpected query in measurement gate test: '+sql.slice(0,120));
 };
 const c={tenantId:randomUUID(),needId:randomUUID(),actorId:randomUUID(),correlationId:randomUUID()};
 const payload={id:randomUUID(),commandKey:randomUUID(),description:'Synthetic completed and accepted service report',amountCents:1000};
 return {q,c,payload,writes};
}

test('historic approved but unpriced additional blocks measurement before any write',async()=>{
 const fixture=measurementFixture(1);
 await assert.rejects(
  ()=>prepareServiceMeasurement(fixture.q,fixture.c,fixture.payload),
  error=>error?.status===409 && error?.code==='COMMERCIAL_NOT_READY',
 );
 assert.equal(fixture.writes.length,0,'no invoice precursor, measurement or audit event may be written');
});

test('fully priced accepted report still creates the canonical draft and audit evidence',async()=>{
 const fixture=measurementFixture(0);
 const result=await prepareServiceMeasurement(fixture.q,fixture.c,fixture.payload);
 assert.equal(result.status,'draft');
 assert.equal(result.amountCents,1000);
 assert.equal(result.authorizedCeilingCents,'1500');
 assert.equal(fixture.writes.length,4,'measurement, source link, order event and need audit are atomic transaction work');
});
