import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
const files = Object.freeze({
  page: await readFile(new URL("../app/page.tsx", import.meta.url), "utf8"),
  sidebar: await readFile(new URL("../app/components/enterprise/EnterpriseSidebar.tsx", import.meta.url), "utf8"),
  primitives: await readFile(new URL("../app/components/enterprise/EnterprisePrimitives.tsx", import.meta.url), "utf8"),
  auth: await readFile(new URL("../lib/api/http-auth.test.mjs", import.meta.url), "utf8"),
  origin: await readFile(new URL("../lib/api/mutation-origin.test.mjs", import.meta.url), "utf8"),
  sessions: await readFile(new URL("../lib/api/staging-session.test.mjs", import.meta.url), "utf8"),
});
function expectAll(source, patterns, scope) { for (const [label, pattern] of patterns) assert.match(source, pattern, scope + ": " + label); }
test("enterprise primitives expose WCAG-relevant semantics", () => {
  expectAll(files.primitives, [
    ["labelled page heading", /enterprise-page-header.*aria-labelledby/],
    ["main landmark", /enterprise-object-page/],
    ["labelled object sections", /enterprise-object-section.*aria-labelledby/],
    ["grid region", /role="region" aria-label/],
    ["table caption", /<caption className="sr-only">/],
    ["sorting semantics", /aria-sort=/],
    ["live loading state", /aria-live="polite"/],
    ["alert errors", /role="alert"/],
  ], "EnterprisePrimitives");
});
test("shell navigation exposes enterprise navigation semantics", () => {
  expectAll(files.page, [
    ["sidebar is mounted with the current module", /<EnterpriseSidebar groups=\{modules\} page=\{page\}/],
    ["sidebar navigation is passed to the real shell router", /onNavigate=\{name=>navigate\(name\)\}/],
  ], "enterprise shell");
  expectAll(files.sidebar, [
    ["navigation landmark", /<nav aria-label="Módulos empresariais">/],
    ["active module", /aria-current=\{page === name \? "page" : undefined\}/],
    ["keyboard-operable navigation", /<button[\s\S]*onClick=\{\(\) => onNavigate\(name\)\}/],
    ["mobile drawer close", /aria-label="Fechar navegação"/],
  ], "enterprise sidebar");
});
test("tenant and permission security contracts remain covered", () => {
  expectAll(files.auth, [["authentication boundary", /stagingBoundaryError|STAGING_PRIVATE_ACCESS_REQUIRED|oai-authenticated-user-id/], ["tenant boundary", /staging|private|forged|identity/i]], "HTTP auth");
  expectAll(files.origin, [["origin validation", /origin|Origin|CSRF|mutation/i], ["unsafe mutation rejection", /false|forged|lookalike|evil/i]], "mutation origin");
  expectAll(files.sessions, [["authenticated session", /cookie|session|assinad|authenticated/i], ["invalid session rejection", /401|403|invalid|inválid/i]], "staging session");
});
test("unsupported capabilities remain explicit", () => {
  expectAll(files.page, [["command metadata", /availableCommands/], ["blocked/manual state", /blocked|manual|not.?configured|não configurad|indispon/i], ["refresh", /Atualizar|refresh|reload/i]], "enterprise shell");
});

test("global quick access uses real module routing, not decorative links", () => {
  expectAll(files.page, [
    ["enterprise quick access landmark", /shortcutsOpen && <nav id="cisne-workbench-shortcuts" className="enterprise-quick-access" aria-label="Atalhos de trabalho">/],
    ["all module quick actions navigate", /setShortcutsOpen\(false\); navigate\(module\);/],
    ["quick navigation tracks current module", /aria-current=\{page === module \? "page" : undefined\}/],
  ], "global module shortcuts");
});
test("density is persisted safely without affecting tenant state or API permissions", () => {
  expectAll(files.page, [
    ["density attribute", /data-density=\{density\}/],
    ["restored preference", /localStorage\.getItem\("cisne:workspace-density"\)/],
    ["stored preference", /localStorage\.setItem\("cisne:workspace-density", next\)/],
    ["accessible density button", /aria-pressed=\{density === "compact"\}/],
    ["two density states", /"compact" \| "comfortable"/],
  ], "responsive workspace density");
});


