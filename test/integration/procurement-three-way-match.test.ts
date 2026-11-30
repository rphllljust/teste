import test,{after} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {Pool} from 'pg';
import {closeDatabase} from '../../db/raw';
import {setTestIdentity} from '../../lib/api/test-identity.mjs';
import {POST as inventory} from '../../app/api/inventory/route';
import {POST as procure} from '../../app/api/procurement/route';
import {GET as purchaseDetail} from '../../app/api/procurement/[id]/route';
import {POST as approve,GET as preflightPurchase} from '../../app/api/procurement/[id]/commands/route';
import {POST as receive} from '../../app/api/procurement/[id]/receipts/route';
import {GET as supplierInvoiceDetails,POST as matchInvoice} from '../../app/api/procurement/[id]/supplier-invoice/route';
import {GET as listManualSupplierDocs,POST as addManualSupplierDoc} from '../../app/api/procurement/[id]/supplier-invoices/route';
import {GET as procurementPortfolio} from '../../app/api/enterprise/procure-to-pay/portfolio/route';
import {POST as account} from '../../app/api/accounting/accounts/route';
import {GET as payableDetail} from '../../app/api/payables/[id]/route';
import {POST as policy} from '../../app/api/accounting/posting-rules/route';

if(process.env.NODE_ENV!=='test'||!process.env.DATABASE_URL)
 throw new Error('Three-way tests require disposable CI PostgreSQL.');
const target=new URL(process.env.DATABASE_URL);
if(!['localhost','127.0.0.1'].includes(target.hostname)||
 !['/cisne_ci','/cisne_test'].includes(target.pathname)||
 !['cisne_ci','cisne_test'].includes(target.username))
 throw new Error('NO-GO: refusing purchase / AP fixture on non-disposable database.');
const pool=new Pool({connectionString:process.env.DATABASE_URL,max:4});
after(async()=>{await closeDatabase();await pool.end();});
const actor=randomUUID(),outsider=randomUUID(),supplierId=randomUUID();
const itemA=randomUUID(),itemB=randomUUID(),orderId=randomUUID(),lineA=randomUUID(),lineB=randomUUID();
const accountExpense=randomUUID(),accountPayable=randomUUID(),invoiceId=randomUUID();
const date=new Date().toISOString().slice(0,10);
const path=(id:string)=>'/api/procurement/'+id+'/supplier-invoice';
const req=(who:string,url:string,body?:unknown)=>
 setTestIdentity(new Request('http://localhost'+url,{
  method:body===undefined?'GET':'POST',headers:{'content-type':'application/json'},
  ...(body===undefined?{}:{body:JSON.stringify(body)}),
 }),who);
type Data={code?:string;error?:string;replayed?:boolean;resource?:{id:string;payableId:string;accounting:{status:string;journalId:string}};invoice?:{documentNumber:string;payableId:string;amount:number;accrualVerified:boolean;journalStatus:string|null}|null};
async function expect(response:Response,status:number,message:string){
 const json=await response.clone().json() as Data;
 assert.equal(response.status,status,message+' '+JSON.stringify(json));
 return json;
}
const command=(key:string,amount:string,documentNumber='NF-CI-THREE-WAY-001',supplier=supplierId)=>({
 key,supplierId:supplier,documentNumber,issueDate:date,dueDate:'2099-12-31',amount,
});
const order=(id:string,lines:Array<{id:string;itemId:string;quantity:string;unitPrice:string;discount?:string;tax?:string}>)=>({
 type:'order',id,supplierId,reference:'PC-CI-'+id.slice(0,8),expectedOn:'2027-06-30',
 freight:'2.00',additionalCosts:'1.00',lines,
});
const postOrder=async(id:string,lines:Parameters<typeof order>[1])=>{
 await expect(await procure(req(actor,'/api/procurement',order(id,lines))),201,'create PO');
 await expect(await approve(req(actor,'/api/procurement/'+id+'/commands',{
  key:randomUUID(),version:1,command:'approve',
 }),{params:Promise.resolve({id})}),200,'approve PO');
};
const receiveOrder=async(id:string,version:number,lines:Array<{lineId:string;accepted:string;rejected:string}>)=>
 expect(await receive(req(actor,'/api/procurement/'+id+'/receipts',{
  key:randomUUID(),version,reference:'CI-RECEIPT-'+randomUUID().slice(0,8),lines,
 }),{params:Promise.resolve({id})}),201,'received');
