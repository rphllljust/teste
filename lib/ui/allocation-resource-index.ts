/** O(allocations) time; no availability is inferred from missing rows. */
export function indexAllocationsByResource<T extends {resourceType:string;resourceId:string}>(entries:readonly T[]):Map<string,T[]>{
 const index=new Map<string,T[]>();
 for(const entry of entries){
  const key=entry.resourceType+':'+entry.resourceId;
  const previous=index.get(key);
  if(previous)previous.push(entry);else index.set(key,[entry]);
 }
 return index;
}
