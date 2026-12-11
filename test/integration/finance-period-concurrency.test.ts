import test,{after} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {Pool} from 'pg';
import {closeDatabase} from '../../db/raw';
import {setTestIdentity} from '../../lib/api/test-identity.mjs';
import {GET as listClosedPeriods,POST as closePeriod} from '../../app/api/finance/periods/close/route';

if(process.env.NODE_ENV!=='test'||!process.env.DATABASE_URL)throw new Error('Isolated PostgreSQL required');
const pool=new Pool({connectionString:process.env.DATABASE_URL,max:3});
const actor=randomUUID();
const ids=[randomUUID(),randomUUID()];
const command=(id:string)=>setTestIdentity(new Request('http://localhost/api/finance/periods/close',{
  method:'POST',headers:{'content-type':'application/json'},
  body:JSON.stringify({
    id,periodStart:'2027-01-01',periodEnd:'2027-01-31',reference:'CI concurrent close',
  }),
}),actor);
after(async()=>{
  await pool.query("DELETE FROM finance_audit_events WHERE entity_type='finance_period' AND actor_id=$1",[actor]);
  await pool.query('DELETE FROM finance_period_closes WHERE actor_id=$1',[actor]);
  await closeDatabase();await pool.end();
});
test('concurrent closing of overlapping financial periods permits only one committed close',async()=>{
  const [first,second]=await Promise.all(ids.map(id=>closePeriod(command(id))));
  assert.deepEqual([first.status,second.status].sort(),[201,409]);
  const persisted=await pool.query('SELECT id FROM finance_period_closes WHERE actor_id=$1',[actor]);
  assert.equal(persisted.rows.length,1);
  const again=await closePeriod(command(persisted.rows[0].id));
  assert.equal(again.status,200);
  // Regression: malformed list pages used to become NaN/decimal/huge SQL
  // offsets, returning 503 rather than the contract's validation error.
  const get=(who:string|undefined,query='')=>{
    const req=new Request('http://localhost/api/finance/periods/close'+query);
    return listClosedPeriods(who?setTestIdentity(req,who):req);
  };
  assert.equal((await get(undefined)).status,401);
  const listed=await get(actor,'?page=1');
  assert.equal(listed.status,200);
  const listedBody=await listed.json() as {items:Array<{id:string}>;pageInfo:{page:number;pageSize:number;hasMore:boolean}};
  assert.equal(listedBody.pageInfo.page,1);
  assert.equal(listedBody.pageInfo.pageSize,25);
  assert.equal(listedBody.items.length,1);
  assert.equal(listedBody.items[0].id,persisted.rows[0].id);
  assert.equal((await (await get(randomUUID(),'?page=1')).json() as {items:unknown[]}).items.length,0);
  const auditBefore=Number((await pool.query("SELECT COUNT(*)::int AS n FROM finance_audit_events WHERE actor_id=$1 AND action='period_closed'",[actor])).rows[0].n);
  for(const invalidPage of ['?page=foo','?page=NaN','?page=1.5','?page=0','?page=-2','?page=1000000','?page=10001','?page=999999','?page=2e2','?page=1&page=2','?ownerId='+randomUUID(),'?page=1&sort=desc']){
    const response=await get(actor,invalidPage);
    assert.equal(response.status,400,'bad paging '+invalidPage+' must not reach SQL');
    assert.equal((await response.json() as {code:string}).code,'VALIDATION_FAILED');
  }
  assert.equal(Number((await pool.query("SELECT COUNT(*)::int AS n FROM finance_audit_events WHERE actor_id=$1 AND action='period_closed'",[actor])).rows[0].n),auditBefore);
  const invalid=await closePeriod(setTestIdentity(new Request('http://localhost/api/finance/periods/close',{
    method:'POST',headers:{'content-type':'application/json'},
    body:JSON.stringify({id:randomUUID(),periodStart:'2027-02-30',periodEnd:'2027-03-01',reference:'Invalid date'}),
  }),actor));
  assert.equal(invalid.status,400);
});
