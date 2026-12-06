import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const src=p=>readFileSync(new URL('../'+p,import.meta.url),'utf8');
const canonical=src('app/components/enterprise/cisne-reference-shell-exact.css');
const sizing=src('app/components/enterprise/enterprise-global-sizing-tier1.css');
const shell=src('app/page.tsx');
const globals=src('app/globals.css');
const layout=src('app/layout.tsx');
const original=src('public/cisne-erp-layout-exato.html');
test('shell matches original navigation, header, gutter, typography and tokens',()=>{
 assert.match(original,/\.side\{[^}]*width:252px/);
 assert.match(original,/\.main\{margin-left:252px/);
 assert.match(original,/\.top\{[^}]*height:58px/);
 for(const [rule,expected] of [
  [/--cisne-tier1-navigation: 252px/, 'navigation'],
  [/--cisne-tier1-header: 58px/,'header'],
  [/--cisne-tier1-content-max: 1680px/,'max width'],
  [/--cisne-tier1-content-gutter: 28px/,'gutter'],
  [/--cisne-tier1-card-radius: 14px/,'radius']]){
  assert.match(sizing,rule,expected);
 }
 for(const token of ['--bg:#f3f4f1','--sf2:#f8f9f6','--tx:#1a2a2c','--ln:#e2e6e2','--ac:#0a7c80'])assert.ok(canonical.includes(token),token);
 assert.match(canonical,/\.app\[data-layout-system="tier1"\]>.main>main\.cisne-reference-main\{/);
 assert.match(canonical,/padding:0!important;margin:0!important/);
 assert.match(canonical,/#cisne-reference-domain,#cisne-reference-home>\.page\{/);
 assert.match(canonical,/padding:26px 28px 40px!important/);
 assert.match(canonical,/\.app\[data-layout-system="tier1"\] \.cisne-enterprise-global-domains\{display:none!important\}/);
 assert.match(canonical,/@media\(max-width:820px\)/);
 assert.match(canonical,/\.enterprise-smart-scroll th\{/);
 assert.match(canonical,/\.enterprise-smart-scroll td\{/);
 assert.match(canonical,/\.sidebar\.mobile-open/);
 assert.equal((canonical.match(/\{/g)||[]).length,(canonical.match(/\}/g)||[]).length,'unbalanced CSS');
});
test('conflicting legacy 236px directives are removed instead of being compensated by another default',()=>{
 assert.doesNotMatch(globals,/margin-left:236px!important/);
 assert.match(sizing,/--cisne-tier1-navigation: 252px/);
 assert.match(src('app/components/enterprise/enterprise-workbench.css'),/--cisne-workbench-side:252px/);
 assert.match(shell,/useState<"compact" \| "comfortable">\("comfortable"\)/);
});
test('canonical shell stylesheet is imported last and no protected business data is manufactured',()=>{
 assert.ok(layout.trim().indexOf('cisne-reference-shell-exact.css')>layout.indexOf('cisne-reference-canonical-v3.css'));
 assert.doesNotMatch(canonical,/display:\s*none[^;]*\!important[^}]*api|mockData|fakeData/);
 assert.match(canonical,/\.app\[data-layout-system="tier1"\]>.sidebar>nav \.nav-group button\.active/);
});

test('SL29 final cascade keeps a single corporate blue topbar with legible controls',()=>{
 const tail=canonical.slice(canonical.lastIndexOf('/* SL29 CORPORATE BLUE HEADER'));
 assert.match(tail,/background:linear-gradient\(115deg,#142b4b 0%,#0d2441 65%,#091a31 100%\)!important/);
 assert.match(tail,/color:#eff6ff!important/);
 assert.match(tail,/\.enterprise-density-control,\.global-search/);
 assert.match(tail,/@media\(forced-colors:active\)/);
 assert.match(shell,/<header className="topbar">/);
 assert.equal((canonical.match(/\{/g)||[]).length,(canonical.match(/\}/g)||[]).length);
});