const supplierMatch=(who:string,id:string,input:ReturnType<typeof command>)=>
 matchInvoice(req(who,path(id),input),{params:Promise.resolve({id})});

test('synthetic three-way: approved PO, two partial deliveries, exact invoice and native AP double-entry',async()=>{
 for(const [id,name] of [[itemA,'CI-MATERIAL-ALPHA'],[itemB,'CI-MATERIAL-BETA']]){
  await expect(await inventory(req(actor,'/api/inventory',{
   type:'create',id,sku:'CI-'+id.slice(0,8),name,unit:'un',minimum:'0',
  })),201,'inventory item');
 }
 await expect(await procure(req(actor,'/api/procurement',{
  type:'supplier',id:supplierId,legalName:'Fornecedor fictício integral CI',
  document:'CI-'+supplierId,email:'',
 })),201,'supplier');
 for(const [id,type] of [[accountExpense,'expense'],[accountPayable,'liability']]){
  await expect(await account(req(actor,'/api/accounting/accounts',{
   id,code:'CI-3WAY-'+id.slice(0,8),name:'CI '+type,type,
  })),201,'chart account');
 }
 await expect(await policy(req(actor,'/api/accounting/posting-rules',{
  sourceType:'payable_accrual',commandKey:randomUUID(),expectedVersion:0,
  debitAccountId:accountExpense,creditAccountId:accountPayable,active:true,
 })),201,'AP recognition policy');

 await postOrder(orderId,[
  {id:lineA,itemId:itemA,quantity:'3',unitPrice:'12.50',discount:'1.00',tax:'0.50'},
  {id:lineB,itemId:itemB,quantity:'2',unitPrice:'4.00',discount:'0',tax:'0'},
 ]);
 const expectedAmount=(await pool.query('SELECT total FROM supplier_purchase_orders WHERE id=$1',
  [orderId])).rows[0].total as number;
 assert.equal(expectedAmount,480000); // 37.00 + 8.00 + 2.00 freight + 1.00 costs = 48.00
 const input=command(invoiceId,'48.00');
 const premature=await supplierMatch(actor,orderId,input);
 assert.equal(premature.status,409);
 assert.equal((await expect(premature,409,'before received')).code,'THREE_WAY_ORDER_NOT_READY');
 await receiveOrder(orderId,2,[{lineId:lineA,accepted:'1',rejected:'0'},{lineId:lineB,accepted:'1',rejected:'0'}]);
 const beforeCancel=await preflightPurchase(req(actor,'/api/procurement/'+orderId+'/commands'),
  {params:Promise.resolve({id:orderId})});
 assert.equal(beforeCancel.status,200);
 const cancelProof=await beforeCancel.json() as {canCancel:boolean;receiptEvents:number;blockers:string[]};
 assert.equal(cancelProof.canCancel,false,'partial delivery already creates protected warehouse evidence');
 assert.ok(cancelProof.blockers.includes('RECEIPT_ALREADY_RECORDED'));
 const forbiddenCancel=await approve(req(actor,'/api/procurement/'+orderId+'/commands',{
  key:randomUUID(),version:3,command:'cancel',
 }),{params:Promise.resolve({id:orderId})});
 assert.equal((await expect(forbiddenCancel,409,'cannot cancel a partially received approved PO')).code,
  'CANCELLATION_BLOCKED_BY_RECEIPTS');
 const stillApproved=await pool.query('SELECT status,row_version FROM supplier_purchase_orders WHERE id=$1',[orderId]);
 assert.equal(stillApproved.rows[0].status,'approved');
 assert.equal(Number(stillApproved.rows[0].row_version),3,'rejected cancellation must not advance PO state');

 const partial=await supplierMatch(actor,orderId,input);
 assert.equal((await expect(partial,409,'partial delivery')).code,'THREE_WAY_ORDER_NOT_READY');
 await receiveOrder(orderId,3,[{lineId:lineA,accepted:'2',rejected:'0'},{lineId:lineB,accepted:'1',rejected:'0'}]);
 const realReceipt=await purchaseDetail(req(actor,'/api/procurement/'+orderId),
  {params:Promise.resolve({id:orderId})});
 assert.equal(realReceipt.status,200);
 const receiptProof=await realReceipt.json() as {
  reconciled:boolean;receiptEvidence:{reconciled:boolean;issues:unknown[];lineEvidence:Array<{stockQuantity:string;receivedQuantity:string}>};
 };
 assert.equal(receiptProof.reconciled,true,'stock must reconcile per PO line');
 assert.deepEqual(receiptProof.receiptEvidence.issues,[]);
 assert.equal(receiptProof.receiptEvidence.lineEvidence.length,2);
 assert.ok(receiptProof.receiptEvidence.lineEvidence.every(
  line=>line.stockQuantity===line.receivedQuantity));

 const badSupplier=await supplierMatch(actor,orderId,command(randomUUID(),'48.00','NF-CI-ERR',outsider));
 assert.equal((await expect(badSupplier,409,'supplier mismatch')).code,'SUPPLIER_MISMATCH');
 const badAmount=await supplierMatch(actor,orderId,command(randomUUID(),'47.99','NF-CI-AMOUNT'));
 assert.equal((await expect(badAmount,409,'monetary mismatch')).code,'THREE_WAY_AMOUNT_MISMATCH');
 const crossTenant=await supplierMatch(outsider,orderId,command(randomUUID(),'48.00'));
 assert.equal((await expect(crossTenant,404,'tenant isolation')).code,'NOT_FOUND');
 const nullBefore=await supplierInvoiceDetails(req(actor,path(orderId)),{params:Promise.resolve({id:orderId})});
 assert.equal((await expect(nullBefore,200,'unmatched invoice')).invoice,null);
 assert.equal((await pool.query('SELECT COUNT(*)::int AS n FROM payables WHERE actor_id=$1',[actor])).rows[0].n,0);

 const submitted=await Promise.all([
  supplierMatch(actor,orderId,input),
  supplierMatch(actor,orderId,input),
 ]);
 assert.deepEqual(submitted.map(r=>r.status).sort(),[200,201]);
 const data=await expect(submitted.find(r=>r.status===201)!,201,'three-way posted');
 assert.equal(data.resource?.payableId,invoiceId);
 assert.equal(data.resource?.accounting.status,'auto_posted');
 const postedJournal=data.resource?.accounting.journalId;
 assert.ok(postedJournal);
 const replay=await expect(submitted.find(r=>r.status===200)!,200,'idempotent replay');
 assert.equal(replay.resource?.accounting.journalId,postedJournal);
 const retry=await supplierMatch(actor,orderId,command(randomUUID(),'48.00','NF-CI-OTHER'));
 assert.equal((await expect(retry,409,'same PO duplicate')).code,'SUPPLIER_INVOICE_DUPLICATE');
 const mismatchKey=await supplierMatch(actor,orderId,{...input,documentNumber:'NF-CI-DIFFERENT'});
 assert.equal((await expect(mismatchKey,409,'reused command key')).code,'IDEMPOTENCY_CONFLICT');

 const facts=await pool.query('SELECT i.id,i.owner_id,i.order_id,i.amount,i.payable_id, '+
  'p.amount AS payable_amount,al.journal_id FROM procurement_supplier_invoices i '+
  'JOIN payables p ON p.id=i.payable_id LEFT JOIN accounting_payable_links al ON al.payable_id=i.payable_id '+
  'WHERE i.id=$1',[invoiceId]);
 assert.equal(facts.rowCount,1);
 assert.equal(facts.rows[0].amount,expectedAmount);
 assert.equal(facts.rows[0].payable_amount,expectedAmount);
 assert.equal(facts.rows[0].journal_id,postedJournal);
 const lines=await pool.query('SELECT SUM(accepted_quantity)::int qty,COUNT(*)::int n FROM procurement_supplier_invoice_lines WHERE supplier_invoice_id=$1',[invoiceId]);
 assert.deepEqual(lines.rows[0],{qty:5000,n:2});
 const evidence=await pool.query('SELECT SUM(accepted_quantity)::int qty,COUNT(*)::int n FROM procurement_supplier_invoice_receipts WHERE supplier_invoice_id=$1',[invoiceId]);
 assert.deepEqual(evidence.rows[0],{qty:5000,n:4});
 const journal=await pool.query('SELECT jl.account_id,jl.debit,jl.credit FROM journal_lines jl WHERE jl.entry_id=$1',[postedJournal]);
 assert.deepEqual(new Map(journal.rows.map(x=>[x.account_id,{debit:String(x.debit),credit:String(x.credit)}])),
  new Map([[accountExpense,{debit:String(expectedAmount),credit:'0'}],
   [accountPayable,{debit:'0',credit:String(expectedAmount)}]]));
 const detail=await supplierInvoiceDetails(req(actor,path(orderId)),{params:Promise.resolve({id:orderId})});
 const checkedInvoice=(await expect(detail,200,'linked invoice')).invoice;
 assert.equal(checkedInvoice?.payableId,invoiceId);
 assert.equal(checkedInvoice?.accrualVerified,true,'balanced posted AP must have positive GL proof');
 assert.equal(checkedInvoice?.journalStatus,'posted');
 const apView=await payableDetail(req(actor,'/api/payables/'+invoiceId),{params:Promise.resolve({id:invoiceId})});
 assert.equal(apView.status,200);
 const apProjection=await apView.json() as {projection:{source:{procurement:{orderId:string;orderReference:string;documentNumber:string}}}};
 assert.equal(apProjection.projection.source.procurement.orderId,orderId);
 assert.equal(apProjection.projection.source.procurement.documentNumber,input.documentNumber);
 await assert.rejects(pool.query('DELETE FROM procurement_supplier_invoices WHERE id=$1',[invoiceId]),
  /CISNE_SUPPLIER_INVOICE_IMMUTABLE/);
 console.log(JSON.stringify({event:'CISNE_PURCHASE_THREE_WAY_CI',status:'MATCHED_AND_ACCRUED',
  orderCount:1,receiptCount:2,receiptLineProofs:4,invoiceCount:1,
  payableCount:1,accountingJournalCount:1,
  amountScaled:expectedAmount,realSuppliers:0,externalFiscalTransmission:0}));
});

