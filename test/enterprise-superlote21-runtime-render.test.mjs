import test from 'node:test';
import assert from 'node:assert/strict';
import {createElement} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {EnterpriseSmartGrid} from '../app/components/enterprise/EnterpriseSmartGrid.tsx';
import {EnterprisePageHeader,EnterpriseFilterBar,EnterpriseDataState} from '../app/components/enterprise/EnterprisePrimitives.tsx';

test('enterprise smart grid renders an accessible, source-scoped document table without a browser',()=>{
 const rows=[{id:'order-1',reference:'OS-001',total:'125,00'}];
 const markup=renderToStaticMarkup(createElement(EnterpriseSmartGrid,{
  viewId:'hml-orders-render',
  caption:'Ordens autorizadas',
  rows,
  columns:[
   {key:'reference',title:'Documento',required:true,render:row=>row.reference,text:row=>row.reference},
   {key:'total',title:'Valor',align:'end',render:row=>row.total,text:row=>row.total},
  ],
  getRowKey:row=>row.id,
  currentPageLabel:'Página 1',
 }));
 assert.match(markup,/<table>/);
 assert.match(markup,/Ordens autorizadas/);
 assert.match(markup,/Selecionar registros visíveis da página/);
 assert.match(markup,/OS-001/);
 assert.match(markup,/enterprise-smart-num/);
 assert.match(markup,/Exportar página/);
 assert.match(markup,/Não incluem outras páginas nem alteram permissões/);
});

test('enterprise page semantics render title, search form and authenticated-error states',()=>{
 const title=renderToStaticMarkup(createElement(EnterprisePageHeader,{
  title:'Contratos',eyebrow:'COMERCIAL',description:'Carteira contratual autorizada',
 }));
 const filters=renderToStaticMarkup(createElement(EnterpriseFilterBar,{
  label:'Consultar contratos',resultCount:4,onReset:()=>{},
 },createElement('input',{name:'q','aria-label':'Pesquisar contrato'})));
 const blocked=renderToStaticMarkup(createElement(EnterpriseDataState,{
  kind:'blocked',message:'Acesso negado pela política do servidor.',
 }));
 assert.match(title,/<h1/);
 assert.match(title,/Contratos/);
 assert.match(filters,/role="search"/);
 assert.match(filters,/4 resultados/);
 assert.match(filters,/type="button"/);
 assert.match(blocked,/data-state-kind="blocked"/);
 assert.match(blocked,/Acesso negado/);
});
