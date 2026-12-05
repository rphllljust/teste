import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const read=p=>readFileSync(new URL('../app/'+p+'.tsx',import.meta.url),'utf8');
test('billing resolves both real origin documents in one abortable UI read',()=>{
 const ui=read('BillingPreparation');
 assert.match(ui,/sourceRequest\.current\?\.abort\(\)/);
 assert.match(ui,/signal:controller\.signal/);
 assert.match(ui,/orderBody\.order\.id!==d\.projection\.relations\.orderId/);
 assert.match(ui,/!controller\.signal\.aborted/);
 assert.match(ui,/requireCommittedDocumentId/);
 assert.match(ui,/Verificar cobrança persistida/);
});
test('manual fiscal workspace preserves factual identity and civil issuance date',()=>{
 const ui=read('FiscalWorkspace');
 assert.match(ui,/title="Fiscal e tributos"/);
 assert.match(ui,/sem transmissão fiscal externa/);
 assert.match(ui,/localCivilDate\(\)/);
 assert.match(ui,/today\.getMonth\(\)\+1/);
 assert.match(ui,/!Array\.isArray\(d\.items\)/);
 assert.match(ui,/FISCAL_MANUAL_NOTICE/);
});

test('fiscal list fails closed when API rejects refresh and detail anchors preserve ERP routes',()=>{
 const ui=read('FiscalWorkspace');
 assert.match(ui,/error\?<div className="empty" role="alert">/);
 assert.match(ui,/EnterpriseObjectSectionNavigation rootSelector="\.modal"/);
 assert.match(ui,/id="fiscal-detail"/);
 assert.match(ui,/id="fiscal-audit"/);
 assert.doesNotMatch(ui,/<a href="#fiscal-detail">/);
});
