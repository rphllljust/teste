#!/usr/bin/env node
/** CISNE isolated financial reversal and period-close enterprise acceptance.
 * All writes signed HTTP on staging with disposable synthetic references.
 * PostgreSQL connection is SET default_transaction_read_only=on.
 * The test period is one far-future day, guarded by a zero-existing-facts preflight.
 */
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {Pool} from 'pg';
import {assertDeployedRelease} from './hml-assert-deployed-sha.mjs';
const env=process.env,base='https://cisne-web-staging-staging.up.railway.app',id=()=>randomUUID(),day='2096-08-17';
const runId='CISNE-HML-FINREV-'+id().slice(0,8);
const ids={payable:id(),payment:id(),paymentReversal:id(),transfer:id(),transferReversal:id(),period:id(),blockedTransfer:id()};
const cookies={},out=[];let pool,client,failed=false;
function step(name,details){out.push(name);console.log('CISNE_HML_FINREV_STEP '+JSON.stringify({runId,name,status:'APROVADO',details}));}
const sql=async(q,params=[])=>(await client.query(q,params)).rows;
async function api(role,method,path,payload,allowed=200){
 const res=await fetch(base+path,{method,redirect:'manual',signal:AbortSignal.timeout(30000),
 headers:{Origin:base,Accept:'application/json',...(role?{Cookie:cookies[role]}:{}),...(payload===undefined?{}:{'Content-Type':'application/json'})},
 ...(payload===undefined?{}:{body:JSON.stringify(payload)})});
 const value=await res.json().catch(()=>({}));
 if(!(Array.isArray(allowed)?allowed:[allowed]).includes(res.status))
  throw Error('HTTP_'+res.status+'_EXPECTED_'+allowed+'_PATH_'+path.replaceAll(/[0-9a-f]{8}-[0-9a-f-]{27,}/ig,':id')+'_CODE_'+String(value.code||value.error||'').slice(0,80));
 return {status:res.status,value,headers:res.headers};
}
async function signin(role){
 const k=role==='ownerA'?'OWNER_A':role==='ownerB'?'OWNER_B':'EMPLOYEE';
 const login=env['CISNE_HML_'+k+'_LOGIN'],pass=env['CISNE_HML_'+k+'_PASSPHRASE'];
 assert.ok(login&&pass,'missing signed HML role '+k);
 const v=await api(null,'POST','/api/auth/staging-login',{login,passphrase:pass});
 const cookie=(v.headers.get('set-cookie')||'').split(';')[0];assert.match(cookie,/^__Host-cisne_staging=[A-Za-z0-9_.-]+$/);
 cookies[role]=cookie;assert.equal((await api(role,'GET','/api/auth/staging-login')).value.authenticated,true);
}
try{
 if(env.RAILWAY_ENVIRONMENT_NAME!=='staging'||
 env.RAILWAY_ENVIRONMENT_ID!=='c241a855-68b7-4d75-a722-b6a42c8581e9'||
 env.CISNE_STAGING_AUTH_MODE!=='individual'||env.CISNE_HML_JOB_CONFIRM!=='STAGING_ONLY_SIGNED_UAT'||
 env.CISNE_HML_JOB_WRITE!=='EXECUTE'||env.CISNE_HML_FINANCE_WRITE!=='APPROVED'||
 env.CISNE_HML_PROCUREMENT_WRITE!=='DISABLED'||env.CISNE_HML_INVENTORY_WRITE!=='DISABLED'||
 env.CISNE_HML_FLEET_WRITE!=='DISABLED'||!(/^[0-9a-f]{40}$/.test(env.CISNE_HML_EXPECT_SHA||'')))
 throw Error('NO_GO:FINANCE_ISOLATED_WRITE_GATES');
 await assertDeployedRelease(env.CISNE_HML_EXPECT_SHA);
 pool=new Pool({connectionString:env.DATABASE_URL,max:1,connectionTimeoutMillis:10000});client=await pool.connect();
 await client.query('SET default_transaction_read_only = on');
 assert.equal((await sql('SELECT current_setting($1) AS x',['default_transaction_read_only']))[0].x,'on');
 for(const role of ['ownerA','ownerB','employee'])await signin(role);
 const actor=env.CISNE_HML_OWNER_A_ACTOR_ID;
 step('SQL_READ_ONLY_AND_SIGNED_USERS','3 signed users, PostgreSQL independent read only');
 const existing=await sql("SELECT (SELECT COUNT(*)::int FROM finance_period_closes WHERE actor_id=$1 AND status='closed' AND period_start<=$2 AND period_end>=$2) AS prior_close, "+
 "(SELECT COUNT(*)::int FROM payable_payments WHERE actor_id=$1 AND effective_date=$2) AS prior_payments, "+
 "(SELECT COUNT(*)::int FROM receivable_settlements WHERE actor_id=$1 AND effective_date=$2) AS prior_receipts, "+
 "(SELECT COUNT(*)::int FROM journal_entries WHERE actor_id=$1 AND effective_date=$2) AS prior_journals", [actor,day]);
 assert.deepEqual(existing,[{prior_close:0,prior_payments:0,prior_receipts:0,prior_journals:0}],
   'NO_GO:ISOLATED_DATE_ALREADY_HAS_ENTERPRISE_DOCUMENTS');
 step('ISOLATED_FINANCE_DAY','No existing close, payment, receipt or journal in '+day);
 // A clean, new payable with its own native accrual document.
 const apCreate={id:ids.payable,supplier:'Fornecedor Ficticio '+runId,sourceReference:'HML-FINREV-'+runId,
  description:'Obrigacao sintética de reversao '+runId,amount:'9.00',dueDate:'2096-08-31'};
 await api('ownerA','POST','/api/payables',apCreate,201);
 const accrual=(await sql("SELECT p.id,p.amount,l.journal_id FROM payables p JOIN accounting_payable_links l ON l.payable_id=p.id AND l.actor_id=p.actor_id WHERE p.id=$1 AND p.actor_id=$2",[ids.payable,actor]))[0];
 assert.ok(accrual);assert.equal(Number(accrual.amount),90000);assert.ok(accrual.journal_id);
 step('PAYABLE_NATIVE_ACCRUAL','synthetic R$9 payable posted with linked GL, owner checked');
 await api('ownerB','GET','/api/payables/'+ids.payable,undefined,404);
 await api('employee','GET','/api/payables/'+ids.payable,undefined,404);
 const paid={key:ids.payment,command:'record_payment',amount:'9.00',effectiveDate:day,reference:'HML PAY '+runId};
 await api('ownerA','POST','/api/payables/'+ids.payable+'/payments',paid,201);
 await api('ownerA','POST','/api/payables/'+ids.payable+'/payments',paid,200);
 const payRows=await sql("SELECT pp.id,pp.kind,pp.amount,l.journal_id FROM payable_payments pp JOIN accounting_payable_payment_links l ON l.payment_id=pp.id WHERE pp.id=$1 AND pp.payable_id=$2",[ids.payment,ids.payable]);
 assert.equal(payRows.length,1);assert.equal(payRows[0].kind,'payment');assert.equal(Number(payRows[0].amount),90000);
 assert.ok(payRows[0].journal_id);
 step('PAYMENT_POSTED_AND_REPLAYED','one payment/one GL, idempotent 201 then 200');
 const deniedDirect=await api('ownerA','POST','/api/accounting/journals/'+payRows[0].journal_id+'/reverse',{
  commandKey:id(),effectiveDate:day,sourceReference:runId,description:'Prohibited standalone GL reversal'},409);
 assert.equal(deniedDirect.value.code,'ACCOUNTING_SOURCE_REVERSAL_REQUIRED');
 step('NO_DIRECT_JOURNAL_REVERSAL','source-linked GL requires reverse the financial source');
 await api('ownerB','POST','/api/finance/payables/payments/'+ids.payment+'/reverse',{
  commandKey:id(),effectiveDate:day,reference:runId},404);
 const reverse={commandKey:ids.paymentReversal,effectiveDate:day,reference:'HML REVERSE '+runId};
 await api('ownerA','POST','/api/finance/payables/payments/'+ids.payment+'/reverse',reverse,201);
 await api('ownerA','POST','/api/finance/payables/payments/'+ids.payment+'/reverse',reverse,200);
 const noDouble=await api('ownerA','POST','/api/finance/payables/payments/'+ids.payment+'/reverse',{
  commandKey:id(),effectiveDate:day,reference:'Second reversal prohibited '+runId},409);
 assert.equal(noDouble.value.code,'PAYMENT_ALREADY_REVERSED');
 const events=await sql("SELECT id,kind,amount,reverses_id FROM payable_payments WHERE payable_id=$1 AND actor_id=$2 ORDER BY kind",[ids.payable,actor]);
 assert.equal(events.length,2);assert.equal(events.filter(x=>x.kind==='payment').length,1);assert.equal(events.filter(x=>x.kind==='reversal').length,1);
 assert.equal(events.find(x=>x.kind==='reversal').reverses_id,ids.payment);
 const projection=(await api('ownerA','GET','/api/payables/'+ids.payable)).value.projection;
 assert.equal(projection.facts?.paidScaled,'0');assert.equal(projection.facts?.outstandingScaled,'90000');
 step('PAYMENT_REVERSED_AND_BALANCE_RESTORED','one immutable reversal, duplicate blocked, balance returns to R$9');
 const journals=await sql("SELECT e.id,e.status,e.reversal_of,SUM(l.debit)::bigint AS d,SUM(l.credit)::bigint AS c "+
 "FROM accounting_payable_payment_links p JOIN journal_entries e ON e.id=p.journal_id "+
 "JOIN journal_lines l ON l.entry_id=e.id WHERE p.payment_id=ANY($1::text[]) GROUP BY e.id,e.status,e.reversal_of",[ [ids.payment,ids.paymentReversal] ]);
 assert.equal(journals.length,2);assert.ok(journals.every(x=>x.status==='posted'&&Number(x.d)===90000&&Number(x.c)===90000));
 assert.equal(journals.filter(x=>x.reversal_of).length,1);assert.equal(journals.find(x=>x.reversal_of).reversal_of,payRows[0].journal_id);
 step('PAYMENT_REVERSAL_GL','two balanced payment journals, reversal references original journal');
 const transfer={id:ids.transfer,fromAccountReference:'HML-FROM-'+runId,
  toAccountReference:'HML-TO-'+runId,amount:'2.00',effectiveDate:'2026-12-04',reference:runId};
 await api('ownerA','POST','/api/finance/transfers',transfer,201);
 const trxReversal={commandKey:ids.transferReversal,effectiveDate:'2026-12-04',reference:'REVERSAO '+runId};
 await api('ownerA','POST','/api/finance/transfers/'+ids.transfer+'/reverse',trxReversal,201);
 await api('ownerA','POST','/api/finance/transfers/'+ids.transfer+'/reverse',trxReversal,200);
 const cashRow=(await sql('SELECT status,amount,reversal_id,reversal_effective_date FROM cash_transfers WHERE id=$1 AND actor_id=$2',[ids.transfer,actor]))[0];
 assert.equal(cashRow.status,'reversed');assert.equal(cashRow.reversal_id,ids.transferReversal);assert.equal(Number(cashRow.amount),20000);
 await api('ownerA','POST','/api/finance/transfers/'+ids.transfer+'/reverse',{commandKey:id(),effectiveDate:'2026-12-04',reference:'NO SECOND'},409);
 step('TRANSFER_REVERSAL','source transfer updated to reversed, permanent reversal id, replay stable');
 const preview=(await api('ownerA','GET','/api/finance/periods/preflight?periodStart='+day+'&periodEnd='+day)).value;
 assert.equal(preview.canClose,true,'must not close a period with unposted/invalid linked facts');
 assert.equal(preview.tier1Readiness?.blockers?.length,0);
 const overlapBefore=await sql('SELECT COUNT(*)::int AS n FROM finance_period_closes WHERE actor_id=$1 AND period_start<=$2 AND period_end>=$2',[actor,day]);
 assert.equal(overlapBefore[0].n,0);
 step('CLOSE_PREFLIGHT','period '+day+' all journal/payment origin checks and zero existing closes');
 const close={id:ids.period,periodStart:day,periodEnd:day,reference:'HML ISOLATED DATE '+runId};
 await api('ownerA','POST','/api/finance/periods/close',close,201);
 await api('ownerA','POST','/api/finance/periods/close',close,200);
 const period=(await sql("SELECT id,status,actor_id FROM finance_period_closes WHERE id=$1",[ids.period]))[0];
 assert.equal(period.status,'closed');assert.equal(period.actor_id,actor);
 const audit=await sql("SELECT COUNT(*)::int AS n FROM finance_audit_events WHERE entity_id=$1 AND action='period_closed'",[ids.period]);
 assert.equal(audit[0].n,1);
 const conflicting=await api('ownerA','POST','/api/finance/periods/close',{
  ...close,id:id(),reference:'overlap attempt '+runId},409);
 assert.equal(conflicting.value.code,'FINANCE_PERIOD_OVERLAP');
 step('CLOSE_ATOMIC_IDEMPOTENT','one closed period, one audit event, replay 200 and overlap 409');
 const incompatible=await api('ownerA','POST','/api/finance/transfers',{
  id:ids.blockedTransfer,fromAccountReference:'HML A',toAccountReference:'HML B',
  amount:'1.00',effectiveDate:day,reference:'blocked by closed month'},409);
 assert.equal(incompatible.value.code,'FINANCE_PERIOD_CLOSED');
 assert.equal((await sql('SELECT COUNT(*)::int AS n FROM cash_transfers WHERE id=$1',[ids.blockedTransfer]))[0].n,0);
 const closedReverse=await api('ownerA','POST','/api/finance/payables/payments/'+ids.payment+'/reverse',{
  commandKey:id(),effectiveDate:'2096-08-18',reference:'attempt after closed original'},409);
 assert.equal(closedReverse.value.code,'ACCOUNTING_CLOSED_ORIGIN');
 step('CLOSED_PERIOD_GUARDS','new posting and later-dated reversal of closed source rejected without inserts');
 const integrity=(await api('ownerA','GET','/api/enterprise/transaction-integrity')).value;
 assert.equal(integrity.summary?.criticalRecords,0);
 step('SIXTEEN_ENTERPRISE_RULES','zero critical records after reversal and isolated close');
 console.log('CISNE_HML_FINREV_VERDICT '+JSON.stringify({runId,sha:env.CISNE_HML_EXPECT_SHA,result:'APROVADO',approved:out.length,failed:0,ids,periodDay:day}));
}catch(error){
 failed=true;console.log('CISNE_HML_FINREV_FAILURE '+JSON.stringify({runId,error:String(error?.message||error).slice(0,270)}));
 console.log('CISNE_HML_FINREV_VERDICT '+JSON.stringify({runId,sha:env.CISNE_HML_EXPECT_SHA||'',result:'REPROVADO',approved:out.length,failed:1,ids,periodDay:day}));
}finally{
 if(client){await client.query('RESET default_transaction_read_only').catch(()=>{});client.release();}
 if(pool)await pool.end().catch(()=>{});
 if(failed)process.exitCode=1;
}