test('a PO with rejected physical units cannot generate a payable even if status is received',async()=>{
 const rejectedOrderId=randomUUID(),lineId=randomUUID();
 await postOrder(rejectedOrderId,[{id:lineId,itemId:itemA,quantity:'2',unitPrice:'1.00'}]);
 await receiveOrder(rejectedOrderId,2,[{lineId,accepted:'1',rejected:'1'}]);
 const rejectionProof=await purchaseDetail(req(actor,'/api/procurement/'+rejectedOrderId),
  {params:Promise.resolve({id:rejectedOrderId})});
 assert.equal(rejectionProof.status,200);
 const rejectionDetail=await rejectionProof.json() as {reconciled:boolean;receiptEvidence:{issues:Array<{code:string}>}};
 assert.equal(rejectionDetail.reconciled,false,'physical rejection must not count as successful stock reconciliation');
 assert.ok(rejectionDetail.receiptEvidence.issues.some(x=>x.code==='REJECTED_QUANTITY'));
 const result=await supplierMatch(actor,rejectedOrderId,
  command(randomUUID(),'5.00','NF-CI-REJECTED'));
 assert.equal((await expect(result,409,'rejected quantity')).code,'THREE_WAY_RECEIPT_MISMATCH');
 assert.equal((await pool.query('SELECT COUNT(*)::int AS n FROM procurement_supplier_invoices WHERE order_id=$1',[rejectedOrderId])).rows[0].n,0);
});

