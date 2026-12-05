import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const read=p=>readFileSync(new URL('../'+p,import.meta.url),'utf8');
const css=read('app/components/enterprise/cisne-reference-global-finish.css');
const proc=read('app/ProcurementWorkspace.tsx');
const inv=read('app/InventoryWorkspace.tsx');
const app=read('app/page.tsx');
test('fidelidade visual do HTML original se aplica aos módulos reais',()=>{
 for(const value of ['#f3f4f1','#1a2a2c','#e2e6e2','#657579','#0a7c80','#102a44'])
  assert.ok(css.includes(value),'Token ausente: '+value);
 for(const cls of ['.enterprise-page-header','.cisne-crm-heading','.finance-tier1-metric-grid',
  '.enterprise-smart-scroll','.procurement-strip','.inventory-strip','.enterprise-operations-indicators'])
  assert.ok(css.includes(cls),'Componente sem regra de referência: '+cls);
 assert.equal((css.match(/\\{/g)||[]).length,(css.match(/\\}/g)||[]).length);
});
test('painéis direitos não abrem sozinhos e continuam acessíveis',()=>{
 assert.doesNotMatch(app,/setDocked\\(media\\.matches\\)/);
 assert.match(app,/setDocked\\(value=>!value\\)/);
 for(const view of [proc,inv]) {
  assert.match(view,/aria-expanded=\\{contextOpen\\}/);
  assert.match(view,/data-context=\\{contextOpen\\?'open':'closed'\\}/);
 }
 assert.match(proc,/\\{contextOpen&&<aside id="cisne-procurement-context"/);
 assert.match(inv,/\\{contextOpen&&<aside id="cisne-inventory-context"/);
 assert.match(css,/\\[data-context="closed"\\]/);
});
