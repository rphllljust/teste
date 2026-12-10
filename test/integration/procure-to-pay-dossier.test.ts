import test,{before,after} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {Pool} from 'pg';
import {setTestIdentity} from '../../lib/api/test-identity.mjs';
import {closeDatabase} from '../../db/raw';
import {GET} from '../../app/api/enterprise/procure-to-pay/[id]/route';
import {POST as registerStatement} from '../../app/api/bank/statements/route';
import {POST as reconcileBatch} from '../../app/api/bank/reconciliation-batches/route';
import {confirmedBankBatchReceipt} from '../../app/BankReconciliationBatchPanel';

if(process.env.NODE_ENV!=='test'||!process.env.DATABASE_URL)throw Error('NO-GO: isolated PostgreSQL required');
const uri=new URL(process.env.DATABASE_URL);
if(!['localhost','127.0.0.1'].includes(uri.hostname)||
 !['/cisne_ci','/cisne_test'].includes(uri.pathname)||
 !['cisne_ci','cisne_test'].includes(uri.username))
 throw Error('NO-GO: no shared database fixtures allowed');
const pool=new Pool({connectionString:process.env.DATABASE_URL,max:2});
const actor=randomUUID(),other=randomUUID(),supplier=randomUUID(),item=randomUUID(),po=randomUUID(),
 line=randomUUID(),receipt=randomUUID(),receiptLine=randomUUID(),movement=randomUUID(),
 payable=randomUUID(),invoice=randomUUID(),payment=randomUUID();
const now=new Date().toISOString();
const request=(owner:string,id:string=po)=>setTestIdentity(
 new Request('http://localhost/api/enterprise/procure-to-pay/'+id),owner);
const read=(owner:string,id:string=po)=>GET(request(owner,id),{params:Promise.resolve({id})});
type Data={order:{id:string;status:string};
 financials:{orderScaled:string;payableScaled:string;paidScaled:string;outstandingScaled:string};
 alerts:Array<{code:string}>;stages:Array<{key:string;state:string;items:Array<{id:string}>}>;
 payableId:string|null;provenance:{readOnly:boolean;actorScoped:boolean};checks:{inventoryMismatchCount:number}};
