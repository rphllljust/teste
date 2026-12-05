import test from 'node:test';
import assert from 'node:assert/strict';
import {readLedgerPage} from '../app/LedgerWorkspace';

const account='11111111-1111-4111-8111-111111111111';
const other='22222222-2222-4222-8222-222222222222';
const projection=(id:string)=>({account:{id,code:'1',name:'Caixa',type:'asset'},items:[],
 pageInfo:{total:0,hasMore:false},totals:{openingScaled:'0',debitScaled:'0',creditScaled:'0',closingScaled:'0'},
 emptyState:'source-empty',warnings:[],generatedAt:'2026-12-05T00:00:00Z'});

test('ledger request preserves account, dates, page and cancellation signal',async()=>{
 const controller=new AbortController();
 const request:{url?:string;signal?:AbortSignal;cache?:string}={};
 const fetcher=async (url:RequestInfo|URL,options?:RequestInit)=>{
  request.url=String(url);request.signal=options?.signal??undefined;request.cache=options?.cache;
  return Response.json(projection(account));
 };
 const data=await readLedgerPage({accountId:account,page:3,from:'2026-01-01',to:'2026-01-31'},controller.signal,fetcher as typeof fetch);
 assert.equal(data.account.id,account);
 assert.deepEqual(Object.fromEntries(new URL(request.url!,'https://example.test').searchParams),
  {accountId:account,page:'3',from:'2026-01-01',to:'2026-01-31'});
 assert.equal(request.signal,controller.signal);
 assert.equal(request.cache,'no-store');
});

test('ledger rejects a successful response for a different account',async()=>{
 await assert.rejects(readLedgerPage({accountId:account,page:1,from:'',to:''},new AbortController().signal,
  (async()=>Response.json(projection(other))) as typeof fetch),/razão incompatível/);
});

test('ledger rejects malformed projection instead of rendering empty totals',async()=>{
 await assert.rejects(readLedgerPage({accountId:account,page:1,from:'',to:''},new AbortController().signal,
  (async()=>Response.json({account:{id:account},items:[]})) as typeof fetch),/razão incompatível/);
});
