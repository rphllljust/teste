import test from 'node:test';
import assert from 'node:assert/strict';
import {createElement} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import CommercialActivityWorkbench from '../app/components/enterprise/CommercialActivityWorkbench';
import OsPlanningReleasePanel from '../app/components/enterprise/OsPlanningReleasePanel';
import FleetLogisticsWorkbench,{canReturnRental} from '../app/components/enterprise/FleetLogisticsWorkbench';
import PurchaseRequisitionsPanel from '../app/components/enterprise/PurchaseRequisitionsPanel';
import CollectionWorkflowPanel from '../app/components/enterprise/CollectionWorkflowPanel';
import CostCenterOperationsPanel from '../app/components/enterprise/CostCenterOperationsPanel';
import ReceivableLifecyclePanel from '../app/components/enterprise/ReceivableLifecyclePanel';
import OperationalChainCard from '../app/components/enterprise/OperationalChainCard';

const uuid='11111111-1111-4111-8111-111111111111';
const renders=(name:string,component:ReturnType<typeof createElement>,expected:RegExp[])=>test(name,()=>{
 const html=renderToStaticMarkup(component);
 for(const matcher of expected)assert.match(html,matcher,'server-rendered React control not mounted');
 assert.doesNotMatch(html,/\bundefined\b|NaN|\[object Object\]/);
});
renders('CRM screen: existing opportunity worklist offers live activity commands',createElement(
 CommercialActivityWorkbench,{opportunityId:uuid,stage:'proposal'}),[/Atividades e acompanhamento comercial/,/Nova atividade/,/Previsão de fechamento/]);
renders('OS work plan: release decisions remain attached to actual OS',createElement(
 OsPlanningReleasePanel,{orderId:uuid,orderStatus:'authorized'}),[/Liberação formal do planejamento/,/Consultando liberação/]);
renders('fleet screen: rental and dispatch share the existing enterprise layout',createElement(
 FleetLogisticsWorkbench,{}),[/Locações e transporte/,/Programar locação/,/Transportes/]);
renders('procurement: requisition form joins same native PO process',createElement(
 PurchaseRequisitionsPanel,{suppliers:[],items:[]}),[/Requisições de compra/,/Nova requisição/,/Consultando requisições/]);
renders('collections: followups and escalations bind to one case',createElement(
 CollectionWorkflowPanel,{caseId:uuid,caseStatus:'open'}),[/Atividades e escalonamento/,/Programar follow-up/,/Escalonar cobrança/]);
renders('accounting: cost centers and operational attribution use native GL',createElement(
 CostCenterOperationsPanel,{}),[/Centros de custo e operações/,/Novo centro/,/Apropriar custo operacional/]);
renders('receivables: real installment, settlement and reversal ledger displayed in collection case',createElement(
 ReceivableLifecyclePanel,{caseId:uuid,receivableId:uuid}),[/Recebível e continuidade financeira/,/Conferindo títulos/]);
renders('enterprise chain: cross-domain facts anchored by OS ID',createElement(
 OperationalChainCard,{orderId:uuid}),[/Continuidade empresarial/,/Atualizar dossiê/]);

test('physical rental return requires loaded and correctly scoped inspection evidence',()=>{
 const r={id:'first',status:'delivered' as const};
 assert.equal(canReturnRental(r,[],true),false);
 assert.equal(canReturnRental(r,[{rentalId:'first',stage:'delivery'}],false),false);
 assert.equal(canReturnRental(r,[{rentalId:'second',stage:'delivery'}],true),false);
 assert.equal(canReturnRental(r,[{rentalId:'first',stage:'return'}],true),false);
 assert.equal(canReturnRental(r,[{rentalId:'first',stage:'delivery'}],true),true);
 assert.equal(canReturnRental({...r,status:'returned'},[{rentalId:'first',stage:'delivery'}],true),false);
});
