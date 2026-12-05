import {database} from '../../../../db/raw';

export const dynamic='force-dynamic';
const headers={'Cache-Control':'no-store, private','X-Content-Type-Options':'nosniff'};

/**
 * Railway readiness: available PostgreSQL plus the deployed schema.
 * A company may legitimately have 0, 1 or many records. Company-specific
 * CNAEs, owner identities, invoices and transactions NEVER gate the health
 * of the HTTP service. Business readiness is separately audited by the
 * authenticated enterprise endpoints.
 *
 * Names are committed literals, not request input. The migration ledger is
 * queried only on the server; a broken/missing ledger returns HTTP 503.
 */
const requiredRelations=[
 'service_orders',
 'journal_entries',
 'enterprise_tenants',
 'enterprise_external_references',
 'enterprise_external_reference_events',
 'accounting_settlement_links',
 'accounting_payable_links',
 'accounting_payable_payment_links',
 'procurement_supplier_invoices',
 'enterprise_declared_cnaes',
 'cisne_erp_owner_declarations',
 'cisne_login_accounts',
 'svc_needs',
 'svc_measurement_links',
 'finance_payment_run_items',
] as const;
const requiredMigrations=[
 '0017_enterprise_tenancy_foundation',
 '0020_receivable_cash_ledger',
 '0022_native_payable_accounting',
 '0023_procurement_supplier_three_way_match',
 '0030_enterprise_external_references',
 '0031_enterprise_external_reference_review',
 '0032_enterprise_cnae_activities',
 '0033_cisne_dual_owner_declarations',
 '0036_cisne_individual_auth_and_evidence',
 '0038_service_measurement_finance_bridge',
 '0040_service_enterprise_execution_and_supply',
 '0042_cash_transfer_reversal_dates',
 '0055_enterprise_money_bigint',
] as const;
const conditions=[
 ...requiredRelations.map(name=>`to_regclass('public.${name}') IS NOT NULL`),
 ...requiredMigrations.map(id=>`EXISTS(SELECT 1 FROM public._cisne_schema_migrations WHERE id='${id}')`),
];
const readinessSql=`SELECT (${conditions.join(' AND ')}) AS ready`;

export async function GET(){
 try{
  const result=await database().prepare(readinessSql).bind().first<{ready:boolean}>();
  if(result?.ready===true){
   // Railway injects the immutable Git source SHA for this deployment.
   // Publishing the public commit identifier is safe, but it must never be
   // mistaken for a business/UAT readiness assertion.
   const candidate=process.env.RAILWAY_GIT_COMMIT_SHA||'';
   const deploymentSha=/^[0-9a-f]{40}$/i.test(candidate)?candidate.toLowerCase():null;
   return Response.json({ready:true,deploymentSha},{status:200,headers});
  }
 }catch{
  // A failing dependency is not a healthy app. Never expose internal details.
 }
 return Response.json({ready:false},{status:503,headers});
}