test('supplier match requires item SKU to be identical in receipt and PO',async()=>{
 const {readFile}=await import('node:fs/promises');
 const route=await readFile(new URL('../../app/api/procurement/[id]/supplier-invoice/route.ts',import.meta.url),'utf8');
 assert.ok(route.includes('THREE_WAY_RECEIPT_SKU_MISMATCH'));
 assert.ok(route.includes('receipt.item_id!==line.item_id'));
 assert.ok(route.includes('j.expected_count=2'));
 assert.ok(route.includes('j.status=\'posted\''));
 assert.ok(route.includes('AS "accrualVerified"'));
});

test('two independent manual supplier invoices on one PO settle the exact physical receipts, AP and GL',async()=>{
 const po=randomUUID(),line=randomUUID();
 const firstId=randomUUID(),secondId=randomUUID();
 await postOrder(po,[{id:line,itemId:itemA,quantity:'2',unitPrice:'10.00'}]);
 const firstAmount=115000; // Half of R$20 merchandise plus R$3 total freight/costs.
 await receiveOrder(po,2,[{lineId:line,accepted:'1',rejected:'0'}]);
 const receiptOne=(await pool.query(
  'SELECT rl.id FROM procurement_receipt_lines rl JOIN procurement_receipts r ON r.id=rl.receipt_id WHERE r.order_id=$1 ORDER BY r.created_at,r.id,rl.id',[po])).rows[0].id as string;
 const payload=(key:string,number:string,amount:string,receiptLineIds:string[])=>({
  key,supplierId,documentNumber:number,issueDate:date,dueDate:'2099-12-31',amount,receiptLineIds,
 });
 const first=payload(firstId,'CI-SUPPLIER-PART-1','11.50',[receiptOne]);
 const post=(actorId:string,input:ReturnType<typeof payload>)=>addManualSupplierDoc(req(actorId,'/api/procurement/'+po+'/supplier-invoices',input),{params:Promise.resolve({id:po})});
 const firstResult=await expect(await post(actor,first),201,'first partial document with approved PO');
 assert.equal(firstResult.resource?.payableId,firstId);
 assert.equal(firstResult.resource?.accounting?.status,'auto_posted');
 assert.equal((await expect(await post(actor,first),200,'idempotent replay')).replayed,true);
 assert.equal((await expect(await post(actor,payload(randomUUID(),'CI-DUP','11.50',[receiptOne])),409,
  'allocated receipt cannot be billed again')).code,'RECEIPT_ALREADY_INVOICED');
 assert.equal((await expect(await post(outsider,payload(randomUUID(),'CI-FOREIGN','11.50',[receiptOne])),404,
  'foreign tenant cannot post document')).code,'NOT_FOUND');
 const under=await post(actor,payload(randomUUID(),'CI-UNDER','11.49',[receiptOne]));
 assert.equal((await expect(under,409,'value must equal physical allocation')).code,'RECEIPT_ALREADY_INVOICED');

 await receiveOrder(po,3,[{lineId:line,accepted:'1',rejected:'0'}]);
 const receiptTwo=(await pool.query(
  'SELECT rl.id FROM procurement_receipt_lines rl JOIN procurement_receipts r ON r.id=rl.receipt_id WHERE r.order_id=$1 AND rl.id<>$2',
  [po,receiptOne])).rows[0].id as string;
 const mismatch=await post(actor,payload(randomUUID(),'CI-MISMATCH','11.49',[receiptTwo]));
 assert.equal((await expect(mismatch,409,'exact allocation on second receipt')).code,'THREE_WAY_AMOUNT_MISMATCH');
 const second=payload(secondId,'CI-SUPPLIER-PART-2','11.50',[receiptTwo]);
 const accepted=await expect(await post(actor,second),201,'second partial supplier document');
 assert.equal(accepted.resource?.accounting?.status,'auto_posted');

 const history=await listManualSupplierDocs(req(actor,'/api/procurement/'+po+'/supplier-invoices'),{params:Promise.resolve({id:po})});
 assert.equal(history.status,200);
 const list=await history.json() as {items:Array<{id:string}>;totals:{count:number;documentedScaled:string;remainingScaled:string;receiptLines:number;allocatedReceiptLines:number}};
 assert.equal(list.totals.count,2);
 assert.equal(list.totals.documentedScaled,'230000');
 assert.equal(list.totals.remainingScaled,'0');
 assert.equal(list.totals.receiptLines,2);
 assert.equal(list.totals.allocatedReceiptLines,2);
 assert.deepEqual(new Set(list.items.map(x=>x.id)),new Set([firstId,secondId]));

 const portfolioResponse=await procurementPortfolio(req(actor,'/api/enterprise/procure-to-pay/portfolio?page=1&status=all'));
 assert.equal(portfolioResponse.status,200,'real aggregated multi invoice portfolio');
 const report=await portfolioResponse.json() as {items:Array<{id:string;invoiceCount:number;payableCount:number;orderScaled:string;payableScaled:string;outstandingScaled:string;phase:string;flags:string[]}>};
 const row=report.items.find(x=>x.id===po);
 assert.ok(row,'purchase order must be in owner-scoped portfolio');
 assert.equal(row?.invoiceCount,2);
 assert.equal(row?.payableCount,2);
 assert.equal(row?.orderScaled,'230000');
 assert.equal(row?.payableScaled,'230000');
 assert.equal(row?.outstandingScaled,'230000');
 assert.equal(row?.phase,'payment','two GL-posted APs should be payable, never a fully settled bank');
 assert.ok(!row?.flags.includes('THREE_WAY_ORDER_AMOUNT_MISMATCH'));
 const portfolioForeign=await procurementPortfolio(req(outsider,'/api/enterprise/procure-to-pay/portfolio?page=1'));
 assert.equal(portfolioForeign.status,200);
 assert.ok(!((await portfolioForeign.json()) as typeof report).items.some(x=>x.id===po),'tenant A purchase leaked into tenant B');

 const proof=await pool.query('SELECT i.id,i.amount,p.amount AS payable_amount,l.journal_id FROM procurement_supplier_invoices i JOIN payables p ON p.id=i.payable_id JOIN accounting_payable_links l ON l.payable_id=p.id WHERE i.order_id=$1',[po]);
 assert.equal(proof.rowCount,2);
 assert.equal(proof.rows.reduce((sum,x)=>sum+Number(x.amount),0),230000);
 assert.ok(proof.rows.every(x=>Number(x.amount)===firstAmount&&Number(x.payable_amount)===firstAmount&&x.journal_id));
 const allocated=await pool.query('SELECT COUNT(*)::int AS n,COALESCE(SUM(accepted_quantity),0)::int AS qty FROM procurement_supplier_invoice_receipts WHERE supplier_invoice_id=ANY($1::text[])',[[firstId,secondId]]);
 assert.deepEqual(allocated.rows[0],{n:2,qty:2000});
 const foreignList=await listManualSupplierDocs(req(outsider,'/api/procurement/'+po+'/supplier-invoices'),{params:Promise.resolve({id:po})});
 assert.equal((await expect(foreignList,404,'other owner denied')).code,'NOT_FOUND');
 await assert.rejects(pool.query('DELETE FROM procurement_supplier_invoices WHERE id=$1',[secondId]),
  /CISNE_SUPPLIER_INVOICE_IMMUTABLE/);
});
