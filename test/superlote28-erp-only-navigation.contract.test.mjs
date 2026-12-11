import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';

const read = path => readFileSync(new URL('../'+path,import.meta.url),'utf8');
const crm = read('app/CRMWorkspace.tsx');
const clients = read('app/ClientsWorkspace.tsx');
const navigation = read('app/api/integrations/nextcrm/navigation/route.ts');
const profile = read('app/api/clients/[id]/nextcrm/route.ts');
const accountWrite = read('app/api/clients/[id]/nextcrm/profile/route.ts');
const login = read('app/api/auth/staging-login/route.ts');

test('ERP is the only operator-facing UI and keeps its existing sign-in page', () => {
  assert.match(crm,/onClick=\{\(\)=>onClients\(\)\}/);
  assert.match(crm,/Contas NextCRM no ERP/);
  assert.match(crm,/returnToErpLogin/);
  assert.match(crm,/window\.location\.assign\(production\?'\/production-login':'\/staging-login'\)/);
  assert.doesNotMatch(crm,/authClient\.signIn|onSubmit=\{e=>void login\(e\)\}|nextcrmEntry|target="_blank"/);
  assert.doesNotMatch(clients,/nextcrm-gateway-production\.up\.railway\.app|Abrir NextCRM — autenticação independente|target="_blank"/);
  assert.match(clients,/Gerencie contas, atualizações e conciliação NextCRM diretamente no CISNE ERP/);
  assert.match(login,/validateStagingSession/);
});

test('server-side NextCRM navigation requires ERP session and approved identity, emits only internal route', () => {
  assert.match(navigation,/requestContext\(request\)/);
  assert.match(navigation,/m\.status|active=true AND verified_at IS NOT NULL/);
  assert.match(navigation,/erp_actor_id=\$1 AND instance_key=\$2/);
  assert.match(navigation,/moduleHash\("Clientes e propostas"\)/);
  assert.match(navigation,/accessMode:"erp_only"/);
  assert.match(navigation,/sso:false/);
  assert.doesNotMatch(navigation,/resolveNextcrmNavigationHref|https:\/\/nextcrm-gateway-/);
});

test('client CRM calls remain same-origin ERP session gated and private signed NextCRM bridge',()=>{
  assert.match(clients,/fetch\('\/api\/clients\/'\+encodeURIComponent\(id\)\+'\/nextcrm'/);
  assert.match(profile,/requestContext\(request\)/);
  assert.match(profile,/createNextcrmHttpAccountVerifier\(getNextcrmBridgeConfig\(\)\)/);
  assert.match(accountWrite,/requestContext\(request,\s*true\)/);
  assert.doesNotMatch(clients,/document\.cookie|localStorage|sessionStorage/);
});

test('NextCRM sign-up never silently promotes the first registrant to administrator',()=>{
  const auth = read('integrations/nextcrm-bridge-overlay/lib/auth.ts');
  assert.match(auth,/defaultValue: "user"/);
  assert.match(auth,/defaultValue: isDemo \? "ACTIVE" : "PENDING"/);
  assert.match(auth,/if \(count > 1 && !isDemo\)/);
  assert.doesNotMatch(auth,/role:\s*["']admin["']\s*,\s*userStatus:\s*["']ACTIVE["']/);
  assert.match(auth,/newUserNotify\(dbUser\)/);
});