before(async()=>{
 await pool.query('INSERT INTO suppliers(id,owner_id,legal_name,document,email,created_at,updated_at,request_hash) VALUES($1,$2,$3,$4,NULL,$5,$5,$6)',
  [supplier,actor,'CI synthetic vendor','CI-'+supplier,now,'ci']);
 await pool.query('INSERT INTO inventory_items(id,owner_id,sku,name,unit,minimum,created_at,request_hash) VALUES($1,$2,$3,$4,$5,0,$6,$7)',
  [item,actor,'CI-'+item.slice(0,9),'Synthetic supply','un',now,'ci']);
 await pool.query("INSERT INTO supplier_purchase_orders(id,owner_id,supplier_id,item_id,reference,quantity,unit_price,total,expected_on,status,received_at,created_at,updated_at,request_hash) "+
  "VALUES($1,$2,$3,$4,$5,2000,10000,20000,'2029-06-30','received',$6,$6,$6,'ci')",
  [po,actor,supplier,item,'PO-'+po.slice(0,9),now]);
 await pool.query('INSERT INTO supplier_purchase_order_lines(id,order_id,owner_id,item_id,position,quantity,unit_price,subtotal,created_at) VALUES($1,$2,$3,$4,1,2000,10000,20000,$5)',
  [line,po,actor,item,now]);
 await pool.query('INSERT INTO procurement_receipts(id,order_id,owner_id,reference,created_at,request_hash,correlation_id) VALUES($1,$2,$3,$4,$5,$6,$7)',
  [receipt,po,actor,'RECEIPT-'+receipt.slice(0,8),now,'ci','trace']);
 await pool.query('INSERT INTO procurement_receipt_lines(id,receipt_id,order_line_id,item_id,accepted_quantity,created_at) VALUES($1,$2,$3,$4,2000,$5)',
  [receiptLine,receipt,line,item,now]);
 await pool.query('INSERT INTO inventory_movements(id,item_id,owner_id,procurement_order_id,procurement_receipt_line_id,delta,reference,created_at,request_hash,correlation_id) VALUES($1,$2,$3,$4,$5,2000,$6,$7,$8,$9)',
  [movement,item,actor,po,receiptLine,'RCV-'+receipt.slice(0,8),now,'ci','trace']);
 await pool.query('INSERT INTO payables(id,supplier,source_reference,description,amount,due_date,created_at,actor_id,request_hash,correlation_id) VALUES($1,$2,$3,$4,20000,$5,$6,$7,$8,$9)',
  [payable,'CI synthetic vendor','NF-'+po.slice(0,8),'Matched purchase','2029-07-31',now,actor,'ci','trace']);
 await pool.query('INSERT INTO procurement_supplier_invoices(id,owner_id,order_id,supplier_id,payable_id,document_number,issue_date,due_date,amount,request_hash,correlation_id,created_at) '+
  'VALUES($1,$2,$3,$4,$5,$6,$7,$8,20000,$9,$10,$11)',
  [invoice,actor,po,supplier,payable,'NF-'+po.slice(0,8),'2029-06-02','2029-07-31','ci','trace',now]);
});
after(async()=>{await closeDatabase();await pool.end()});
test('complete procurement and inventory facts are read from one tenant only and without writes',async()=>{
 const noAccess=await read(other);
 assert.equal(noAccess.status,404);
 const result=await read(actor);
 assert.equal(result.status,200);
 const body=await result.json() as Data;
 assert.equal(body.order.id,po);
 assert.equal(body.payableId,payable);
 assert.equal(body.financials.payableScaled,'20000');
 assert.equal(body.financials.paidScaled,'0');
 assert.equal(body.financials.outstandingScaled,'20000');
 assert.equal(body.checks.inventoryMismatchCount,0);
 assert.deepEqual(body.stages.filter(s=>s.state==='linked').map(s=>s.key).slice(0,4),
  ['purchase','receipt','supplierDocument','payable']);
 assert.ok(body.alerts.some(x=>x.code==='AP_ACCRUAL_UNVERIFIED'));
 assert.equal(body.provenance.readOnly,true);
 assert.equal(body.provenance.actorScoped,true);
 assert.equal((await read(actor,randomUUID())).status,404);
 assert.equal((await read(actor,'bad-id')).status,400);
});
test('payments reduce AP outstanding without pretending cash was bank-reconciled',async()=>{
 await pool.query("INSERT INTO payable_payments(id,payable_id,kind,amount,effective_date,reference,created_at,actor_id,request_hash,correlation_id) "+
  "VALUES($1,$2,'payment',8000,'2029-06-03','CI PAY',$3,$4,'ci','trace')",
 [payment,payable,now,actor]);
 const result=await (await read(actor)).json() as Data;
 assert.equal(result.financials.paidScaled,'8000');
 assert.equal(result.financials.outstandingScaled,'12000');
 assert.ok(result.alerts.some(x=>x.code==='BANK_RECONCILIATION_PENDING'));
 assert.ok(result.alerts.some(x=>x.code==='AP_PAYMENT_POSTING_UNVERIFIED'));
 assert.equal(result.stages.find(s=>s.key==='bank')?.state,'pending');
});

