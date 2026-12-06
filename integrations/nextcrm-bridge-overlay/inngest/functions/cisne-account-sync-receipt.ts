import {inngest} from "@/inngest/client";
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
  !["create","update"].includes(String(d.operation))||d.schema_version!==1)
  throw Error("CISNE_SYNC_EVENT_SCHEMA_INVALID");
 // The private bridge has already authorized the mutation and persisted the
 // NextCRM row before emission. This function confirms Inngest execution
 // without writing to ERP or NextCRM or launching optional AI embeddings.
 return {accepted:true,account_id:d.account_id,schema_version:1};
});
