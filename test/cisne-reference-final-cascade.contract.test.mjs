import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const read=p=>readFileSync(new URL('../'+p,import.meta.url),'utf8');
const html=read('public/cisne-erp-layout-exato.html');
const css=read('app/components/enterprise/cisne-reference-shell-exact.css');
const style=html.split('<style>')[1].split('</style>')[0];
test('the effective last cascade defines the reference surface',()=>{
 const last=style.lastIndexOf(':root{--bg:#f3f4f1;');
 assert.ok(last>style.indexOf(':root{--bg:#edf1f2;'),'A later palette overrides the initial HTML tokens');
 for(const token of ['--bg:#f3f4f1','--sf2:#f8f9f6','--ln:#e2e6e2','--tx:#1a2a2c','--mu:#657579','--acs:#e4f1ef']){
  assert.ok(style.slice(last).includes(token),'Effective reference lacks '+token);
  assert.ok(css.includes(token),'ERP shell lacks '+token);
 }
 for(const token of ['.hd h1{font-size:32px;font-weight:500;letter-spacing:-1px}',
 '.kpi strong{font-size:30px;font-weight:300;letter-spacing:-1.2px}',
 '.card,.flow,.kpis{border-radius:14px}','td{height:56px}',
 '.side{background:linear-gradient(185deg,#12403d 0%,#0c2b2c 50%,#081c1d 100%)',
 'backdrop-filter:saturate(1.4) blur(14px)'])assert.ok(style.slice(last).includes(token),token);
 assert.match(css,/#cisne-reference-home \.hd h1\{font-size:32px/);
 assert.match(css,/--cisne-tier1-card-radius:14px/);
 assert.match(css,/--cisne-tier1-row:56px/);
 assert.match(css,/linear-gradient\(185deg,#12403d/);
 assert.match(css,/rgba\(255,255,255,.88\)/);
 assert.match(css,/background:radial-gradient\(900px 300px at 85% -120px/);
});
