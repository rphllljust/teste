/** Fail closed on a divergent PostgreSQL allocation page. */
export type AllocationPage<T>={items:T[];pageInfo:{page:number;pageSize:number;total:number;hasMore:boolean}};
export function verifyAllocationPage<T>(value:AllocationPage<T>,requested:number):AllocationPage<T>{
 const page=value?.pageInfo;
 if(!Array.isArray(value?.items)||!page||page.page!==requested||
  !Number.isSafeInteger(page.total)||page.total<0||
  !Number.isSafeInteger(page.pageSize)||page.pageSize<1||
  typeof page.hasMore!=='boolean')
  throw Error('Página empresarial de alocações inválida.');
 if(page.hasMore&&value.items.length===0)
  throw Error('Página empresarial não avançou; dados de agenda incompletos.');
 return value;
}
