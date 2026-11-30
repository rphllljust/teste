import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {getErpTier1Readiness} from '../../lib/application/erp-tier1-readiness';

const owner=randomUUID();
type Query=Parameters<typeof getErpTier1Readiness>[0];

test('readiness last action comes from entire immutable ledger, not truncated display events',async()=>{
 const sqls:string[]=[];
 const oldAction={
  id:randomUUID(),ruleCode:'OS_CLIENT_OWNER_MISMATCH',action:'mitigation_started',
  assignedActorId:owner,actorId:owner,dueDate:null,reason:'Earlier genuine remediation',
  evidenceReference:null,createdAt:'2026-10-01T00:00:00Z'
 };
 const query:Query=async(sql,values)=>{
  sqls.push(sql);
  assert.equal(values?.[0],owner,'cross-tenant evidence query');
  if(sql.includes('SELECT DISTINCT ON (rule_code)'))return {rows:[oldAction]};
  if(sql.includes('FROM erp_readiness_actions'))return {rows:[]}; // 120-item recent timeline may omit it
  return {rows:[{n:0}]};
 };
 const data=await getErpTier1Readiness(query,owner);
 const finding=data.audit.findings.find(f=>f.code==='OS_CLIENT_OWNER_MISMATCH');
 assert.equal(finding?.lastAction?.action,'mitigation_started');
 assert.equal(finding?.lastAction?.assignedActorId,owner);
 assert.equal(data.remediationEvents.length,0);
 assert.equal(data.canIssueProductionGo,false);
 assert.ok(sqls.some(sql=>sql.includes('ORDER BY rule_code,created_at DESC,id DESC')));
 assert.equal(data.externalAcceptance.find(g=>g.id==='SEFAZ_EXTERNAL')?.status,'OUT_OF_SCOPE');
 assert.equal(data.externalAcceptance.filter(g=>g.status==='NOT_VERIFIED').length,6);
});

test('bank and procurement readiness probes only count owner and amount-consistent evidence',async()=>{
 const sqls:string[]=[];
 const q:Query=async(sql,values)=>{
  assert.equal(values?.[0],owner);
  sqls.push(sql);
  if(sql.includes('FROM erp_readiness_actions'))return {rows:[]};
  return {rows:[{n:0}]};
 };
 await getErpTier1Readiness(q,owner);
 const bank=sqls.find(sql=>sql.includes('FROM bank_reconciliation_events b')&&sql.includes('JOIN bank_statement_lines line ON line.id=b.line_id AND line.amount=s.amount'));
 assert.ok(bank);
 assert.match(bank,/line\.amount=s\.amount/);
 assert.match(bank,/bs\.actor_id=b\.actor_id/);
 assert.match(bank,/reversal\.reverses_id=s\.id/);
 const invoice=sqls.find(sql=>sql.includes('FROM procurement_supplier_invoices si')&&sql.includes('JOIN payables p ON p.id=si.payable_id'));
 assert.ok(invoice);
 assert.match(invoice,/po\.supplier_id=si\.supplier_id/);
 assert.match(invoice,/p\.amount=si\.amount/);
});
