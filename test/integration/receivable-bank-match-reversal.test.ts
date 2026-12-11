import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { setTestIdentity } from '../../lib/api/test-identity.mjs';
import { closeDatabase } from '../../db/raw';
import { POST as settle } from '../../app/api/finance/receivables/settlements/route';
import { POST as reverse } from '../../app/api/finance/receivables/settlements/[id]/reverse/route';
import { POST as statement } from '../../app/api/bank/statements/route';
import { POST as bankCommand } from '../../app/api/bank/commands/route';
import { GET as statementDetail } from '../../app/api/bank/statements/[id]/route';

if (process.env.NODE_ENV !== 'test' || !process.env.DATABASE_URL)
  throw new Error('Real throwaway PostgreSQL and NODE_ENV=test required for active receipt bank regression');

const pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 3 });
const owner = randomUUID(), foreign = randomUUID(), order = randomUUID(), measurement = randomUUID(),
  invoice = randomUUID(), receivable = randomUUID(), receipt = randomUUID(), bank = randomUUID(),
  line = randomUUID(), matchId = randomUUID(), unmatchId = randomUUID(), reversalId = randomUUID();
const today = new Date().toISOString().slice(0, 10);
const req = (who: string, path: string, payload?: unknown) => setTestIdentity(
  new Request('http://localhost' + path, {
    method: payload === undefined ? 'GET' : 'POST',
    headers: { 'content-type': 'application/json' },
    ...(payload === undefined ? {} : { body: JSON.stringify(payload) }),
  }), who);
const ctx = (id: string) => ({ params: Promise.resolve({ id }) });
const body = async (r: Response) => r.clone().json() as Promise<Record<string, unknown>>;
after(async () => { await closeDatabase(); await pool.end(); });

test('a reconciled AR receipt refuses source reversal; unmatch allows exactly one immutable reversal', async () => {
  const at = new Date().toISOString();
  await pool.query(
    'INSERT INTO service_orders(id,owner_id,title,client,category,description,created_at) VALUES($1,$2,$3,$4,$5,$6,$7)',
    [order,owner,'Bank AR CI','Synthetic customer','Serviços','Receipt reconciliation guard',at]);
  await pool.query(
    'INSERT INTO measurements(id,order_id,description,amount,status,created_at) VALUES($1,$2,$3,$4,$5,$6)',
    [measurement,order,'Synthetic approved',10000,'approved',at]);
  await pool.query(
    'INSERT INTO invoices(id,measurement_id,order_id,amount,due_date,created_at) VALUES($1,$2,$3,$4,$5,$6)',
    [invoice,measurement,order,10000,today,at]);
  await pool.query(
    'INSERT INTO receivables(id,invoice_id,amount,due_date,created_at) VALUES($1,$2,$3,$4,$5)',
    [receivable,invoice,10000,today,at]);

  const settlement = await settle(req(owner,'/api/finance/receivables/settlements',{
    receivableId:receivable,amount:'10000',effectiveDate:today,
    reference:'HML CI synthetic receipt',commandKey:receipt,
  }));
  assert.equal(settlement.status,201,JSON.stringify(await body(settlement)));

  const statementResponse = await statementRoute();
  assert.equal(statementResponse.status,201,JSON.stringify(await body(statementResponse)));
  async function statementRoute() {
    return statement(req(owner,'/api/bank/statements',{
      id:bank,accountReference:'HML-CI-AR-'+bank,sourceReference:'HML-CI-RECEIPT-'+bank,
      periodStart:today,periodEnd:today,openingBalance:'0',closingBalance:'1.00',
      lines:[{id:line,externalKey:'HML-AR-'+line,bookedDate:today,amount:'1.00',description:'Synthetic AR receipt'}],
    }));
  }

  const matching = { key:matchId,statementId:bank,lineId:line,command:'match',
    version:1,targetType:'receipt',targetId:receipt };
  const match = await bankCommand(req(owner,'/api/bank/commands',matching));
  assert.equal(match.status,201,JSON.stringify(await body(match)));
  const matched = await statementDetail(req(owner,'/api/bank/statements/'+bank+'?state=all'),ctx(bank));
  assert.equal(matched.status,200);
  assert.deepEqual((await body(matched)).summary,{total:1,matched:1,unmatched:0});

  const reversal = { commandKey:reversalId,effectiveDate:today,reference:'HML CI receipt reversal' };
  const prohibited = await reverse(req(owner,'/api/finance/receivables/settlements/'+receipt+'/reverse',reversal),ctx(receipt));
  assert.equal(prohibited.status,409,JSON.stringify(await body(prohibited)));
  assert.equal((await body(prohibited)).code,'BANK_RECONCILIATION_ACTIVE');
  const foreignTry = await reverse(req(foreign,'/api/finance/receivables/settlements/'+receipt+'/reverse',{
    ...reversal,commandKey:randomUUID(),
  }),ctx(receipt));
  assert.equal(foreignTry.status,404);
  assert.equal((await pool.query('SELECT COUNT(*)::int AS n FROM receivable_settlements WHERE reverses_id=$1',[receipt])).rows[0].n,0);

  const undone = await bankCommand(req(owner,'/api/bank/commands',{
    key:unmatchId,statementId:bank,lineId:line,command:'unmatch',version:1,matchId,
  }));
  assert.equal(undone.status,201,JSON.stringify(await body(undone)));
  const reversed = await reverse(req(owner,'/api/finance/receivables/settlements/'+receipt+'/reverse',reversal),ctx(receipt));
  assert.equal(reversed.status,201,JSON.stringify(await body(reversed)));
  const replay = await reverse(req(owner,'/api/finance/receivables/settlements/'+receipt+'/reverse',reversal),ctx(receipt));
  assert.equal(replay.status,200);
  assert.equal((await pool.query('SELECT COUNT(*)::int AS n FROM receivable_settlements WHERE reverses_id=$1',[receipt])).rows[0].n,1);
  const end = await statementDetail(req(owner,'/api/bank/statements/'+bank+'?state=all'),ctx(bank));
  assert.equal(end.status,200);
  assert.deepEqual((await body(end)).summary,{total:1,matched:0,unmatched:1});
  const foreignBank=await statementDetail(req(foreign,'/api/bank/statements/'+bank+'?state=all'),ctx(bank));
  assert.equal(foreignBank.status,404);
});
