/**
 * Superlote 30: fail-closed inventory of outbound integration callsites.
 * STATIC evidence only. The DOC-01 HML full-allowlist criterion is NOT
 * approved merely because this audit passes.
 */
import {readFileSync,readdirSync,mkdirSync,writeFileSync} from 'node:fs';
import {join,relative,dirname,resolve} from 'node:path';
import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';

const root=resolve(process.env.GITHUB_WORKSPACE||process.cwd());
const output=resolve(process.env.CISNE_EGRESS_AUDIT_OUTPUT||join(root,'s30-egress-audit.json'));
const targets=['app/api','lib/integrations/nextcrm','integrations/nextcrm-bridge-overlay',
 'integrations/nextcrm-hml-bridge-gateway','scripts','db'];
const extensions=/\.(?:mjs|cjs|js|jsx|ts|tsx)$/;
const networkCall=/\b(?:fetch|axios|got|request|https?\.request|https?\.get|new\s+WebSocket|new\s+S3Client|new\s+URL|\.send)\s*\(/g;
const ignored=new Set(['node_modules','.git','.next','dist','build','coverage','__snapshots__']);
const files=[];
function visit(path){
 for(const ent of readdirSync(path,{withFileTypes:true})){
  if(ignored.has(ent.name))continue;
  const full=join(path,ent.name);
  if(ent.isDirectory())visit(full);
  else if(ent.isFile()&&(extensions.test(ent.name)||ent.name==='Caddyfile'))files.push(full);
 }
}
for(const target of targets)visit(join(root,target));
const checks=[
 {file:'lib/integrations/nextcrm/config.ts',name:'ERP NextCRM HML gateway pinned',re:/NEXTCRM_HML28_PRIVATE_ORIGIN\s*=\s*'http:\/\/nextcrm-gateway-hml\.railway\.internal:8080'/},
 {file:'lib/integrations/nextcrm/config.ts',name:'Bridge config matches expected origin',re:/configured\s*!==\s*expected/},
 {file:'lib/integrations/nextcrm/nextcrm-private-file-ticket.ts',name:'Ticket pins private HML gateway',re:/privateUrl\.hostname\s*===\s*'nextcrm-gateway-hml\.railway\.internal'/},
 {file:'lib/integrations/nextcrm/nextcrm-private-file-ticket.ts',name:'Ticket pins public HML MinIO',re:/nextcrm-minio-hml-homologation\.up\.railway\.app/},
 {file:'lib/integrations/nextcrm/nextcrm-private-file-ticket.ts',name:'Signed ticket matches allowed origin',re:/signed\.origin\s*!==\s*allowed\.origin/},
 {file:'lib/integrations/nextcrm/nextcrm-private-file-ticket.ts',name:'Signed ticket refuses redirects',re:/redirect:\s*'error'/},
 {file:'integrations/nextcrm-bridge-overlay/app/api/internal/erp-inngest-run-evidence/route.ts',name:'Inngest fixed internal origin',re:/nextcrm-jobs-hml\.railway\.internal/},
 {file:'integrations/nextcrm-bridge-overlay/app/api/internal/erp-inngest-run-evidence/route.ts',name:'Engine refuses redirects',re:/redirect:\s*"error"/},
 {file:'scripts/staging-ci-release-gate.mjs',name:'Release CI pins GitHub API repository',re:/CISNE_GITHUB_API\s*=\s*'https:\/\/api\.github\.com\/repos\/rphllljust\/teste\/'/},
 {file:'scripts/staging-ci-release-gate.mjs',name:'Release CI refuses redirects',re:/redirect:\s*'error'/},
 {file:'integrations/nextcrm-hml-bridge-gateway/Caddyfile',name:'HML reverse proxy pins NextCRM upstream',re:/nextcrm-web-hml\.railway\.internal/},
];
const assertions=checks.map(({file,name,re})=>({file,name,passed:re.test(readFileSync(join(root,file),'utf8'))}));
const calls=[];
for(const full of files){
 const source=readFileSync(full,'utf8');
 const path=relative(root,full).replaceAll('\\','/');
 source.split(/\r?\n/).forEach((line,index)=>{
  networkCall.lastIndex=0;
  const operations=[...line.matchAll(networkCall)].map(m=>m[0].trim());
  if(!operations.length)return;
  calls.push({file:path,line:index+1,operations,
   lineSha256:createHash('sha256').update(line.trim()).digest('hex')});
 });
}
const operationCounts={fetch:0,send:0,urlConstruction:0,other:0};
for(const site of calls)for(const op of site.operations){
 if(op==='fetch(')operationCounts.fetch++;
 else if(op==='.send(')operationCounts.send++;
 else if(op==='new URL(')operationCounts.urlConstruction++;
 else operationCounts.other++;
}
const digest=createHash('sha256').update(JSON.stringify({assertions,calls})).digest('hex');
const report={schemaVersion:1,applicationCommit:process.env.GITHUB_SHA||null,
 generatedAt:new Date().toISOString(),scope:targets,
 limitation:'Candidates include URL parsing and test scripts, NOT all actual network connections. DOC-01 still requires runtime and negative-path allowlist proof',
 sourceFilesScanned:files.length,sourceCandidateSites:calls.length,operationCounts,
 guardPassed:assertions.filter(a=>a.passed).length,requiredGuards:assertions.length,
 digest,assertions,calls};
mkdirSync(dirname(output),{recursive:true});
writeFileSync(output,JSON.stringify(report,null,2)+'\n');
console.log(JSON.stringify({sourceFilesScanned:report.sourceFilesScanned,
 sourceCandidateSites:report.sourceCandidateSites,operationCounts:report.operationCounts,guardPassed:report.guardPassed,
 requiredGuards:report.requiredGuards,digest:report.digest}));
// Fail closed when an existing candidate HTTP/S3 callsite is modified or a new
// callsite appears. This digest locks the audited source snapshot; it is NOT
// evidence that every dependency/runtime socket is covered or safe. Updating
// this baseline requires a reviewed source diff plus a fresh live HML capture.
// 11 Dec 2026 reviewed HML callsite change, sourced from failed run
// 48849412756 / immutable artifact 16556988177 (evidence.json).
// Comparison of c9791d7...40df1ee6 added exactly one candidate operation:
// lib/integrations/nextcrm/native-crm-ui.test.mjs reads app/globals.css via
// new URL('../../../app/globals.css', import.meta.url). This is a local-file
// URL constructor, NOT an outbound network connection. All 11 HML
// origin/redirect guards passed unchanged. The integrated ERP release adds
// 0059/0060 migration manifest lines; the three new URL() calls in the
// migrator still read local migration SQL files, shifted by two line numbers.
// Manually reviewed source diff + artifact: no new remote fetch/send site.
// 11 Dec 2026 HML migration preflight source review: new file
// scripts/enterprise-migration-preflight.mjs contains only fixed SELECT EXISTS
// SQL (no network calls). scripts/migrate-postgres.mjs gained an import plus
// pre-DDL SQL guard/lock lines; its three existing new URL() expressions still
// resolve local migration SQL files and shifted in line offsets. Evidence:
// exact-PR-head run 48864817433, artifact 16564387117:
// 274 files, 169 candidates, 11/11 pinned origin/redirect guards,
// fetch=23, send=5, new URL=144, other=0.
// 11 Dec 2026 read-only accounting inventory: reviewed exact source tree at
// application SHA 824c8101c8f6eb0c21151990dff9faee33aef60f, failed
// acceptance run 48886162013 / egress artifact 16574623484. Diff from the
// preceding 274-file, 169-callsite snapshot adds exactly ONE source file:
// app/api/finance/periods/exceptions/route.ts with a single
// new URL(request.url) constructor on line 15. This reads the incoming HTTP
// request path and query; it is NOT an egress connection or dynamic fetch.
// Existing HTTP destinations, S3 ticket allowlist and redirect guards are
// unchanged; all 11/11 origin/redirect assertions still PASS.
// Reviewed evidence: 275 files, 170 candidate sites, fetch=23, send=5,
// local URL constructors=145, other=0; exact report digest below.
// DOC-01 still requires separate runtime destination and negative-path proof.
// Any further source change must be independently audited again; do NOT
// weaken or bypass these fail-closed assertions.
// This is only a static source-candidate inventory; passing it NEVER
// certifies DOC-01 runtime egress or external destination allowlisting.
// 11 Dec 2026 Superlote Final #630 HML exact SHA f95c6e574275b09c8c4d38d95f6fc0f5d6c38fb5:
// [HML run 48910572423, egress artifact 16588901934] failed on the SHA
// fingerprint only. Reviewed diff of app/api/fiscal/documents/route.ts against
// HML base b8c410492b6f2610c44b6138ad25670d2027930b: its sole
// candidate 'new URL(request.url)' remains line 26 and merely parses the
// incoming request; formatting/validation changed the whole-line SHA256.
// No new fetch, send, WebSocket or S3 operation. Reviewed 275 files,
// 170 callsites, fetch=23, send=5, new URL=145, other=0, and all 11/11
// private-origin/redirect guards passed. This is STATIC scope only;
// DOC-01 runtime outbound allowlist remains unapproved without live proof.
// Keep all count/guard assertions and fail-closed digest intact.
// 12 Dec 2026, inspected exact HML deployed source 4c131970397ea5779981537c83db9280540494c7
// against previous frozen candidate snapshot. Finance PR #648 adds only
// app/api/finance/periods/integrity/route.ts (one new URL(request.url) for
// parsing caller's incoming query, not network egress), modifies the preflight
// to use READ ONLY REPEATABLE READ, and adds SQL read-only inventory in lib/.
// PR #650 modifies db/raw.ts transaction scheduling, with no network calls.
// The actual HML run 48987678978 / egress artifact 16623105354 measured:
// 276 files, 171 callsites, fetch=23, send=5, URL constructors=146,
// other=0, 11/11 strict host/redirect guards PASS. Digest below is the
// actual frozen source-lines SHA256 from that HML run, independently compared
// with the two merged PR file diffs. Does not prove any universal outbound
// firewall: DOC-01 remains NOT TESTED pending full runtime allowlist proof.
// 12 Dec 2026 HML exact SHA 8c4749fe8dffa0ab10d5248bd5e6a0f70ec73df1:
// verified release-acceptance run 48993595153, egress artifact 16625680694.
// Runtime diff vs d30cceb2 only alters three scanned source files:
// signed document ticket audit route, fixed Inngest evidence route and receipt.
// The 9 ticket-audit candidate expressions (one fetch, eight local URL
// constructors), two Inngest-evidence candidates and 11 origin/redirect
// guards are identical; ticket atomic revocation locking shifted the later
// local new URL() expressions from lines 149-166 to 184-201. Candidate
// counts 276 files / 171 sites, fetch 23, send 5, URL 146 are unchanged.
// Reconcile only the line-number-sensitive digest; DO NOT approve DOC-01
// or assume runtime network allowlist proof from this static inventory.
const reviewedCandidateSnapshot={
 sourceFilesScanned:276,
 sourceCandidateSites:171,
 operationCounts:{fetch:23,send:5,urlConstruction:146,other:0},
 digest:'cd2e63e56e8d886489616768f6a623e09ad65bd333ea87e82f792cbc4b4a1784',
};
assert.equal(report.sourceFilesScanned,reviewedCandidateSnapshot.sourceFilesScanned,
 'DOC-01: source scope changed; review new or removed files before updating the baseline');
assert.equal(report.sourceCandidateSites,reviewedCandidateSnapshot.sourceCandidateSites,
 'DOC-01: network callsite count changed; manual destination review required');
assert.deepEqual(report.operationCounts,reviewedCandidateSnapshot.operationCounts,
 'DOC-01: network API candidates changed; review callsites');
assert.equal(report.digest,reviewedCandidateSnapshot.digest,
 'DOC-01: network callsite lines changed; review diff and rerun live egress audit');

const missing=assertions.filter(a=>!a.passed);
assert.deepEqual(missing,[],'Missing HML egress guards: '+missing.map(a=>a.name).join(', '));
