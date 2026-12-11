import assert from 'node:assert/strict';
import {test} from 'node:test';
import {endErpSession} from '../lib/ui/erp-logout.ts';

function reply(status,body={authenticated:false}){
  return {status,ok:status>=200&&status<300,json:async()=>body};
}
test('HML logout clears only the existing staging session before redirecting',async()=>{
  const calls=[];
  const target=await endErpSession(async(path,options)=>{
    calls.push([path,options]);
    return path==='/api/auth/production-login'?reply(404):reply(200);
  });
  assert.equal(target,'/staging-login');
  assert.equal(calls.length,2);
  assert.equal(calls[1][0],'/api/auth/staging-login');
  assert.equal(calls[1][1].method,'DELETE');
  assert.equal(calls[1][1].credentials,'same-origin');
  assert.equal(calls[1][1].cache,'no-store');
  assert.equal(calls[1][1].redirect,'error');
});

test('production logout never calls the homologation endpoint',async()=>{
  const calls=[];
  const target=await endErpSession(async(path,options)=>{
    calls.push([path,options]);
    return reply(200,path==='/api/auth/production-login'&&options?.method!=='DELETE'?{authenticated:true}:{authenticated:false});
  });
  assert.equal(target,'/production-login');
  assert.deepEqual(calls.map(row=>row[0]),['/api/auth/production-login','/api/auth/production-login']);
  assert.equal(calls[1][1].method,'DELETE');
});

test('logout fails closed if the session-clearing request fails',async()=>{
  await assert.rejects(endErpSession(async(path)=>{
    return path==='/api/auth/production-login'?reply(404):reply(403,{error:'origin denied'});
  }),/Não foi possível encerrar/);
});

test('logout rejects ambiguous server confirmation and unavailable environment',async()=>{
  await assert.rejects(endErpSession(async(path)=>{
    return path==='/api/auth/production-login'?reply(404):reply(200,{authenticated:true});
  }),/não foi confirmado/);
  await assert.rejects(endErpSession(async()=>reply(503)),/Ambiente de autenticação indisponível/);
});
