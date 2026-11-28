import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

const root=new URL('../',import.meta.url);
const source=(path)=>readFileSync(new URL(path,root),'utf8');
const operations=[
 ['lib/application/service-commercial-origins.ts','service.canonical-origin'],
 ['lib/application/service-supply-demand.ts','service.supply-demand'],
 ['lib/application/service-field-time.ts','field-time'],
];

for(const [path,scope] of operations){
 test(scope+' idempotency fingerprint is stable across HTTP correlation IDs',()=>{
  const src=source(path);
  const statement=src.split('\n').find(x=>x.includes("fingerprint({scope:'"+scope+"'"));
  assert.ok(statement,'Persistence fingerprint must be constructed in '+path);
  for(const marker of ['tenantId:c.tenantId','needId:c.needId','actorId:c.actorId','body:input']){
   assert.ok(statement.includes(marker),'Missing canonical idempotency scope '+marker);
  }
  assert.doesNotMatch(statement,/\bctx:c\b|\bcontext:c\b|\bcorrelationId\b/,
   'Transient request correlation ID must not alter a replay hash');
  assert.match(src,/IDEMPOTENCY_CONFLICT/);
 });
}
