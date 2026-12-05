import test from 'node:test';
import assert from 'node:assert/strict';
import {createElement} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import CisneReferenceDomainFrame from '../app/CisneReferenceDomainFrame';
import {moduleGroups} from '../lib/navigation/catalog';

const modules=moduleGroups.flatMap(group=>group.items.map(item=>({
 group:group.id,groupName:group.label,id:item.id,label:item.label,
})));

test('every business module has a real React page frame, without invented records',()=>{
 assert.ok(modules.length>=25,'The enterprise catalog must be complete');
 for(const mod of modules){
  if(mod.label==='Visão operacional')continue;
  const rendered=renderToStaticMarkup(createElement(
   CisneReferenceDomainFrame,
   {page:mod.label,description:'Conteúdo operacional real',navigate:()=>{},children:createElement('div',{'data-testid':'actual-api-workspace'},'Registros reais do módulo')},
  ));
  assert.match(rendered,/id="cisne-reference-domain"/,'Frame missing: '+mod.label);
  assert.match(rendered,/class="cisne-reference-domain-header hd"/,'Header missing: '+mod.label);
  assert.match(rendered,/class="cisne-reference-domain-tabs tabs"/,'Tabs missing: '+mod.label);
  assert.match(rendered,/class="cisne-reference-domain-workarea"/,'Workarea missing: '+mod.label);
  assert.match(rendered,/data-testid="actual-api-workspace"/,'Real workspace removed: '+mod.label);
  assert.ok(rendered.includes('>'+mod.label+'</h1>'),'Incorrect page title: '+mod.label);
  assert.ok(rendered.includes('aria-current="page"'),'Selected module missing: '+mod.label);
  assert.ok(rendered.includes('Registros reais do módulo'),'Children lost: '+mod.label);
  for(const sibling of moduleGroups.find(g=>g.id===mod.group)?.items??[]){
   assert.ok(rendered.includes(sibling.label),'Navigation lacks real module: '+sibling.label);
  }
  assert.doesNotMatch(rendered,/OS-2641|Carla Nunes|Construtora Rio Madeira|R\$ 6,82|\[object Object\]|NaN/,
   'Demo data leaked into '+mod.label);
 }
});

test('the operational dashboard preserves its existing reference instead of nesting a second frame',()=>{
 const html=renderToStaticMarkup(createElement(
  CisneReferenceDomainFrame,
  {page:'Visão operacional',navigate:()=>{},children:createElement('section',{'data-testid':'actual-control-tower'},'Dados autorizados')},
 ));
 assert.match(html,/data-testid="actual-control-tower"/);
 assert.doesNotMatch(html,/cisne-reference-domain-header|cisne-reference-domain-tabs/);
});
