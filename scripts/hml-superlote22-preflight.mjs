#!/usr/bin/env node
/**
 * The Railway staging personas are protected variables, not GitHub Actions secrets.
 * Missing prerequisites are a BLOCKED UAT (not a failed business regression).
 * Fail-closed: populated credentials are still tested by the independent HTTP jobs.
 * No value, identifier, cookie, login or secret is ever logged or written to outputs.
 */
import {appendFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';

const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const keys=[
  ['CISNE_HML_OWNER_A_LOGIN','CISNE_HML_OWNER_A_PASSPHRASE'],
  ['CISNE_HML_OWNER_B_LOGIN','CISNE_HML_OWNER_B_PASSPHRASE'],
  ['CISNE_HML_EMPLOYEE_LOGIN','CISNE_HML_EMPLOYEE_PASSPHRASE'],
];

export function inspectSignedHmlPrerequisites(env){
  const logins=keys.map(([name])=>env[name]||'');
  const strong=keys.every(([login,pass])=>typeof env[login]==='string'
    &&env[login].length>=3&&typeof env[pass]==='string'&&env[pass].length>=32);
  const credentialsReady=strong&&new Set(logins).size===3;
  const tenant=typeof env.CISNE_HML_TENANT_ID==='string'
    &&UUID.test(env.CISNE_HML_TENANT_ID);
  const uatTenant=typeof env.CISNE_HML_UAT_TENANT_ID==='string'
    &&UUID.test(env.CISNE_HML_UAT_TENANT_ID);
  const need=typeof env.CISNE_HML_UAT_NEED_ID==='string'
    &&UUID.test(env.CISNE_HML_UAT_NEED_ID);
  return Object.freeze({
    personal_ready:credentialsReady&&tenant,
    domains_ready:credentialsReady&&(tenant||uatTenant),
    journey_ready:credentialsReady&&uatTenant&&need,
  });
}

function main(){
  if(process.env.CI!=='true'||!process.env.GITHUB_OUTPUT||!process.env.GITHUB_STEP_SUMMARY)
    throw Error('NO_GO: signed-HML preflight must run in GitHub Actions only');
  const flags=inspectSignedHmlPrerequisites(process.env);
  for(const [key,ready] of Object.entries(flags))
    appendFileSync(process.env.GITHUB_OUTPUT,key+'='+(ready?'true':'false')+'\n');
  const rows=[
    ['Personal user/tenant RBAC',flags.personal_ready],
    ['Signed enterprise HTTP reads',flags.domains_ready],
    ['Existing persisted 26-stage journey',flags.journey_ready],
  ];
  const blocked=rows.filter(([,ready])=>!ready).length;
  appendFileSync(process.env.GITHUB_STEP_SUMMARY,[
    '### CISNE HML — signed prerequisites (read-only)',
    '',
    '| Gate | Actual disposition |',
    '|---|---|',
    ...rows.map(([name,ready])=>'| '+name+' | '+(ready?'AUTHORIZED TO EXECUTE':'BLOQUEADO — prerequisite not mounted')+' |'),
    '',
    '**'+blocked+' of 3 authenticated gates BLOCKED** by prerequisites, not certified as passed.',
    'The two fictitious PostgreSQL CI tests execute independently.',
    'When protected credentials and persisted IDs are mounted, signed jobs execute and real authentication/business defects still fail normally.',
    'No credentials, personal identities, cookies, tenant or document IDs are exposed.',
    '',
  ].join('\n')+'\n');
  console.log('CISNE_HML_AUTH_PREREQUISITES '+JSON.stringify({
    signedJobsReady:3-blocked,signedJobsBlocked:blocked,
    classification:blocked?'BLOQUEADO':'READY_TO_EXECUTE',
    enterpriseAcceptance: 'NOT_ATTESTED_BY_PREFLIGHT',
  }));
}
if(process.argv[1]&&fileURLToPath(import.meta.url)===process.argv[1])main();
