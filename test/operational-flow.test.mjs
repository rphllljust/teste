import test from 'node:test';
import assert from 'node:assert/strict';
import {needTransitionTable,assignmentTransitionTable,orderTransitionTable,nextState,canPerformAssignedWork,isSafePage} from '../lib/domain/operational-flow.ts';
test('need lifecycle permits explicit, auditable transitions only',()=>{
 assert.equal(nextState(needTransitionTable,'draft','submit'),'submitted');
 assert.equal(nextState(needTransitionTable,'submitted','approve'),'approved');
 assert.equal(nextState(needTransitionTable,'submitted','reject'),'rejected');
 assert.equal(nextState(needTransitionTable,'approved','convert'),'converted');
 for(const [state,cmd] of [['draft','convert'],['submitted','convert'],['rejected','approve'],['converted','convert'],['unknown','submit']]) assert.equal(nextState(needTransitionTable,state,cmd),null);
});
test('assignment acceptance is individual and rejects stale or terminal transitions',()=>{
 assert.equal(nextState(assignmentTransitionTable,'assigned','accept'),'accepted');
 assert.equal(nextState(assignmentTransitionTable,'assigned','decline'),'declined');
 assert.equal(nextState(assignmentTransitionTable,'accepted','revoke'),'revoked');
 assert.equal(nextState(assignmentTransitionTable,'declined','accept'),null);
 assert.equal(nextState(assignmentTransitionTable,'revoked','accept'),null);
});
test('order cannot start before authorization or finish before execution',()=>{
 assert.equal(nextState(orderTransitionTable,'draft','start'),null);
 assert.equal(nextState(orderTransitionTable,'authorized','start'),'executing');
 assert.equal(nextState(orderTransitionTable,'authorized','complete'),null);
 assert.equal(nextState(orderTransitionTable,'executing','complete'),'completed');
});
test('shared owner account cannot impersonate assigned staff',()=>{
 const base={actorId:'employee-1',assigneeId:'employee-1',assignmentStatus:'accepted',orderStatus:'executing',operation:'report'};
 assert.equal(canPerformAssignedWork(base),true);
 assert.equal(canPerformAssignedWork({...base,actorId:'shared-staging-owner'}),false);
 assert.equal(canPerformAssignedWork({...base,assignmentStatus:'assigned'}),false);
 assert.equal(canPerformAssignedWork({...base,assignmentStatus:'revoked'}),false);
 assert.equal(canPerformAssignedWork({...base,orderStatus:'completed'}),false);
 assert.equal(canPerformAssignedWork({...base,orderStatus:'authorized',operation:'start'}),true);
});
test('pagination bounds prevent unbounded operational data reads',()=>{
 assert.equal(isSafePage(1,25),true);
 for(const [p,s] of [[0,25],[1,0],[1,51],[-1,10],[1.5,10]]) assert.equal(isSafePage(p,s),false);
});
