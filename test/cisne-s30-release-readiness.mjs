import {readFileSync,mkdirSync,writeFileSync} from 'node:fs';
import {resolve,dirname} from 'node:path';
import {createHash} from 'node:crypto';
const file=resolve('docs/homologation/cisne-superlote30-matriz-60-criterios.md');
const text=readFileSync(file,'utf8');
const allowed=new Set(['PASS','FAIL','BLOCKED','NOT TESTED']);
const rows=[];
for(const line of text.split(/\r?\n/)){
 if(!line.startsWith('| '))continue;
 const cols=line.split('|').slice(1,-1).map(s=>s.trim());
 if(!/^(?:DOC|SYNC|ASYNC|UI|REL)-\d{2}$/.test(cols[0]||''))continue;
 const [id,domain,criterion,state,evidence,links,proof]=cols;
 if(!allowed.has(state))throw Error('INVALID_CRITERION_STATE '+id+' '+state);
 rows.push({id,domain,criterion,state,
  evidenceDescription:evidence||'',
  evidenceUrls:[...new Set([...(links||'').matchAll(/https:\/\/github\.com\/[^\s)<>]+/g)].map(m=>m[0]))],
  proofRef:proof||'',});
}
const ids=rows.map(x=>x.id),unique=new Set(ids);
if(rows.length!==60||unique.size!==60)
 throw Error('MATRIX_MUST_PRESERVE_60_UNIQUE_CRITERIA '+rows.length+'/'+unique.size);
const counts=Object.fromEntries([...allowed].map(s=>[s,rows.filter(x=>x.state===s).length]));
const unverified=rows.filter(x=>x.state==='PASS'&&
 (!x.evidenceDescription||!x.evidenceUrls.length||!x.proofRef));
const pending=rows.filter(x=>x.state!=='PASS');
const sourceHash=createHash('sha256').update(text).digest('hex');
const report={schemaVersion:1,sourceFile:'docs/homologation/cisne-superlote30-matriz-60-criterios.md',
 sourceSha256:sourceHash,generatedAt:new Date().toISOString(),
 sourceCommit:process.env.GITHUB_SHA||null,criteriaTotal:60,
 counts,scorePercent:Math.round((counts.PASS/60)*10000)/100,
 unverifiedPassIds:unverified.map(x=>x.id),
 pending:pending.map(x=>({id:x.id,state:x.state,domain:x.domain,criterion:x.criterion})),
 enterpriseReleaseDecision:pending.length===0&&unverified.length===0?'GO':'NO_GO',
 note:'Document-based acceptance inventory; PASS requires independent HML runtime and domain evidence. This tool does not promote a criterion.',
};
const out=resolve(process.env.CISNE_S30_RELEASE_REPORT||'./s30-release-readiness.json');
mkdirSync(dirname(out),{recursive:true});
writeFileSync(out,JSON.stringify(report,null,2)+'\n');
console.log(JSON.stringify({GO:report.enterpriseReleaseDecision,counts,
 scorePercent:report.scorePercent,unverifiedPassIds:report.unverifiedPassIds,
 pendingIds:pending.map(x=>x.id)}));
if(process.argv.includes('--enforce-go')&&report.enterpriseReleaseDecision!=='GO')
 throw Error('NO_GO: all 60 criteria must be proven; '+pending.length+' unresolved and '+unverified.length+' PASS missing evidence');
