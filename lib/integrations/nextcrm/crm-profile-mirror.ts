import { createHash } from 'node:crypto';
import type { NextcrmAccountProfile } from './nextcrm-http-account-verifier.ts';

/**
 * Field authority (Superlote 25):
 * ERP owns client IDs, legal/trade names, CPF/CNPJ, OS and contract states.
 * NextCRM owns only the relationship profile fields mirrored here.
 * A mirror NEVER writes into ERP clients, service_orders or contracts.
 */
export const CRM_RELATIONSHIP_FIELDS = [
  'officePhone', 'website', 'fax', 'email',
  'billingStreet', 'billingPostalCode', 'billingCity',
  'billingState', 'billingCountry',
  'shippingStreet', 'shippingPostalCode', 'shippingCity',
  'shippingState', 'shippingCountry',
  'description', 'annualRevenue', 'memberOf',
] as const;
export type CrmRelationshipField = typeof CRM_RELATIONSHIP_FIELDS[number];
export type CrmRelationshipSnapshot = Record<CrmRelationshipField, string | null>;

export function canonicalCrmRelationshipSnapshot(
  profile: NextcrmAccountProfile | null | undefined,
): CrmRelationshipSnapshot {
  if (!profile) throw new Error('NEXTCRM_PROFILE_ABSENT');
  const value = {} as CrmRelationshipSnapshot;
  for (const field of CRM_RELATIONSHIP_FIELDS) {
    const raw = profile[field];
    if (raw !== null && raw !== undefined && (typeof raw !== 'string' || raw.length > 500)) {
      throw new Error('NEXTCRM_PROFILE_FIELD_INVALID');
    }
    value[field] = raw ?? null;
  }
  return value;
}

export function digestCrmRelationshipSnapshot(snapshot: CrmRelationshipSnapshot): string {
  // The fixed field ordering is part of the reconciliation contract.
  const value = CRM_RELATIONSHIP_FIELDS.map(field => [field, snapshot[field]]);
  return createHash('sha256').update(JSON.stringify(value), 'utf8').digest('hex');
}
