import {inngest} from "@/inngest/client";
import {prismadb} from "@/lib/prisma";
const UUID=/^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;
export const cisneAccountSyncReceipt=inngest.createFunction({
 id:"cisne-account-sync-receipt",name:"CISNE Account Synchronization Receipt",
 retries:3,triggers:[{event:"cisne/account.synchronized"}],
},async({event})=>{
 const d=event.data;
 if(!d||typeof d!=="object"||
  typeof d.erp_client_id!=="string"||!UUID.test(d.erp_client_id)||
  typeof d.account_id!=="string"||!UUID.test(d.account_id)||
  typeof d.tenant_key!=="string"||!/^[A-Za-z0-9_-]{3,128}$/.test(d.tenant_key)||
  !["create","update"].includes(String(d.operation))||d.schema_version!==1||
  (d.erp_event_id!==undefined&&(typeof d.erp_event_id!=="string"||!UUID.test(d.erp_event_id))))
  throw Error("CISNE_SYNC_EVENT_SCHEMA_INVALID");
 // Independently verify the durable NextCRM account. Accepting an HTTP
 // event is not enough: this job can only complete when the exact ERP
 // external reference and account row actually exist in PostgreSQL.
 const account=await prismadb.crm_Accounts.findUnique({
  where:{id:d.account_id},
  select:{id:true,external_ref:true,deletedAt:true},
 });
 if(!account||account.external_ref!==d.erp_client_id||account.deletedAt)
  throw Error("CISNE_SYNC_ACCOUNT_NOT_PERSISTED_OR_REVOKED");
 // Read the real NextCRM PostgreSQL before confirming this Inngest run.
 // Structured correlation IDs contain no names, documents or credentials.
 console.info("CISNE_INNGEST_ACCOUNT_RECEIPT_VERIFIED",JSON.stringify({
  erpEventId:d.erp_event_id??null,inngestEventId:event.id??null,
  clientId:d.erp_client_id,accountId:account.id,
 }));
 return {accepted:true,account_id:account.id,erp_event_id:d.erp_event_id??null,
  inngest_event_id:event.id??null,schema_version:1};
});
