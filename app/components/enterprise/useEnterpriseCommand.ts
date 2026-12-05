'use client';
import {useCallback,useRef} from 'react';

export type EnterpriseApiError={error?:string;code?:string;correlationId?:string};
export class EnterpriseRequestError extends Error{
 constructor(message:string,readonly status:number,readonly code:string,readonly correlationId?:string){super(message);}
}
export async function enterpriseApi<T>(url:string,options:RequestInit={}):Promise<T>{
 let response:Response;
 try{response=await fetch(url,{cache:'no-store',credentials:'same-origin',...options});}
 catch{throw new EnterpriseRequestError('Não foi possível conectar ao serviço. A transação pode ter sido registrada; repita com a mesma chave.',0,'NETWORK_ERROR');}
 const raw=await response.json().catch(()=>({error:'Resposta inválida do serviço empresarial.'})) as EnterpriseApiError;
 if(!response.ok)throw new EnterpriseRequestError(raw.error||'Operação indisponível.',response.status,raw.code??'HTTP_ERROR',raw.correlationId);
 return raw as T;
}
/** Keeps one idempotency key for exact retries until a committed receipt. */
export function useEnterpriseCommand(){
 const pending=useRef<{signature:string;key:string}|null>(null);
 const run=useCallback(async<T>(url:string,body:Record<string,unknown>,options:{createId?:boolean}={}):Promise<T>=>{
  const signature=JSON.stringify({url,body,createId:options.createId===true});
  if(!pending.current||pending.current.signature!==signature)
   pending.current={signature,key:crypto.randomUUID()};
  const key=pending.current.key;
  const receipt=await enterpriseApi<T>(url,{method:'POST',
   headers:{'content-type':'application/json'},
   body:JSON.stringify({...body,key,...(options.createId?{id:key}:{})})});
  pending.current=null;
  return receipt;
 },[]);
 const reset=useCallback(()=>{pending.current=null;},[]);
 return {run,reset};
}
