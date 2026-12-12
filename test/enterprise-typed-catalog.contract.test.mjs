import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
const catalog=await readFile(new URL("../lib/navigation/catalog.ts",import.meta.url),"utf8");
const page=await readFile(new URL("../app/page.tsx",import.meta.url),"utf8");
test("typed catalog is consumed by the shell and navigation uses the active object route contract",()=>{
 assert.match(catalog,/export const moduleGroups/);
 assert.match(catalog,/export const moduleItems/);
 assert.match(page,/moduleGroups\.map\(/);
 assert.match(page,/import \{ objectHash, parseObjectHash \} from ["\x27]\.\.\/lib\/navigation\/object-routes["\x27]/);
 assert.match(page,/window\.history\.pushState\(null, ["\x27]["\x27], objectHash\(/);
 assert.match(page,/parseObjectHash\(window\.location\.hash\)/);
});
test("catalog has stable unique IDs and supported hash helpers",()=>{const ids=[...catalog.matchAll(/item\("([^"]+)"/g)].map((m)=>m[1]);assert.equal(new Set(ids).size,ids.length);assert.match(catalog,/encodeURIComponent/);assert.match(catalog,/moduleFromHash/);});

test("business domain navigation uses the authoritative module catalog",async()=>{
 const nav=await readFile(new URL("../app/components/enterprise/EnterpriseGlobalDomainNav.tsx",import.meta.url),"utf8");
 assert.match(nav,/import \{ moduleGroups \}/);
 assert.match(nav,/moduleGroups\.map\(/);
 assert.match(nav,/group\.items\.map\(item=>item\.label\)/);
 assert.match(nav,/aria-current=/);
 assert.doesNotMatch(nav,/items:\['CRM e Vendas'/);
});
