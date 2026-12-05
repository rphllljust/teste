import test from 'node:test';
import assert from 'node:assert/strict';
import {moduleFromHash,moduleHash,moduleItems} from '../lib/navigation/catalog.ts';

test('every enterprise module supports an independently reloadable deep link',()=>{
 for(const module of moduleItems){
  const encoded=moduleHash(module.label);
  assert.equal(moduleFromHash(encoded),module.label);
  assert.ok(encoded.startsWith('#'),module.label);
 }
 assert.ok(moduleItems.some(m=>m.label==='Lotes de pagamentos'));
 assert.ok(moduleItems.some(m=>m.label==='Cobrança e inadimplência'));
});

test('malformed and unknown routes recover to an actual ERP page',()=>{
 assert.equal(moduleFromHash('#%E0%A4%A'),'Visão operacional');
 assert.equal(moduleFromHash('#M%C3%B3dulo%20Inexistente'),'Visão operacional');
 assert.equal(moduleFromHash(''),'Visão operacional');
});
