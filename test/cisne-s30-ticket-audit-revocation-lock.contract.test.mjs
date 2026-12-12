import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

const source=readFileSync(new URL('../app/api/orders/[id]/documents/[linkId]/ticket-audit/route.ts',import.meta.url),'utf8');
const issue=source.slice(source.indexOf('// An authorization preflight is not a durable permission.'));
assert.ok(issue.length>0,'HML issue branch must have an atomic revocation guard');

test('SYNC-08 ticket issue locks owner, mapped identity, and exact document before private CRM ticket issuance',()=>{
 assert.match(issue,/return await database\(\)\.transaction\(async query=>\{/);
 assert.match(issue,/FOR SHARE OF c,m,i,d/);
 for(const invariant of [
  "c.owner_id=$2","c.status='active'","m.instance_key=$3",
  "m.active=true","m.verified_at IS NOT NULL",
  "i.active=true","i.verified_at IS NOT NULL",
  "d.id=$4","d.service_order_id=$5","d.nextcrm_document_id=$6",
  "d.nextcrm_account_id=m.nextcrm_account_id",
 ]){
  assert.ok(issue.includes(invariant),'Missing locked authorization guard: '+invariant);
 }
 const acquired=issue.indexOf('const current=await query(');
 const authorized=issue.indexOf('const active=current.rows[0]');
 const issued=issue.indexOf('const ticket=await requestNextcrmFileTicket(');
 const returned=issue.indexOf("return respond({proof:'real-hml-minio',phase:'issue'");
 const closed=issue.indexOf('  });',returned);
 assert.ok(acquired>=0&&authorized>acquired&&issued>authorized&&returned>issued&&closed>returned,
  'Ticket must only be issued after the locked live-state query and returned inside the transaction');
});
test('SYNC-08 reject stale subject, account, version, digest and revoked document links',()=>{
 for(const check of [
  'active.accountId!==account.accountId',
  'active.subjectId!==identity.nextcrmSubjectId',
  'active.documentId!==link.nextcrm_document_id',
  'active.version!==link.document_version',
  'active.sha256!==validatedSha256',
 ])assert.ok(issue.includes(check),'Missing live document check: '+check);
 assert.match(issue,/throw new ApiError\(404,'NOT_FOUND','Documento não autorizado.'\)/);
});
test('SYNC-08 same revocation lock pattern as real browser file download',()=>{
 const download=readFileSync(new URL('../app/api/orders/[id]/documents/[linkId]/file/route.ts',import.meta.url),'utf8');
 assert.match(download,/FOR SHARE OF c,m,i,d/);
 for(const invariant of [
  'JOIN nextcrm_order_document_links d',
  'd.id=$4','d.service_order_id=$5','d.nextcrm_document_id=$6',
  'live.documentId !== link.nextcrm_document_id',
  'live.version !== link.document_version',
  'live.sha256 !== approvedSha256',
 ])assert.ok(download.includes(invariant),'Download lost atomic live-link protection: '+invariant);
 const locked=download.indexOf('const locked = await query(');
 const validated=download.indexOf('const live = locked.rows[0]');
 const transfer=download.indexOf('const ticket = await requestNextcrmFileTicket(');
 assert.ok(locked>=0&&validated>locked&&transfer>validated,
  'MinIO transfer must occur after live document lock is acquired');
 assert.match(source,/FOR SHARE OF c,m,i,d/);
 assert.ok(issue.indexOf('requestNextcrmFileTicket(')>issue.indexOf('FOR SHARE OF c,m,i,d'));
});
