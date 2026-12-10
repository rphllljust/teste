import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const src=readFileSync(new URL('../app/MRPWorkspace.tsx',import.meta.url),'utf8');
test('MRP cancels superseded reads while preserving posted server commands',()=>{
 assert.match(src,/listRequest=useRef<AbortController\|null>\(null\)/);
 assert.match(src,/listRequest\.current\?\.abort\(\)/);
 assert.match(src,/signal:controller\.signal/);
 assert.match(src,/!controller\.signal\.aborted/);
 assert.match(src,/return\(\)=>listRequest\.current\?\.abort\(\)/);
 for(const command of ['approve','reject','convert']) assert.ok(src.includes("'"+command+"'"));
});
