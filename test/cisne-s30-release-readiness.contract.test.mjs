import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {readFileSync,mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createHash} from 'node:crypto';

// REL-12: test the ACTUAL strict release switch against the checked-in 60-ID
// source without modifying the matrix or persisting generated artifacts.
test('S30 release guard cannot return GO while any formal criterion is unapproved',()=>{
 const source='docs/homologation/cisne-superlote30-matriz-60-criterios.md';
 const matrix=readFileSync(source,'utf8');
 const states=[...matrix.matchAll(/^\| ((?:DOC|SYNC|ASYNC|UI|REL)-\d{2}) \|[^\n]*?\| (PASS|FAIL|BLOCKED|NOT TESTED) \|/gm)]
  .map(m=>({id:m[1],state:m[2]}));
 assert.equal(states.length,60,'never accept a truncated 60-ID release inventory');
 assert.equal(new Set(states.map(r=>r.id)).size,60,'criteria IDs must stay unique');
 const unfinished=states.filter(r=>r.state!=='PASS');
 const temp=mkdtempSync(join(tmpdir(),'cisne-rel12-'));
 try{
  const output=join(temp,'release.json');
  const env={...process.env,CISNE_S30_RELEASE_REPORT:output};
  const observed=spawnSync(process.execPath,['test/cisne-s30-release-readiness.mjs'],{
   cwd:process.cwd(),env,encoding:'utf8'});
  assert.equal(observed.status,0,observed.stderr);
  const data=JSON.parse(readFileSync(output,'utf8'));
  assert.equal(data.sourceSha256,createHash('sha256').update(matrix).digest('hex'));
  assert.equal(data.criteriaTotal,60);
  assert.equal(Object.values(data.counts).reduce((a,b)=>a+Number(b),0),60);
  assert.deepEqual(data.pending.map(r=>r.id).sort(),unfinished.map(r=>r.id).sort());
  const eligible=unfinished.length===0&&data.unverifiedPassIds.length===0;
  assert.equal(data.enterpriseReleaseDecision,eligible?'GO':'NO_GO');
  // Enforced release mode is separate from the report-only HML workflow.
  // It MUST return nonzero for any unresolved item, even if report generation succeeds.
  const enforced=spawnSync(process.execPath,['test/cisne-s30-release-readiness.mjs','--enforce-go'],{
   cwd:process.cwd(),env,encoding:'utf8'});
  assert.equal(enforced.status===0,eligible,
   'The --enforce-go switch must enforce the document-based release decision');
  const strict=JSON.parse(readFileSync(output,'utf8'));
  assert.equal(strict.enterpriseReleaseDecision,data.enterpriseReleaseDecision);
 }finally{
  rmSync(temp,{recursive:true,force:true});
 }
});
