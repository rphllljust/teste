import {test} from 'node:test';
import assert from 'node:assert/strict';
import {verifiedPortfolioSum} from '../lib/ui/financial-portfolio-confidence.ts';
const portfolio=(items,hasMore)=>({items:items.map(v=>({unmatchedCount:v})),pageInfo:{hasMore}});
test('partial page with zero rows never claims zero enterprise financial exceptions',()=>{
 assert.equal(verifiedPortfolioSum(portfolio([],true),x=>x.unmatchedCount),null);
 assert.equal(verifiedPortfolioSum(portfolio([0,0],true),x=>x.unmatchedCount),null);
 assert.equal(verifiedPortfolioSum(portfolio([3,4],true),x=>x.unmatchedCount),null);
});
test('complete portfolio produces exact verified count and preserves legitimate zero',()=>{
 assert.equal(verifiedPortfolioSum(portfolio([0,0],false),x=>x.unmatchedCount),0);
 assert.equal(verifiedPortfolioSum(portfolio([3,4],false),x=>x.unmatchedCount),7);
});
test('failed or overflowing financial projections never become authoritative totals',()=>{
 assert.equal(verifiedPortfolioSum(null,x=>x.unmatchedCount),null);
 assert.equal(verifiedPortfolioSum(portfolio([NaN],false),x=>x.unmatchedCount),null);
 assert.equal(verifiedPortfolioSum(portfolio([-1],false),x=>x.unmatchedCount),null);
 assert.equal(verifiedPortfolioSum(portfolio([Number.MAX_SAFE_INTEGER,1],false),x=>x.unmatchedCount),null);
});
