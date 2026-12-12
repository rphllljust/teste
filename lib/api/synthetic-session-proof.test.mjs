import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {verifySyntheticOwnerSessionProof} from './synthetic-session-proof.mjs';

test('HML synthetic authentication accepts only the complete configured high-entropy proof',()=>{
 const expected='A'.repeat(32)+'-example-private-hml-test-proof';
 assert.equal(verifySyntheticOwnerSessionProof(expected,expected),true);
 assert.equal(verifySyntheticOwnerSessionProof(expected.slice(0,-1)+'X',expected),false);
 assert.equal(verifySyntheticOwnerSessionProof('X'+expected.slice(1),expected),false);
 assert.equal(verifySyntheticOwnerSessionProof('short',expected),false);
 assert.equal(verifySyntheticOwnerSessionProof(expected,'short'),false);
 assert.equal(verifySyntheticOwnerSessionProof(expected,null),false);
 assert.equal(verifySyntheticOwnerSessionProof(expected+'X'.repeat(200),expected),false);
 assert.equal(verifySyntheticOwnerSessionProof(expected,expected+'X'.repeat(200)),false);
});

test('the real staging-login route uses this guard for HML synthetic owners',()=>{
 const route=readFileSync(new URL('../../app/api/auth/staging-login/route.ts',import.meta.url),'utf8');
 assert.match(route,/import \{verifySyntheticOwnerSessionProof\} from ['"]\.\.\/\.\.\/\.\.\/\.\.\/lib\/api\/synthetic-session-proof\.mjs['"]/);
 assert.match(route,/!verifySyntheticOwnerSessionProof\(check\.data\.proof,/);
 assert.doesNotMatch(route,/check\.data\.proof\s*!==\s*process\.env/);
});

test('no usable synthetic proof fallback is published in the HML Inngest workflow',()=>{
 const workflow=readFileSync(new URL('../../.github/workflows/cisne-s30-hml-inngest-terminal.yml',import.meta.url),'utf8');
 assert.match(workflow,/CISNE_HML_S30_SYNTHETIC_SESSION_CONFIRM:\s*\$\{\{\s*secrets\.CISNE_HML_S30_SYNTHETIC_SESSION_CONFIRM/);
 assert.doesNotMatch(workflow,/HML_ONLY_S30_SYNTHETIC_SESSION_V1_\d/);
});
