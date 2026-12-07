import {createHash} from "node:crypto";
import {inngest} from "@/inngest/client";

/** Called only from HMAC-verified NextCRM private account handlers, after Prisma
 * successfully committed. An error returns signed 503; ERP outbox retries its
 * idempotent mutation until Inngest accepts a matching business event.
 * No secrets, names or contact details cross the event boundary.
 */
export async function emitCisneAccountSyncReceipt(input:{
  erpClientId:string;accountId:string;tenantKey:string;
  operation:"create"|"update";changes:Record<string,string|null>;sourceEventId?:string;
}):Promise<string>{
 const {erpClientId,accountId,tenantKey,operation,changes,sourceEventId}=input;
 if(sourceEventId && !/^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(sourceEventId))
  throw new Error("CISNE_SYNC_SOURCE_EVENT_INVALID");
 const hashed=createHash("sha256").update(JSON.stringify([
   tenantKey,erpClientId,accountId,operation,
   Object.entries(changes).sort(([a],[b])=>a.localeCompare(b)),
   ...(sourceEventId?[sourceEventId]:[]),
 ])).digest("hex");
 const eventId="cisne-"+hashed;
 const receipt=await inngest.send({id:eventId,name:"cisne/account.synchronized",
   data:{erp_client_id:erpClientId,account_id:accountId,tenant_key:tenantKey,
     operation,schema_version:1,...(sourceEventId?{erp_event_id:sourceEventId}:{})}});
 if(!receipt?.ids?.length)throw new Error("CISNE_SYNC_EVENT_NOT_ACCEPTED");
 return eventId;
}
