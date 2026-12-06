import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {assertDeployedRelease} from './hml-assert-deployed-sha.mjs';

/** Authorized one-off staging business API operations. No direct SQL mutation. */
export async function runSignedTransactions({call,sql,step,env,runId,tenant}){
 if(env.CISNE_HML_JOB_WRITE!=='EXECUTE'||env.CISNE_HML_EXTERNAL_EFFECTS_CONFIRMED!=='INTERNAL_ONLY')
  throw Error('NO_GO: signed staging write and internal-only safety attestation required');
 if(env.RAILWAY_ENVIRONMENT_NAME!=='staging'||
  env.RAILWAY_ENVIRONMENT_ID!=='c241a855-68b7-4d75-a722-b6a42c8581e9'||
  env.CISNE_STAGING_AUTH_MODE!=='individual')
  throw Error('NO_GO: transactional writes permitted only for individual-auth staging');
 await assertDeployedRelease(env.CISNE_HML_EXPECT_SHA);
 const id=()=>randomUUID();
 const tag=runId.toLowerCase().replace(/[^a-z0-9-]/g,'').slice(0,55);
 const legalName='CISNE HML FICTICIA '+runId;
 const today=new Intl.DateTimeFormat('en-CA',{timeZone:'America/Porto_Velho',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
 const firstDay=today.slice(0,8)+'01';
 const lastDay=new Date(Date.UTC(Number(today.slice(0,4)),Number(today.slice(5,7)),0)).toISOString().slice(0,10);
 const ids={client:id(),lead:id(),opportunity:id(),proposal:id(),purchaseOrder:id(),contract:id(),need:id(),order:id(),professional:id(),
  addition:id(),measurement:id(),invoice:null,receivable:null,settlement:id(),bankStatement:id(),bankLine:id()};
 const read=async(query,params,condition,where)=>{const rows=await sql(query,params);assert.ok(condition(rows),where+' SQL evidence');return rows;};
 const send=(r,method,path,body,status)=>call(r,method,path,body,status);
 const command=(r,body,expected=200)=>send(r,'POST','/api/enterprise/tenants/'+tenant+'/service-needs/'+ids.need+'/commands',{commandKey:id(),...body},expected);
 const measure=(r,body,expected=201)=>send(r,'POST','/api/enterprise/tenants/'+tenant+'/service-needs/'+ids.need+'/measurements',body,expected);
 const src=(type,sourceId)=>send('ownerA','POST','/api/enterprise/tenants/'+tenant+'/service-needs/'+ids.need+'/commercial-origins',
   {commandKey:id(),sourceType:type,sourceId},201);
 let commercial=false,operations=false,measured=false,billed=false,settled=false,matched=false;
 try{
  // All identifiers are new; no real customer contact or tax ID is submitted.
  await send('ownerA','POST','/api/clients',{id:ids.client,data:{legalName,tradeName:null,document:null,email:null,phone:null}},201);
  await read('SELECT id,status FROM clients WHERE id=$1 AND owner_id=$2',[ids.client,env.CISNE_HML_OWNER_A_ACTOR_ID],
    r=>r.length===1&&r[0].status==='active','client');
  step('CLIENT','APROVADO','real API create and independent SQL');
  await send('ownerA','POST','/api/crm',{action:'createLead',key:id(),lead:{id:ids.lead,contactName:'Contato Homologacao',companyName:legalName,contactEmail:null,source:'manual'}},201);
  await send('ownerA','POST','/api/crm',{action:'qualifyLead',key:id(),leadId:ids.lead,expectedVersion:1,outcome:'qualified',clientId:ids.client},200);
  await send('ownerA','POST','/api/crm',{action:'createOpportunity',key:id(),opportunity:{id:ids.opportunity,leadId:ids.lead,title:'Servicos homologacao '+runId,amountCents:25000}},201);
  await send('ownerA','POST','/api/crm',{action:'changeStage',key:id(),opportunityId:ids.opportunity,expectedVersion:1,stage:'proposal'},200);
  await send('ownerA','POST','/api/crm',{action:'createDraftProposal',key:id(),opportunityId:ids.opportunity,proposalId:ids.proposal,
    expectedVersion:2,scope:'Operacao de homologacao sem efeito comercial '+runId,validUntil:'2099-12-31'},201);
  await send('ownerA','POST','/api/proposals/'+ids.proposal+'/commands',{key:id(),version:1,command:'issue'},200);
  await send('ownerA','POST','/api/proposals/'+ids.proposal+'/commands',{key:id(),version:2,command:'accept',reference:'ACEITE-FICTICIO-'+runId},200);
  await read("SELECT p.status,o.id AS opportunity_id,c.id AS client_id FROM proposals p JOIN crm_opportunity_proposals cp ON cp.proposal_id=p.id JOIN crm_opportunities o ON o.id=cp.opportunity_id JOIN clients c ON c.id=p.client_id WHERE p.id=$1 AND p.owner_id=$2",
    [ids.proposal,env.CISNE_HML_OWNER_A_ACTOR_ID],
    r=>r.length===1&&r[0].status==='accepted'&&r[0].opportunity_id===ids.opportunity&&r[0].client_id===ids.client,'crm proposal lineage');
  step('CRM_PROPOSAL','APROVADO','lead qualified, opportunity staged, proposal accepted, SQL lineage');
  await send('ownerA','POST','/api/purchase-orders',{id:ids.purchaseOrder,proposalId:ids.proposal,proposalVersion:3,
    reference:'PO-FICTICIA-'+runId,receivedDate:today},201);
  await send('ownerA','POST','/api/contracts',{id:ids.contract,proposalId:ids.proposal,proposalVersion:3,
    purchaseOrderId:ids.purchaseOrder,reference:'CONTRATO-FICTICIO-'+runId,
    terms:{scope:'Contrato sem efeitos externos '+runId,startsOn:'2020-01-01',endsOn:'2099-12-31'}},201);
  await send('ownerA','POST','/api/contracts/'+ids.contract+'/commands',{key:id(),version:1,command:'activate',signedReference:'ASSINATURA-FICTICIA-'+runId},200);
  await read("SELECT ct.status,ct.proposal_id,ct.purchase_order_id,po.proposal_id AS po_proposal FROM contracts ct JOIN purchase_orders po ON po.id=ct.purchase_order_id WHERE ct.id=$1 AND ct.owner_id=$2",
    [ids.contract,env.CISNE_HML_OWNER_A_ACTOR_ID],
    r=>r.length===1&&r[0].status==='active'&&r[0].proposal_id===ids.proposal&&r[0].purchase_order_id===ids.purchaseOrder&&r[0].po_proposal===ids.proposal,'contract PO lineage');
  step('CUSTOMER_PO_CONTRACT','APROVADO','PO, activated contract and native SQL origin links');
  commercial=true;
 }catch(e){step('COMMERCIAL_CHAIN','REPROVADO',String(e.message).slice(0,200));}
 if(commercial){
 try{
  await send('ownerA','POST','/api/enterprise/tenants/'+tenant+'/service-needs',{
   id:ids.need,commandKey:id(),channel:'contract',originRef:runId,
   clientName:legalName,contactName:'Contato Homologacao',contactEmail:null,
   serviceDescription:'Operacao tecnica ficticia sem atendimento a clientes',location:'Area de testes',
   requestedDate:'2026-12-10',priority:'normal',proposalRef:ids.proposal,
   contractRef:ids.contract,poRef:ids.purchaseOrder,commercialTerms:'Ficticio sem cobranca externa',
   commercialLimitCents:50000
  },201);
  await read("SELECT id,status,tenant_id FROM svc_needs WHERE id=$1 AND tenant_id=$2",[ids.need,tenant],
    r=>r.length===1&&r[0].status==='received','need received');
  await command('employee',{command:'start_analysis'},403);
  const eventBefore=await sql('SELECT count(*)::int AS n FROM svc_need_events WHERE need_id=$1',[ids.need]);
  await command('ownerA',{command:'start_analysis'});
  await command('employee',{command:'approve',reason:'Sem permissao'},403);
  await command('ownerB',{command:'approve',reason:'Teste aprovado por outro controlador'});
  await command('ownerA',{command:'convert',orderId:ids.order});
  await read("SELECT n.status,n.order_id,o.status AS order_status FROM svc_needs n JOIN service_orders o ON o.id=n.order_id WHERE n.id=$1 AND n.tenant_id=$2",[ids.need,tenant],
    r=>r.length===1&&r[0].status==='converted'&&r[0].order_id===ids.order&&r[0].order_status==='draft','need order conversion');
  step('NEED_DUAL_APPROVAL_OS','APROVADO','independent owners, employee 403, SQL immutable origin');
  await src('proposal',ids.proposal); await src('customer_po',ids.purchaseOrder);await src('contract',ids.contract);
  await read('SELECT source_type,source_id FROM svc_commercial_source_links WHERE need_id=$1 AND tenant_id=$2',
    [ids.need,tenant],r=>r.length===3&&r.some(x=>x.source_type==='contract'&&x.source_id===ids.contract),'service need native sources');
  step('NATIVE_COMMERCIAL_SOURCES','APROVADO','3 native references persisted to same need');
  await command('ownerA',{command:'set_plan',lines:[{kind:'hours',resourceRef:'Equipe sintética '+runId,quantityMilli:2000,unit:'h'}]});
  await command('ownerA',{command:'set_commercial_terms',id:id(),pricingMode:'global',
    globalSaleCents:25000,paymentMethod:'manual',paymentTerms:'Interno homologacao',
    maxFinancialCents:50000,maxQuantityMilli:100000});
  await command('ownerA',{command:'release'},409);
  await send('ownerB','POST','/api/commands',{id:ids.order,version:1,key:id(),command:'authorize'},201);
  await command('ownerA',{command:'release'});
  await read('SELECT status FROM svc_needs WHERE id=$1',[ids.need],r=>r.length===1&&r[0].status==='released','released need');
  step('PLAN_AUTH_RELEASE','APROVADO','plan, terms, precondition 409 and authorized release');
  // Existing employee is verified by independent SQL preflight; create a NEW professional through normal API if unlinked.
  const linked=await sql('SELECT count(*)::int AS n FROM svc_employee_links WHERE tenant_id=$1 AND employee_actor_id=$2',[tenant,env.CISNE_HML_EMPLOYEE_ACTOR_ID]);
  if(Number(linked[0]?.n)===0){
   await send('ownerA','POST','/api/professionals',{id:ids.professional,data:{
    name:'Profissional HML '+runId,registration:'HML-'+runId,specialty:'Campo',department:'Homologacao',phone:null,hourlyCost:null}},201);
   await send('ownerA','POST','/api/enterprise/tenants/'+tenant+'/employee-links',{commandKey:id(),
    employeeActorId:env.CISNE_HML_EMPLOYEE_ACTOR_ID,professionalId:ids.professional},201);
  }
  await read('SELECT professional_id FROM svc_employee_links WHERE tenant_id=$1 AND employee_actor_id=$2',
    [tenant,env.CISNE_HML_EMPLOYEE_ACTOR_ID],r=>r.length===1,'authorized employee link');
  const assignment=await command('ownerA',{command:'assign',employeeActorId:env.CISNE_HML_EMPLOYEE_ACTOR_ID});
  const assignmentId=assignment.body.assignmentId;
  assert.match(assignmentId,/^[0-9a-f-]{36}$/);
  await command('employee',{command:'start_execution',assignmentId},409);
  await command('employee',{command:'mark_viewed',assignmentId});
  await command('employee',{command:'mark_received',assignmentId});
  await command('employee',{command:'start_execution',assignmentId});
  await read('SELECT id,employee_actor_id FROM svc_assignments WHERE id=$1 AND need_id=$2',[assignmentId,ids.need],
    r=>r.length===1&&r[0].employee_actor_id===env.CISNE_HML_EMPLOYEE_ACTOR_ID,'employee assignment');
  step('EMPLOYEE_ASSIGN_EXECUTE','APROVADO','employee signed session view/receipt/start, SQL assignment');
  await command('employee',{command:'record_actual',assignmentId,id:id(),
    line:{kind:'hours',resourceRef:'Equipe sintética '+runId,quantityMilli:2000,unit:'h'}});
  await command('employee',{command:'request_additional',id:ids.addition,assignmentId,kind:'hour',
    description:'Horas extras homologacao',reason:'Teste de campo',quantityMilli:1000,unit:'h',evidenceRef:'HML-'+runId});
  await command('ownerB',{command:'decide_additional',requestId:ids.addition,decision:'approved',
    reason:'Tentativa de preço não informado',approvedInternalCostCents:2800},400);
  await read('SELECT count(*)::int AS n FROM svc_additional_decisions WHERE request_id=$1',
    [ids.addition],r=>r.length===1&&Number(r[0].n)===0,'unpriced rejected no side effect');
  await command('ownerB',{command:'decide_additional',requestId:ids.addition,decision:'approved',
    reason:'Preço validado',approvedInternalCostCents:2800,approvedSalePriceCents:4900});
  await read('SELECT decision,approved_sale_price_cents FROM svc_additional_decisions WHERE request_id=$1',
    [ids.addition],r=>r.length===1&&r[0].decision==='approved'&&Number(r[0].approved_sale_price_cents)===4900,'priced additional');
  step('ADDITIONAL_PR497','APROVADO','missing sale price HTTP400 no SQL write; priced 4900 cents persisted');
  const reportId=id();
  await command('employee',{command:'submit_work_report',id:reportId,assignmentId,
    summary:'Atividades ficticias concluidas e prontas para avaliacao interna; sem efeito externo'});
  await command('ownerB',{command:'review_work_report',reportId,decision:'accepted',reason:'Conferencia do campo'});
  await read('SELECT status FROM svc_needs WHERE id=$1 AND tenant_id=$2',[ids.need,tenant],
    r=>r.length===1&&r[0].status==='completed','accepted service need');
  operations=true;
  step('ACCEPTED_FIELD_COMPLETION','APROVADO','independent employee report and owner field acceptance');
 }catch(e){step('OPERATIONS_CHAIN','REPROVADO',String(e.message).slice(0,200));}
 }
 if(operations){
 try{
  await measure('ownerA',{action:'prepare',id:ids.measurement,commandKey:id(),
    description:'Medição auditada do atendimento fictício com valores adicionais',
    amountCents:29900});
  await read('SELECT l.measurement_id,m.amount,m.status FROM svc_measurement_links l JOIN measurements m ON m.id=l.measurement_id WHERE l.need_id=$1 AND l.tenant_id=$2',
    [ids.need,tenant],r=>r.length===1&&r[0].measurement_id===ids.measurement&&Number(r[0].amount)===2990000&&r[0].status==='draft','measurement 29900');
  await measure('ownerA',{action:'approve',measurementId:ids.measurement,commandKey:id(),
    reason:'Tentativa sem segregação',expectedVersion:1},403);
  await measure('ownerB',{action:'approve',measurementId:ids.measurement,commandKey:id(),
    reason:'Relatório e valores conferidos independentemente',expectedVersion:1});
  await read('SELECT status,version FROM measurements WHERE id=$1',[ids.measurement],
    r=>r.length===1&&r[0].status==='approved'&&Number(r[0].version)===2,'measurement approved');
  measured=true;
  step('MEASUREMENT_FOUR_EYES','APROVADO','29900 cents, maker denied 403, second owner approved in DB');
 }catch(e){step('MEASUREMENT_CHAIN','REPROVADO',String(e.message).slice(0,200));}
 }
 // Independent finance configuration is allowed only when not modifying any preexisting rule.
 if(measured){
 try{
  const rule=(type)=>send('ownerA','GET','/api/accounting/posting-rules?sourceType='+type,undefined,200);
  const currentBilling=(await rule('invoice_billing')).body.rule;
  const currentCash=(await rule('receivable_receipt')).body.rule;
  if(currentBilling&&(!currentBilling.active||currentBilling.active===0)||currentCash&&(!currentCash.active||currentCash.active===0))
   throw Error('EXISTING_INACTIVE_POSTING_RULE_REQUIRES_MANUAL_DECISION');
  if(!currentBilling||!currentCash){
   const ar=id(),revenue=id(),bank=id();
   for(const [accountId,code,type] of [[ar,'AR','asset'],[revenue,'REV','revenue'],[bank,'BANK','asset']]){
    await send('ownerA','POST','/api/accounting/accounts',{id:accountId,code:code+'-'+tag.slice(-12),name:code+' HML '+runId,type,active:true},201);
   }
   if(!currentBilling)await send('ownerA','POST','/api/accounting/posting-rules',{
    sourceType:'invoice_billing',commandKey:id(),expectedVersion:0,debitAccountId:ar,creditAccountId:revenue,active:true},201);
   if(!currentCash)await send('ownerA','POST','/api/accounting/posting-rules',{
    sourceType:'receivable_receipt',commandKey:id(),expectedVersion:0,debitAccountId:bank,creditAccountId:ar,active:true},201);
  }
  step('ACCOUNTING_RULES','APROVADO','existing active rule reused or new rule via API; no preexisting rule changed');
  const invoiceCmd={id:ids.measurement,version:2,key:id(),command:'invoice',dueDate:'2026-12-20'};
  const billing=await send('ownerB','POST','/api/commands',invoiceCmd,201);
  ids.invoice=billing.body.resource?.invoiceId;
  ids.receivable=billing.body.resource?.receivableId;
  assert.match(ids.invoice,/^[0-9a-f-]{36}$/);assert.match(ids.receivable,/^[0-9a-f-]{36}$/);
  assert.equal(String(billing.body.resource?.amount),'2990000');
  assert.equal(billing.body.resource?.accounting?.status,'auto_posted');
  await send('ownerB','POST','/api/commands',invoiceCmd,200);
  await read('SELECT i.id,i.amount,r.id AS receivable_id,r.amount AS receivable_amount FROM invoices i JOIN receivables r ON r.invoice_id=i.id WHERE i.measurement_id=$1',
    [ids.measurement],r=>r.length===1&&r[0].id===ids.invoice&&r[0].receivable_id===ids.receivable&&Number(r[0].amount)===2990000&&Number(r[0].receivable_amount)===2990000,
    'billing invoice receivable uniqueness and amounts');
  billed=true;
  step('BILLING_RECEIVABLE_GL','APROVADO','invoice/AR equal 2990000 units, idempotent billing, SQL single row, auto GL');
 }catch(e){step('BILLING_CHAIN','REPROVADO',String(e.message).slice(0,200));}
 }
 if(billed){
 try{
  const receipt={receivableId:ids.receivable,amount:'2990000',effectiveDate:today,reference:'RECEBIMENTO INTERNO '+runId,commandKey:ids.settlement};
  await send('ownerA','POST','/api/finance/receivables/settlements',receipt,201);
  await send('ownerA','POST','/api/finance/receivables/settlements',receipt,200);
  await send('ownerA','POST','/api/finance/receivables/settlements',
    {...receipt,commandKey:id()},409);
  await read("SELECT id,amount,kind FROM receivable_settlements WHERE receivable_id=$1",
    [ids.receivable],r=>r.length===1&&r[0].id===ids.settlement&&r[0].kind==='receipt'&&Number(r[0].amount)===2990000,'single real settlement');
  settled=true;step('CASH_SETTLEMENT','APROVADO','posted 2990000, replay without duplicate, second write rejected, SQL unique receipt');
 }catch(e){step('SETTLEMENT_CHAIN','REPROVADO',String(e.message).slice(0,200));}
 }
 if(settled){
 try{
  await send('ownerA','POST','/api/bank/statements',{id:ids.bankStatement,
   accountReference:'BANCO-HML-'+runId,sourceReference:'EXTRATO-SINTETICO-'+runId,
   periodStart:firstDay,periodEnd:lastDay,openingBalance:'0',closingBalance:'299,00',
   lines:[{id:ids.bankLine,externalKey:runId,bookedDate:today,amount:'299,00',
     description:'Credito bancario ficticio sem integracao externa'}]},201);
  const reconcile={key:id(),statementId:ids.bankStatement,lineId:ids.bankLine,command:'match',version:1,targetType:'receipt',targetId:ids.settlement};
  await send('ownerA','POST','/api/bank/commands',reconcile,201);
  const bank=await send('ownerA','GET','/api/bank/statements/'+ids.bankStatement+'?state=matched',undefined,200);
  assert.deepEqual(bank.body.summary,{total:1,matched:1,unmatched:0});
  await read("SELECT m.receipt_id,l.amount FROM bank_reconciliation_events m JOIN bank_statement_lines l ON l.id=m.line_id WHERE l.statement_id=$1 AND m.kind='match'",
    [ids.bankStatement],r=>r.length===1&&r[0].receipt_id===ids.settlement&&Number(r[0].amount)===2990000,'matched cash evidence');
  matched=true;step('BANK_RECONCILIATION','APROVADO','manual fictional bank statement 299.00, exact cash match and SQL');
 }catch(e){step('RECONCILIATION_CHAIN','REPROVADO',String(e.message).slice(0,200));}
 }
 if(billed){
 try{
  const led=await read(
    "SELECT i.id AS invoice_id,r.id AS receivable_id,s.id AS settlement_id,l.journal_id AS invoice_journal,sl.journal_id AS cash_journal,j.status AS invoice_status,j2.status AS cash_status FROM invoices i JOIN receivables r ON r.invoice_id=i.id JOIN receivable_settlements s ON s.receivable_id=r.id AND s.kind='receipt' JOIN accounting_invoice_links l ON l.invoice_id=i.id JOIN journal_entries j ON j.id=l.journal_id JOIN accounting_settlement_links sl ON sl.settlement_id=s.id AND sl.kind='receipt' JOIN journal_entries j2 ON j2.id=sl.journal_id WHERE i.id=$1",
    [ids.invoice],r=>r.length===1&&r[0].invoice_id===ids.invoice&&r[0].receivable_id===ids.receivable&&r[0].settlement_id===ids.settlement&&r[0].invoice_status==='posted'&&r[0].cash_status==='posted',
    'invoice and receipt posted GL origins');
  const balance=await sql('SELECT entry_id,SUM(debit) AS debit,SUM(credit) AS credit FROM journal_lines WHERE entry_id=ANY($1::text[]) GROUP BY entry_id',[[led[0].invoice_journal,led[0].cash_journal]]);
  if(balance.length!==2||balance.some(x=>String(x.debit)!==String(x.credit)))
   throw Error('JOURNAL_DEBIT_CREDIT_OUT_OF_BALANCE');
  step('ACCOUNTING_RECONCILED','APROVADO','two posted journals with equal debit/credit and SQL links');
 }catch(e){step('ACCOUNTING_CHECK','REPROVADO',String(e.message).slice(0,200));}
 }
 // Cross-company isolation tested without writing to unrelated tenant.
 try{
  const tenants=await sql("SELECT id FROM enterprise_tenants WHERE id<>$1 AND status='active' LIMIT 3",[tenant]);
  if(tenants.length){
   for(const other of tenants){
    const response=await send('employee','GET','/api/enterprise/tenants/'+other.id+'/service-needs/readiness',undefined,[403,404]);
    if(![403,404].includes(response.status))throw Error('TENANT_LEAK');
   }
   step('CROSS_TENANT_DENIAL','APROVADO','signed employee denied on other tenant(s)');
  }else step('CROSS_TENANT_DENIAL','NÃO VERIFICADO','second authorized tenant absent');
 }catch(e){step('CROSS_TENANT_DENIAL','REPROVADO',String(e.message).slice(0,160));}
 console.log('CISNE_HML_BUSINESS_IDS '+JSON.stringify({runId,
  ids:{client:ids.client,lead:ids.lead,opportunity:ids.opportunity,proposal:ids.proposal,
    purchaseOrder:ids.purchaseOrder,contract:ids.contract,need:ids.need,order:ids.order,
    additional:ids.addition,measurement:ids.measurement,invoice:ids.invoice,receivable:ids.receivable,
    settlement:ids.settlement,bankStatement:ids.bankStatement},
  amounts:{baseCents:25000,additionCents:4900,measuredCents:29900,financeUnits:2990000},
  verified:{commercial,operations,measured,billed,settled,matched}}));
 return {commercial,operations,measured,billed,settled,matched,ids};
}
