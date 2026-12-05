/** Retrieves all authorized pages of an enterprise selector without first-page truncation.
 * Backend remains authoritative for tenancy, status and deterministic sorting.
 */
export async function loadEveryEnterprisePage<T extends {id:string}>(endpoint:string,signal?:AbortSignal):Promise<T[]>{
 const url=new URL(endpoint,'http://localhost');
 if(!url.pathname.startsWith('/api/'))throw Error('Origem empresarial inválida.');
 const rows:T[]=[];const seen=new Set<string>();
 for(let page=1;page<=100000;page++){
  if(signal?.aborted)throw Error('Consulta cancelada.');
  url.searchParams.set('page',String(page));
  url.searchParams.set('pageSize','50');
  const response=await fetch(url.pathname+url.search,{signal,credentials:'same-origin',cache:'no-store'});
  const data=await response.json() as {items?:T[];orders?:T[];pageInfo?:{hasMore:boolean;page?:number};error?:string};
  if(!response.ok)throw Error(data.error||'Falha na página '+page+'.');
  const batch=data.items??data.orders;
  if(!Array.isArray(batch)||typeof data.pageInfo?.hasMore!=='boolean')throw Error('Contrato de paginação inválido.');
  if(data.pageInfo.page!==undefined&&data.pageInfo.page!==page)throw Error('Página devolvida é diferente da solicitada.');
  for(const item of batch){
   if(!item||typeof item.id!=='string')throw Error('Registro sem identificador.');
   if(seen.has(item.id))throw Error('Consulta empresarial inconsistente: registro repetido em páginas diferentes. Atualize a consulta.');
   seen.add(item.id);rows.push(item);
  }
  if(!data.pageInfo.hasMore)return rows;
  if(batch.length===0)throw Error('Paginação empresarial sem avanço.');
 }
 throw Error('Limite máximo de páginas da API atingido.');
}
