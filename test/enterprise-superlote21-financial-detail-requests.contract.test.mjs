import assert from 'node:assert/strict';
import test from 'node:test';
import {readFileSync} from 'node:fs';
const read=file=>readFileSync(new URL('../app/'+file+'Workspace.tsx',import.meta.url),'utf8');
test('CRM opportunity inspector cancels obsolete reads before accepting authoritative details',()=>{
 const source=read('CRM');
 assert.match(source,/opportunityRequest\.current\?\.abort\(\)/);
 assert.match(source,/signal:controller\.signal/);
 assert.match(source,/!controller\.signal\.aborted\)setSelectedOpportunity/);
});
test('bank statements and reconciliation cancel obsolete requests and refuse malformed projections',()=>{
 const source=read('BankReconciliation');
 assert.match(source,/statementRequest\.current\?\.abort\(\)/);
 assert.match(source,/workspaceRequest\.current\?\.abort\(\)/);
 assert.match(source,/setWorkspace\(null\);setError/);
 assert.match(source,/signal:controller\.signal/);
 assert.match(source,/!d\.statement\|\|!Array\.isArray\(d\.items\)/);
});
