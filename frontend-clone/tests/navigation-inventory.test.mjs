import test from 'node:test';
import assert from 'node:assert/strict';
import {existsSync,readFileSync} from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
const root=path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const screens=JSON.parse(readFileSync(path.join(root,'docs/screen-matrix.json'),'utf8'));
const catalog=readFileSync(path.join(root,'lib/navigation/catalog.ts'),'utf8');
test('Every actual enterprise navigation entry is represented',()=>{
 const entries=[...catalog.matchAll(/item\\("([^"]+)","([^"]+)","([^"]+)"\\)/g)].map(m=>({id:m[1],label:m[2]}));
 assert.equal(entries.length,31);
 for(const m of entries){const row=screens.find(s=>s.id===m.id);assert.ok(row,'Missing screen '+m.id);assert.equal(row.label,m.label);assert.ok(row.sourceMirrored);}
});
test('Each mapped screen has a concrete local React source',()=>{
 for(const screen of screens){assert.ok(screen.sources.length,'No source '+screen.label);for(const file of screen.sources)assert.ok(existsSync(path.join(root,file)),screen.label+' -> '+file);assert.equal(screen.acceptance,'pending');}
});
