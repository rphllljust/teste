/**
 * No-secrets policy diagnostics for existing Railway HML executors.
 * Never return environment variable values, credentials, actor identifiers,
 * connection strings, or expected policy literals. Only allowlisted key names.
 * This is diagnostic ONLY and cannot change authorization or start a write.
 */
const common=Object.freeze([
 ['RAILWAY_ENVIRONMENT_NAME',v=>v==='staging'],
 ['RAILWAY_ENVIRONMENT_ID',v=>v==='c241a855-68b7-4d75-a722-b6a42c8581e9'],
 ['CISNE_STAGING_AUTH_MODE',v=>v==='individual'],
 ['CISNE_HML_JOB_CONFIRM',v=>v==='STAGING_ONLY_SIGNED_UAT'],
 ['CISNE_HML_JOB_WRITE',v=>v==='EXECUTE'],
 ['CISNE_HML_EXPECT_SHA',v=>/^[0-9a-f]{40}$/i.test(v||'')],
]);
const choices=Object.freeze({
 fleet:Object.freeze([
  ['CISNE_HML_FLEET_WRITE',v=>v==='APPROVED'],
  ['CISNE_HML_PROCUREMENT_WRITE',v=>v==='DISABLED'],
  ['CISNE_HML_INVENTORY_WRITE',v=>v==='DISABLED'],
 ]),
 finance:Object.freeze([
  ['CISNE_HML_FINANCE_WRITE',v=>v==='APPROVED'],
  ['CISNE_HML_PROCUREMENT_WRITE',v=>v==='DISABLED'],
  ['CISNE_HML_INVENTORY_WRITE',v=>v==='DISABLED'],
  ['CISNE_HML_FLEET_WRITE',v=>v==='DISABLED'],
 ]),
});
export function inspectHmlWriteGates(kind,env){
 if(!Object.hasOwn(choices,kind))throw Error('NO_GO:UNRECOGNIZED_HML_GATE_KIND');
 // No object spreading, no reflection on env, no raw values.
 return [...common,...choices[kind]].flatMap(([name,allowed])=>{
  const value=env?.[name];
  return allowed(value)?[]:[{name,reason:value===undefined||value===''?'absent':'policy_mismatch'}];
 });
}
