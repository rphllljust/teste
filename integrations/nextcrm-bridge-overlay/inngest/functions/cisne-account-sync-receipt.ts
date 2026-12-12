import {inngest} from "@/inngest/client";
import {NonRetriableError} from "inngest";
import {prismadb} from "@/lib/prisma";
const UUID=/^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;
export const cisneAccountSyncReceipt=inngest.createFunction({
 id:"cisne-account-sync-receipt",name:"CISNE Account Synchronization Receipt",
 retries:3,triggers:[{event:"cisne/account.synchronized"}],
},async({event,runId,attempt,step})=>{
 if(typeof runId!=="string"||runId.length<8)throw Error("CISNE_INNGEST_RUN_ID_UNAVAILABLE");
 const d=event.data;
 if(!d||typeof d!=="object"||
  typeof d.erp_client_id!=="string"||!UUID.test(d.erp_client_id)||
  typeof d.account_id!=="string"||!UUID.test(d.account_id)||
  typeof d.tenant_key!=="string"||!/^[A-Za-z0-9_-]{3,128}$/.test(d.tenant_key)||
  !["create","update"].includes(String(d.operation))||d.schema_version!==1||
  (d.erp_event_id!==undefined&&(typeof d.erp_event_id!=="string"||!UUID.test(d.erp_event_id))))
  throw new NonRetriableError("CISNE_SYNC_EVENT_SCHEMA_INVALID");
 // Fail closed on tenant mismatches. The account identifier and ERP client ID
 // alone are insufficient evidence that the event belongs to this deployed
 // NextCRM instance. The check precedes every durable database operation.
 const configuredTenant=process.env.CISNE_NEXTCRM_INSTANCE_KEY??"";
 if(!/^[A-Za-z0-9_-]{3,128}$/.test(configuredTenant)||d.tenant_key!==configuredTenant)
  throw new NonRetriableError("CISNE_SYNC_TENANT_SCOPE_MISMATCH");
 // Independently verify the durable NextCRM account. Accepting an HTTP
 // event is not enough: this job can only complete when the exact ERP
 // external reference and account row actually exist in PostgreSQL.
 // Persist the account verification as a durable Inngest step, keyed by this
 // function run, before reporting business receipt evidence. A log entry
 // alone is not a finished run; the Inngest engine must still mark runId as SUCCESS.
 const receipt=await step.run("cisne-verify-persisted-account-v1",async()=>{
  const account=await prismadb.crm_Accounts.findUnique({
   where:{id:d.account_id},
   select:{id:true,external_ref:true,deletedAt:true},
  });
  // Missing durable rows may be a transient delivery race: retry safely.
  // Revocation or an incompatible ERP reference is an authorization failure,
  // not a transient transport failure. Never retry these terminal cases.
  if(!account)
   throw Error("CISNE_SYNC_ACCOUNT_NOT_PERSISTED");
  if(account.deletedAt)
   throw new NonRetriableError("CISNE_SYNC_ACCOUNT_REVOKED");
  if(account.external_ref!==d.erp_client_id)
   throw new NonRetriableError("CISNE_SYNC_ACCOUNT_REFERENCE_MISMATCH");
  return {accountId:account.id,clientId:d.erp_client_id};
 });
 // Structured correlation IDs contain no names, documents or credentials.
 // runId identifies the exact durable function execution, not just ingress.
 console.info("CISNE_INNGEST_ACCOUNT_RECEIPT_VERIFIED",JSON.stringify({
  functionId:"cisne-account-sync-receipt",runId,attempt,
  erpEventId:d.erp_event_id??null,inngestEventId:event.id??null,
  clientId:receipt.clientId,accountId:receipt.accountId,
  durableStep:"cisne-verify-persisted-account-v1",
 }));
 return {accepted:true,account_id:receipt.accountId,erp_event_id:d.erp_event_id??null,
  inngest_event_id:event.id??null,run_id:runId,
  function_id:"cisne-account-sync-receipt",schema_version:1};
});
