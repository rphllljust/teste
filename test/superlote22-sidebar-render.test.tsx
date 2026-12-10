import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createElement} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {Building2} from 'lucide-react';
import EnterpriseSidebar from '../app/components/enterprise/EnterpriseSidebar.tsx';

test('ERP sidebar renders typed domain links and active module without a browser',()=>{
 const html=renderToStaticMarkup(createElement(EnterpriseSidebar,{
  groups:[{group:'FINANCEIRO',items:[['Contas a pagar',Building2],['Tesouraria',Building2]]}],
  page:'Contas a pagar',open:false,ordersLoading:false,ordersError:false,orderTotal:0,
  onNavigate:()=>{},onClose:()=>{},onOpenPalette:()=>{},
 }));
 assert.match(html,/aria-label="Módulos empresariais"/);
 assert.match(html,/aria-current="page"/);
 assert.match(html,/Contas a pagar/);
 assert.match(html,/Tesouraria/);
 assert.doesNotMatch(html,/sidebar-scrim/);
});
test('ERP navigation drawer exposes a close control when opened',()=>{
 const html=renderToStaticMarkup(createElement(EnterpriseSidebar,{
  groups:[],page:'Visão operacional',open:true,ordersLoading:true,ordersError:false,orderTotal:0,
  onNavigate:()=>{},onClose:()=>{},onOpenPalette:()=>{},
 }));
 assert.match(html,/sidebar-scrim/);
 assert.match(html,/mobile-open/);
 assert.match(html,/Fechar navegação/);
});
