/** Latest-only GET orchestration; never retries enterprise mutations. */
export function createEnterpriseReadScope(){
 let active:AbortController|null=null;
 return {
  begin():AbortController{active?.abort();active=new AbortController();return active;},
  isCurrent(controller:AbortController):boolean{return active===controller&&!controller.signal.aborted;},
  cancel():void{active?.abort();active=null;},
 };
}
