import assert from 'node:assert/strict';
import test from 'node:test';
import {readFileSync} from 'node:fs';
const sql=readFileSync(new URL('../drizzle-pg/0057_nextcrm_automatic_sync.sql',import.meta.url),'utf8');
const worker=readFileSync(new URL('../lib/integrations/nextcrm/automatic-sync.ts',import.meta.url),'utf8');
const ui=readFileSync(new URL('../app/ClientsWorkspace.tsx',import.meta.url),'utf8');
const account=readFileSync(new URL('../integrations/nextcrm-bridge-overlay/app/api/internal/erp-account-update/route.ts',import.meta.url),'utf8');
test('S27 transactional outbox is produced by database triggers after committed client writes',()=>{
 assert.match(sql,/CREATE TRIGGER cisne27_client_outbox AFTER INSERT OR UPDATE ON clients/);
 assert.match(sql,/CREATE TRIGGER cisne27_identity_outbox AFTER INSERT OR UPDATE ON nextcrm_erp_identity_mappings/);
 assert.match(sql,/UNIQUE\(erp_client_id,event_kind,source_version\)/);
 assert.match(sql,/FOR EACH ROW EXECUTE FUNCTION cisne27_client_event/);
 assert.match(worker,/FOR UPDATE SKIP LOCKED/);
 assert.match(worker,/lease_until=now\(\)\+interval '40 seconds'/);
 assert.match(worker,/MAX_ATTEMPTS=5/);
 assert.match(worker,/OUTBOX_STALE/);
});
test('S27 worker enforces approved identities and signed CRM access, not public APIs or unbounded loops',()=>{
 assert.match(worker,/i.active=true AND i.verified_at IS NOT NULL/);
 assert.match(worker,/m.active=true AND m.verified_at IS NOT NULL/);
 assert.match(worker,/getNextcrmBridgeConfig/);
 assert.match(worker,/getNextcrmHttpAccountVerifier|createNextcrmHttpAccountVerifier/);
 assert.match(worker,/NEXTCRM_ACCOUNT_MISSING/);
 assert.match(worker,/sync_runtime_not_allowed|CISNE27_SYNC_RUNTIME_NOT_ALLOWED/);
 assert.doesNotMatch(worker,/fetch\(.*\/api\/clients/);
 assert.match(account,/name:"name"/);
});
test('S27 CRM-owned fields are mirrored without rewriting clients, OS or fiscal identifiers',()=>{
 assert.match(worker,/nextcrm_erp_client_profile_snapshots/);
 assert.match(worker,/nextcrm_erp_profile_sync_events/);
 assert.match(worker,/nextcrm_erp_sync_poll_cursors/);
 assert.doesNotMatch(worker,/UPDATE clients SET/);
 assert.doesNotMatch(worker,/UPDATE service_orders SET/);
 assert.match(ui,/Sincronização automática pendente/);
 assert.match(ui,/sincronização automática em processamento/i);
});

test('S27 integration overview reports actor-scoped persisted counts only and guarded CRM links',()=>{
 const api=readFileSync(new URL('../app/api/integrations/nextcrm/sync-summary/route.ts',import.meta.url),'utf8');
 assert.match(api,/requestContext\(request\)/);
 assert.match(api,/o.erp_owner_id=\$1/);
 assert.match(api,/c.owner_id=o.erp_owner_id/);
 assert.match(api,/DISTINCT ON \(o.erp_client_id\)/);
 assert.doesNotMatch(api,/SELECT \*/);
 const ui=readFileSync(new URL('../app/ClientsWorkspace.tsx',import.meta.url),'utf8');
 assert.match(ui,/Indicadores reais da integração NextCRM/);
 assert.match(ui,/api\/integrations\/nextcrm\/sync-summary/);
 assert.match(ui,/Gerencie contas, atualizações e conciliação NextCRM diretamente no CISNE ERP/);
 assert.doesNotMatch(ui,/target="_blank"|Abrir NextCRM — autenticação independente/);
 const navigation=readFileSync(new URL('../app/api/integrations/nextcrm/navigation/route.ts',import.meta.url),'utf8');
 assert.match(navigation,/moduleHash\("Clientes e propostas"\)/);
 assert.match(navigation,/accessMode:"erp_only"/);
 assert.doesNotMatch(navigation,/resolveNextcrmNavigationHref/);
});
