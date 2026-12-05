import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const ui=readFileSync(new URL('../app/PayablesWorkspace.tsx',import.meta.url),'utf8');
test('payables search cancels superseded owner-authorized GET requests',()=>{
 assert.match(ui,/listRequest\.current\?\.abort\(\)/);
 assert.match(ui,/generation===requestGeneration\.current/);
 assert.match(ui,/signal:controller\.signal/);
 assert.match(ui,/!Array\.isArray\(d\.items\)/);
 assert.match(ui,/cache:'no-store'/);
});
