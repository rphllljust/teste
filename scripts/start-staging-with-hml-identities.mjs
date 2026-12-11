import {spawn} from 'node:child_process';

/**
 * Runtime entry point: never insert users, reset passwords, reactivate
 * memberships, or clear login throttles when a container restarts.
 * Identity bootstrap is a separate guarded one-time operator command:
 *   node scripts/bootstrap-staging-identities.mjs
 */
if(process.env.RAILWAY_ENVIRONMENT_NAME!=='staging')
 throw new Error('HML_START_REQUIRES_STAGING');
if(process.env.CISNE_STAGING_AUTH_MODE!=='individual')
 throw new Error('HML_START_REQUIRES_INDIVIDUAL_AUTH');

const child=spawn('pnpm',[
 'exec','vinext','start','--host','0.0.0.0',
 '--port',process.env.PORT??'8787',
],{stdio:'inherit',env:process.env});
for(const signal of ['SIGTERM','SIGINT'])
 process.on(signal,()=>{if(!child.killed)child.kill(signal);});
child.on('exit',(code,signal)=>{
 process.exitCode=code??(signal?128:1);
});
child.on('error',error=>{
 console.error('HML_RUNTIME_START_FAILED',error?.code??'unknown');
 process.exitCode=1;
});