test('purchase receipt -> supplier AP -> partial payment -> bank match updates the same owner-scoped ERP dossier',async()=>{
 const bankStatement=randomUUID(),bankLine=randomUUID(),commandKey=randomUUID();
 const write=(path:string,body:unknown,who=actor)=>setTestIdentity(new Request('http://localhost'+path,{
  method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body),
 }),who);
 const imported=await registerStatement(write('/api/bank/statements',{
  id:bankStatement,accountReference:'CI-AP-BANK',sourceReference:'BANK-PO-'+po.slice(0,8),
  periodStart:'2029-06-01',periodEnd:'2029-06-30',openingBalance:'0',closingBalance:'-0,80',
  lines:[{id:bankLine,externalKey:'CI-PAY-'+payment.slice(0,8),
   bookedDate:'2029-06-03',amount:'-0,80',description:'Pagamento sintético de fornecedor'}],
 }));
 assert.equal(imported.status,201,JSON.stringify(await imported.clone().json()));
 assert.equal((await imported.json() as {id:string}).id,bankStatement);
 const items=[{lineId:bankLine,targetType:'payment' as const,targetId:payment}];
 const selected=[{...items[0],amountScaled:'-8000'}];
 const cmd={key:commandKey,statementId:bankStatement,items};
 const preview=await reconcileBatch(write('/api/bank/reconciliation-batches',{...cmd,mode:'preview'}));
 assert.equal(preview.status,200,JSON.stringify(await preview.clone().json()));
 assert.equal(confirmedBankBatchReceipt(await preview.json(),'preview',bankStatement,commandKey,1,selected),true);
 assert.equal((await pool.query('SELECT COUNT(*)::int AS n FROM bank_reconciliation_events WHERE line_id=$1',[bankLine])).rows[0].n,0,
  'preflight must never make a supplier payment appear reconciled');
 assert.equal((await reconcileBatch(write('/api/bank/reconciliation-batches',{...cmd,mode:'commit'},other))).status,404);
 const confirmed=await reconcileBatch(write('/api/bank/reconciliation-batches',{...cmd,mode:'commit'}));
 assert.equal(confirmed.status,201,JSON.stringify(await confirmed.clone().json()));
 assert.equal(confirmedBankBatchReceipt(await confirmed.json(),'commit',bankStatement,commandKey,1,selected),true);
 const replay=await reconcileBatch(write('/api/bank/reconciliation-batches',{...cmd,mode:'commit'}));
 assert.equal(replay.status,200);
 assert.equal(confirmedBankBatchReceipt(await replay.json(),'commit',bankStatement,commandKey,1,selected),true);
 assert.equal((await reconcileBatch(write('/api/bank/reconciliation-batches',{
  ...cmd,mode:'commit',items:[{...items[0],targetId:randomUUID()}],
 }))).status,409,'same command key with another target must be rejected');
 const links=await pool.query(`SELECT m.line_id,m.payment_id,m.actor_id,ps.payable_id,inv.order_id,
   rl.id AS procurement_receipt_line_id,stock.id AS inventory_movement_id
  FROM bank_reconciliation_events m
  JOIN payable_payments ps ON ps.id=m.payment_id AND ps.actor_id=m.actor_id
  JOIN procurement_supplier_invoices inv ON inv.payable_id=ps.payable_id AND inv.owner_id=m.actor_id
  JOIN procurement_receipt_lines rl ON rl.receipt_id=$4
  JOIN inventory_movements stock ON stock.procurement_receipt_line_id=rl.id
    AND stock.procurement_order_id=inv.order_id AND stock.owner_id=m.actor_id
  WHERE m.line_id=$1 AND m.actor_id=$2 AND m.kind='match' AND inv.order_id=$3`,
  [bankLine,actor,po,receipt]);
 assert.equal(links.rowCount,1,'bank match must trace the exact PO physical receipt and AP payment');
 assert.equal(links.rows[0].payment_id,payment);
 assert.equal(links.rows[0].payable_id,payable);
 assert.equal(links.rows[0].order_id,po);
 assert.equal(links.rows[0].inventory_movement_id,movement);
 const updated=await read(actor);
 assert.equal(updated.status,200);
 const dossier=await updated.json() as Data;
 assert.equal(dossier.financials.paidScaled,'8000');
 assert.equal(dossier.financials.outstandingScaled,'12000',
  'bank confirmation of a partial payment must never pretend the supplier invoice is fully paid');
 assert.equal(dossier.stages.find(stage=>stage.key==='bank')?.state,'linked');
 assert.ok(dossier.stages.find(stage=>stage.key==='bank')?.items.some(x=>x.id),
  'read-only dossier must expose the persisted bank audit event, not a synthetic UI completion');
 assert.equal(dossier.alerts.some(alert=>alert.code==='BANK_RECONCILIATION_PENDING'),false);
 assert.equal(dossier.alerts.some(alert=>alert.code==='AP_PAYMENT_POSTING_UNVERIFIED'),true,
  'bank reconciliation cannot manufacture the still missing accounting posting');
 assert.equal((await read(other)).status,404);
 console.log('CISNE_S24_PURCHASE_TO_STOCK_AP_PARTIAL_PAYMENT_BANK_DOSSIER_PG_PASS');
});
