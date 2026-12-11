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
// 11 Dec 2026 HML reattestation: 273 files, 168 candidate callsites, 11/11
// origin/redirect guards unchanged. Compared candidate network expressions
// against deployed 381cfccb: no new/modified call expressions; the read-only
// HML acceptance script lost one non-network line and shifted two new URL()
// line numbers (177->176, 370->369). Fresh Railway DNS/ICMP/TCP snapshot
// collected for 02:40-03:04 UTC. This digest pins the NEW audited lines;
// it is not global network enforcement and does not certify DOC-01.
const reviewedCandidateSnapshot={
 sourceFilesScanned:273,
 sourceCandidateSites:168,
 operationCounts:{fetch:23,send:5,urlConstruction:143,other:0},
 digest:'abd81b22ab3939180debacc97f0858c9a19b42fee519a15a63ecec2e17402818',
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
