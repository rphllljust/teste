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
 const raw=await response.json().catch(()=>null) as EnterpriseApiError|null;
 if(!response.ok)throw new EnterpriseRequestError(raw?.error||'Operação indisponível.',response.status,raw?.code??'HTTP_ERROR',
  raw?.correlationId??response.headers.get('x-correlation-id')??undefined);
 if(raw===null)throw new EnterpriseRequestError('Resposta inválida do serviço. Verifique o histórico antes de reenviar.',response.status,'INVALID_RESPONSE');
 return raw as T;
}

/** One in-flight POST per exact command; preserve the key when the server may have committed. */
export function createEnterpriseMutationController(
 dispatch:<T>(url:string,payload:Record<string,unknown>)=>Promise<T>,
 generateKey:()=>string=()=>crypto.randomUUID()
){
 type Attempt={key:string;promise:Promise<unknown>|null};
 const attempts=new Map<string,Attempt>();
 const run=<T,>(url:string,body:Record<string,unknown>,options:{createId?:boolean}={}):Promise<T>=>{
  const signature=JSON.stringify({url,body,createId:options.createId===true});
  let attempt=attempts.get(signature);
  if(!attempt){attempt={key:generateKey(),promise:null};attempts.set(signature,attempt);}
  if(attempt.promise)return attempt.promise as Promise<T>;
  const current=attempt;
  const payload={...body,key:current.key,...(options.createId&&!('id' in body)?{id:current.key}:{})};
  const request=Promise.resolve().then(()=>dispatch<T>(url,payload));
  const terminal=request.then(
   result=>{if(attempts.get(signature)===current)attempts.delete(signature);return result;},
   error=>{
    // Network failures, 5xx and invalid receipts are ambiguous: retry with the same key.
    if(error instanceof EnterpriseRequestError&&error.status>=400&&error.status<500&&attempts.get(signature)===current)
     attempts.delete(signature);
    throw error;
   }
  ).finally(()=>{if(current.promise===terminal)current.promise=null;});
  current.promise=terminal;
  return terminal as Promise<T>;
 };
 return {run,reset:()=>attempts.clear()};
}
export function useEnterpriseCommand(){
 const controller=useRef<ReturnType<typeof createEnterpriseMutationController>|null>(null);
 if(!controller.current)controller.current=createEnterpriseMutationController(
  <T,>(url:string,payload:Record<string,unknown>)=>enterpriseApi<T>(url,{method:'POST',
   headers:{'content-type':'application/json'},body:JSON.stringify(payload)})
 );
 const run=useCallback(<T,>(url:string,body:Record<string,unknown>,options:{createId?:boolean}={}):Promise<T>=>
  controller.current!.run<T>(url,body,options),[]);
 const reset=useCallback(()=>controller.current!.reset(),[]);
 return {run,reset};
}