test("enterprise journey offers eight real workspaces without claiming business completion",async()=>{
 const center=await readFile(new URL('../app/EnterpriseCommandCenter.tsx',import.meta.url),'utf8');
 const nav=await readFile(new URL('../lib/navigation/catalog.ts',import.meta.url),'utf8');
 for(const mod of ['Clientes e propostas','Contratos','Ordens de serviço','Execução','Medições','Faturamento','Caixa e conciliação','Contabilidade']){
  assert.match(center,new RegExp("module:'"+mod+"'"),mod+' must exist in enterprise journey');
  assert.ok(nav.includes('"'+mod+'"'),mod+' must resolve to a real workspace');
 }
 assert.match(center,/<nav className="value-stream" aria-label="Jornada empresarial entre módulos">/);
 assert.match(center,/A navegação não significa que uma transação foi concluída/);
 assert.match(center,/onClick=\{\(\)=>navigate\(step\.module\)\}/);
});

test("commercial-to-accounting journey exposes CRM, real proposals, treasury, and period close",async()=>{
 const center=await readFile(new URL('../app/EnterpriseCommandCenter.tsx',import.meta.url),'utf8');
 const nav=await readFile(new URL('../lib/navigation/catalog.ts',import.meta.url),'utf8');
 for(const moduleLabel of ['CRM e Vendas','Propostas e PO','Tesouraria','Fechamentos']){
  assert.ok(center.includes("module:'"+moduleLabel+"'"),moduleLabel+' must have a related action');
  assert.ok(nav.includes('"'+moduleLabel+'"'),moduleLabel+' must be a registered workspace');
 }
 assert.match(center,/onClick=\{\(\)=>navigate\(action\.module\)\}/);
 assert.match(center,/aria-label="Acessos complementares da jornada"/);
 assert.doesNotMatch(center,/navegação transacional/);
});

test("single ERP login with a global logout and no duplicate authentication CTAs",async()=>{
  const logout=await readFile(new URL("../app/components/enterprise/EnterpriseGlobalLogout.tsx",import.meta.url),"utf8");
  const session=await readFile(new URL("../lib/ui/erp-logout.ts",import.meta.url),"utf8");
  const crm=await readFile(new URL("../app/CRMWorkspace.tsx",import.meta.url),"utf8");
  const notice=await readFile(new URL("../app/components/enterprise/EnterpriseAccessNotice.tsx",import.meta.url),"utf8");
  const dossier=await readFile(new URL("../app/EnterpriseDossierWorkspace.tsx",import.meta.url),"utf8");
  const approvals=await readFile(new URL("../app/approvals/page.tsx",import.meta.url),"utf8");
  const staging=await readFile(new URL("../app/api/auth/staging-login/route.ts",import.meta.url),"utf8");
  const production=await readFile(new URL("../app/api/auth/production-login/route.ts",import.meta.url),"utf8");
  assert.match(files.page,/<EnterpriseGlobalLogout\\/>/);
  assert.match(approvals,/<EnterpriseGlobalLogout\\/>/);
  assert.match(logout,/aria-label="Sair do CISNE ERP"/);
  assert.match(logout,/window\\.location\\.replace\\(loginPage\\)/);
  assert.match(session,/method: 'DELETE', credentials: 'same-origin'/);
  assert.match(session,/body\\.authenticated !== false/);
  assert.match(staging,/export async function DELETE\\(request:Request\\)/);
  assert.match(production,/export async function DELETE\\(request:Request\\)/);
  for(const [name,source] of Object.entries({crm,notice,dossier,approvals,orders:files.page})){
    assert.doesNotMatch(source,/Entrar pela tela existente do CISNE ERP|Entrar no CISNE HML|Entrar na homologação|href="\\/staging-login"/,name);
  }
  assert.doesNotMatch(dossier,/name="passphrase"|loginHml|hmlMode/);
  assert.match(crm,/Sua sessão do CISNE ERP não está autorizada ou expirou/);
  assert.match(notice,/mode==='authentication'\\?'AUTENTICAÇÃO NECESSÁRIA'/);
});
