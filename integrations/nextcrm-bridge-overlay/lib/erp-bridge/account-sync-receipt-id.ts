import {createHash} from "node:crypto";

const UUID=/^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;

export type CisneSyncReceiptIdentityInput={
 tenantKey:string;
 erpClientId:string;
 accountId:string;
 operation:"create"|"update";
 changes:Record<string,string|null>;
 sourceEventId?:string;
};

/**
 * Stable Inngest ingress idempotency key for one committed ERP outbox event.
 *
 * A successful remote CREATE may be followed by an UPDATE on retry, and
 * the asserted profile fields may change between attempts. Neither can
 * create a second logical receipt for the same durable ERP outbox UUID.
 *
 * Uncorrelated, direct CRM mutations retain their existing content-hash
 * identity. Inngest's event-ID dedupe window is NOT a permanent ledger:
 * cross-window business exactly-once still needs durable persistence.
 */
export function cisneSyncReceiptEventId(input:CisneSyncReceiptIdentityInput):string{
 const {tenantKey,erpClientId,accountId,operation,changes,sourceEventId}=input;
 if(sourceEventId!==undefined&&(typeof sourceEventId!=="string"||!UUID.test(sourceEventId)))
  throw Error("CISNE_SYNC_SOURCE_EVENT_INVALID");
 const source=sourceEventId
  ? ["erp-outbox-v1",tenantKey,erpClientId.toLowerCase(),sourceEventId.toLowerCase()]
  : [tenantKey,erpClientId,accountId,operation,
     Object.entries(changes).sort(([a],[b])=>a.localeCompare(b))];
 return "cisne-"+createHash("sha256").update(JSON.stringify(source)).digest("hex");
}
