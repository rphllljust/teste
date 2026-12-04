import test,{after} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {Pool} from 'pg';
import {closeDatabase} from '../../db/raw';
import {setTestIdentity} from '../../lib/api/test-identity.mjs';
import {POST as transfer} from '../../app/api/finance/transfers/route';
import {POST as reverse} from '../../app/api/finance/transfers/[id]/reverse/route';
import {GET as cashFlow} from '../../app/api/finance/cash-flow/route';

if(process.env.NODE_ENV!=='test'||!process.env.DATABASE_URL)
 throw new Error('Cash-transfer integration requires disposable PostgreSQL and NODE_ENV=test');
const pool=new Pool({connectionString:process.env.DATABASE_URL,max:3});
const actor=randomUUID();
const req=(path:string,payload?:unknown)=>setTestIdentity(new Request('http://localhost'+path,{
 method:payload===undefined?'GET':'POST',headers:{'content-type':'application/json'},
 ...(payload===undefined?{}:{body:JSON.stringify(payload)}),
}),actor);
const register=async(id:string,effectiveDate:string)=>transfer(req('/api/finance/transfers',{
 id,fromAccountReference:'checking-ci',toAccountReference:'savings-ci',amount:'25.0000',effectiveDate,reference:'CI treasury move',
}));
const reverseTransfer=async(id:string,effectiveDate:string)=>reverse(req(`/api/finance/transfers/${id}/reverse`,{
 commandKey:randomUUID(),effectiveDate,reference:'CI reversal',
}),{params:Promise.resolve({id})});

after(async()=>{await closeDatabase();await pool.end();});

test('cash transfers retain both event dates, remain net neutral, and respect closed origin periods',async()=>{
 const closedOriginId=randomUUID();
 assert.equal((await register(closedOriginId,'2027-05-12')).status,201);
 await pool.query(
  "INSERT INTO finance_period_closes(id,period_start,period_end,status,actor_id,request_hash,correlation_id,closed_at) "+
  "VALUES($1,'2027-05-01','2027-05-31','closed',$2,$3,'ci',$4)",
  [randomUUID(),actor,randomUUID(),new Date().toISOString()],
 );
 const denied=await reverseTransfer(closedOriginId,'2027-06-02');
 assert.equal(denied.status,409);
 assert.equal((await denied.json() as {code:string}).code,'ACCOUNTING_CLOSED_ORIGIN');
 const unchanged=(await pool.query('SELECT status,reversal_id FROM cash_transfers WHERE id=$1',[closedOriginId])).rows[0];
 assert.equal(unchanged.status,'posted');assert.equal(unchanged.reversal_id,null);

 const transferId=randomUUID();
 assert.equal((await register(transferId,'2027-06-12')).status,201);
 assert.equal((await reverseTransfer(transferId,'2027-07-02')).status,201);
 const response=await cashFlow(req('/api/finance/cash-flow?from=2027-06-01&to=2027-07-31'));
 assert.equal(response.status,200);
 const report=await response.json() as {items:Array<{date:string;internalTransferIn:string;internalTransferOut:string;netRealized:string}>;summary:{netRealized:string;internalTransferIn:string;internalTransferOut:string}};
 const original=report.items.find(row=>row.date==='2027-06-12');
 const reversal=report.items.find(row=>row.date==='2027-07-02');
 assert.deepEqual([original?.internalTransferIn,original?.internalTransferOut,original?.netRealized],['250000','250000','0']);
 assert.deepEqual([reversal?.internalTransferIn,reversal?.internalTransferOut,reversal?.netRealized],['250000','250000','0']);
 assert.equal(report.summary.internalTransferIn,'500000');
 assert.equal(report.summary.internalTransferOut,'500000');
 assert.equal(report.summary.netRealized,'0');
});
