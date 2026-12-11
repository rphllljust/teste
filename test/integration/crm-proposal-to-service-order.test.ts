import test,{after} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {Pool} from 'pg';
import {setTestIdentity} from '../../lib/api/test-identity.mjs';
import {GET as crmList,POST as crmCommand} from '../../app/api/crm/route';
import {GET as crmOpportunity} from '../../app/api/crm/opportunities/[id]/route';
import {GET as serviceOrderRead} from '../../app/api/orders/[id]/route';
import {validateCrmPages} from '../../app/CRMWorkspace';
import {POST as registerClient} from '../../app/api/clients/route';
import {POST as proposalCommand} from '../../app/api/proposals/[id]/commands/route';
import {POST as registerPurchaseOrder} from '../../app/api/purchase-orders/route';
import {POST as registerContract} from '../../app/api/contracts/route';
import {POST as contractCommand} from '../../app/api/contracts/[id]/commands/route';
import {POST as registerServiceOrder} from '../../app/api/orders/route';

if(process.env.NODE_ENV!=='test'||!process.env.DATABASE_URL)
  throw new Error('CRM-to-service-order integration requires NODE_ENV=test and disposable PostgreSQL');

const db=new Pool({connectionString:process.env.DATABASE_URL,max:4});
const owner=randomUUID(),outsider=randomUUID(),leadId=randomUUID(),opportunityId=randomUUID(),unlinkedLeadId=randomUUID(),unlinkedOpportunityId=randomUUID();
const clientId=randomUUID(),proposalId=randomUUID(),purchaseOrderId=randomUUID();
const contractId=randomUUID(),serviceOrderId=randomUUID();

function request(path:string,payload:unknown){
  return setTestIdentity(new Request('http://localhost'+path,{
    method:'POST',headers:{'content-type':'application/json'},
    body:JSON.stringify(payload),
  }),owner);
}
const params=(id:string)=>({params:Promise.resolve({id})});
const body=async(response:Response)=>response.clone().json() as Promise<Record<string,unknown>>;
async function cleanup(){
  await db.query('DELETE FROM order_events WHERE actor_id=$1 OR order_id IN(SELECT id FROM service_orders WHERE owner_id=$1)',[owner]);
  await db.query('DELETE FROM service_orders WHERE owner_id=$1',[owner]);
  await db.query('DELETE FROM business_commands WHERE actor_id=$1',[owner]);
  await db.query('DELETE FROM contracts WHERE owner_id=$1',[owner]);
  await db.query('DELETE FROM purchase_orders WHERE owner_id=$1',[owner]);
  await db.query('DELETE FROM crm_opportunity_proposals WHERE owner_id=$1',[owner]);
  await db.query('DELETE FROM proposal_lines WHERE proposal_id IN(SELECT id FROM proposals WHERE owner_id=$1)',[owner]);
  await db.query('DELETE FROM proposals WHERE owner_id=$1',[owner]);
  await db.query('DELETE FROM crm_commands WHERE actor_id=$1',[owner]);
  await db.query('DELETE FROM crm_opportunities WHERE owner_id=$1',[owner]);
  await db.query('DELETE FROM crm_leads WHERE owner_id=$1',[owner]);
  await db.query('DELETE FROM clients WHERE owner_id=$1',[owner]);
}
after(async()=>{await cleanup();await db.end();});

test('CRM-origin proposal flows through customer PO, contract activation, and linked service order',async()=>{
  const today=new Date().toLocaleDateString('en-CA',{timeZone:'America/Porto_Velho'});
  const validUntil='2099-12-31';
  const mustHaveStatus=async(response:Response,status:number,label:string)=>{
    const data=await body(response);
    assert.equal(response.status,status,`${label}: ${JSON.stringify(data)}`);
    return data;
  };

  const client=await registerClient(request('/api/clients',{id:clientId,data:{
    legalName:'Cliente CRM→OS CI',tradeName:null,document:null,email:null,phone:null,
  }}));
  await mustHaveStatus(client,201,'cliente ERP');

  const leadPayload={action:'createLead',key:randomUUID(),lead:{
    id:leadId,contactName:'Contato CRM CI',companyName:'Empresa fictícia CRM CI',
    contactEmail:null,source:'manual',
  }};
  await mustHaveStatus(await crmCommand(request('/api/crm',leadPayload)),201,'lead');
  const qualification={action:'qualifyLead',key:randomUUID(),leadId,expectedVersion:1,
    outcome:'qualified',clientId};
  await mustHaveStatus(await crmCommand(request('/api/crm',qualification)),200,'qualificação');

  const opportunityPayload={action:'createOpportunity',key:randomUUID(),opportunity:{
    id:opportunityId,leadId,title:'Serviço fictício originado no CRM',amountCents:125050,
  }};
  await mustHaveStatus(await crmCommand(request('/api/crm',opportunityPayload)),201,'oportunidade');
  const move={action:'changeStage',key:randomUUID(),opportunityId,expectedVersion:1,stage:'proposal'};
  await mustHaveStatus(await crmCommand(request('/api/crm',move)),200,'etapa de proposta');

  const draft={action:'createDraftProposal',key:randomUUID(),opportunityId,proposalId,
    expectedVersion:2,scope:'Escopo fictício para regressão integrada CRM até OS',validUntil};
  await mustHaveStatus(await crmCommand(request('/api/crm',draft)),201,'rascunho vindo do CRM');
  const draftReplay=await mustHaveStatus(await crmCommand(request('/api/crm',draft)),201,'replay do rascunho');
  assert.equal((draftReplay.result as {id:string}).id,proposalId);

  const issue={key:randomUUID(),version:1,command:'issue'};
  await mustHaveStatus(await proposalCommand(request('/api/proposals/'+proposalId+'/commands',issue),params(proposalId)),200,'emissão');
  await mustHaveStatus(await proposalCommand(request('/api/proposals/'+proposalId+'/commands',issue),params(proposalId)),200,'replay da emissão');
  const accept={key:randomUUID(),version:2,command:'accept',reference:'ACEITE-FICTICIO-CRM-OS-CI'};
  await mustHaveStatus(await proposalCommand(request('/api/proposals/'+proposalId+'/commands',accept),params(proposalId)),200,'aceite');
  await mustHaveStatus(await proposalCommand(request('/api/proposals/'+proposalId+'/commands',accept),params(proposalId)),200,'replay do aceite');

  const poPayload={id:purchaseOrderId,proposalId,proposalVersion:3,
    reference:'PO-FICTICIA-CRM-OS-CI',receivedDate:today};
  await mustHaveStatus(await registerPurchaseOrder(request('/api/purchase-orders',poPayload)),201,'PO vinculada à proposta CRM');
  await mustHaveStatus(await registerPurchaseOrder(request('/api/purchase-orders',poPayload)),201,'replay de registro da PO');

  const contractPayload={id:contractId,proposalId,proposalVersion:3,purchaseOrderId,
    reference:'CONTRATO-FICTICIO-CRM-OS-CI',terms:{
      scope:'Contrato fictício vinculado à proposta e à PO de teste',
      startsOn:'2020-01-01',endsOn:'2099-12-31',
    }};
  await mustHaveStatus(await registerContract(request('/api/contracts',contractPayload)),201,'contrato com PO');
  await mustHaveStatus(await registerContract(request('/api/contracts',contractPayload)),201,'replay do contrato');
  const activation={key:randomUUID(),version:1,command:'activate',
    signedReference:'ASSINATURA-SINTETICA-CRM-OS-CI'};
  await mustHaveStatus(await contractCommand(request('/api/contracts/'+contractId+'/commands',activation),params(contractId)),200,'ativação contratual');
  await mustHaveStatus(await contractCommand(request('/api/contracts/'+contractId+'/commands',activation),params(contractId)),200,'replay da ativação');

  const orderPayload={id:serviceOrderId,title:'OS fictícia originada do fluxo CRM',
    category:'Serviços',description:'Registro sintético para validar a linhagem comercial até execução.',
    dueDate:null,clientId,clientVersion:1,contractId,contractVersion:2};
  await mustHaveStatus(await registerServiceOrder(request('/api/orders',orderPayload)),201,'OS ligada ao contrato');
  await mustHaveStatus(await registerServiceOrder(request('/api/orders',orderPayload)),201,'replay de criação da OS');

  const lineage=await db.query(`
    SELECT cp.opportunity_id,cp.proposal_id,p.owner_id,p.client_id,p.status AS proposal_status,
      p.total,po.id AS purchase_order_id,po.proposal_id AS po_proposal_id,
      po.client_id AS po_client_id,po.status AS po_status,
      ct.id AS contract_id,ct.proposal_id AS contract_proposal_id,
      ct.purchase_order_id AS contract_po_id,ct.status AS contract_status,
      so.id AS service_order_id,so.client_id AS os_client_id,
      so.contract_id AS os_contract_id,so.status AS os_status
    FROM crm_opportunity_proposals cp
    JOIN proposals p ON p.id=cp.proposal_id AND p.owner_id=cp.owner_id
    JOIN purchase_orders po ON po.proposal_id=p.id AND po.owner_id=p.owner_id
    JOIN contracts ct ON ct.purchase_order_id=po.id AND ct.owner_id=po.owner_id
    JOIN service_orders so ON so.contract_id=ct.id AND so.owner_id=ct.owner_id
    WHERE cp.owner_id=$1 AND p.id=$2 AND cp.opportunity_id=$3`,
    [owner,proposalId,opportunityId]);
  assert.equal(lineage.rowCount,1,'a cadeia completa deve produzir exatamente uma linhagem');
  assert.deepEqual(lineage.rows[0],{
    opportunity_id:opportunityId,proposal_id:proposalId,owner_id:owner,client_id:clientId,
    proposal_status:'accepted',total:12505000,purchase_order_id:purchaseOrderId,
    po_proposal_id:proposalId,po_client_id:clientId,po_status:'registered',
    contract_id:contractId,contract_proposal_id:proposalId,contract_po_id:purchaseOrderId,
    contract_status:'active',service_order_id:serviceOrderId,os_client_id:clientId,
    os_contract_id:contractId,os_status:'draft',
  });
  const counts=await db.query(`
    SELECT
      (SELECT count(*)::int FROM crm_opportunity_proposals WHERE proposal_id=$1) AS origin_links,
      (SELECT count(*)::int FROM purchase_orders WHERE proposal_id=$1) AS customer_pos,
      (SELECT count(*)::int FROM contracts WHERE proposal_id=$1) AS contracts,
      (SELECT count(*)::int FROM service_orders WHERE contract_id=$2) AS service_orders`,
    [proposalId,contractId]);
  assert.deepEqual(counts.rows[0],{origin_links:1,customer_pos:1,contracts:1,service_orders:1});
  // Replay the same real PostgreSQL documents through the actual CRM UI's three independent page contracts.
  const list=(who:string,view:string)=>crmList(setTestIdentity(new Request(
   'http://localhost/api/crm?'+new URLSearchParams({view,page:'1',pageSize:'25'})),who));
  const reads=await Promise.all(['leads','opportunities','clients'].map(view=>list(owner,view)));
  assert.deepEqual(reads.map(response=>response.status),[200,200,200]);
  const pages=await Promise.all(reads.map(response=>response.json())) as Parameters<typeof validateCrmPages>[0];
  assert.doesNotThrow(()=>validateCrmPages(pages,[1,1,1]),
   'CRM worklist must consume complete pages from the same authorized real PostgreSQL source');
  assert.ok(pages[0].leads.some(lead=>lead.id===leadId&&lead.clientId===clientId));
  assert.ok(pages[1].opportunities.some(opp=>opp.id===opportunityId&&opp.proposalId===proposalId));
  assert.ok(pages[2].clients.some(client=>client.id===clientId));
  const opportunityRequest=(who:string)=>crmOpportunity(setTestIdentity(new Request(
   'http://localhost/api/crm/opportunities/'+opportunityId),who),params(opportunityId));
  const projection=await opportunityRequest(owner);
  assert.equal(projection.status,200);
  const detail=await projection.json() as {projection:{id:string;leadId:string;client:{id:string}|null;
   proposal:{id:string;status:string;total:string}|null;history:Array<{action:string}>}};
  assert.equal(detail.projection.id,opportunityId);
  assert.equal(detail.projection.leadId,leadId);
  assert.equal(detail.projection.client?.id,clientId);
  assert.equal(detail.projection.proposal?.id,proposalId);
  assert.equal(detail.projection.proposal?.status,'accepted');
  assert.equal(detail.projection.proposal?.total,'12505000');
  assert.ok(detail.projection.history.length>0,'opportunity must retain persisted command history');
  const osRead=await serviceOrderRead(setTestIdentity(new Request(
   'http://localhost/api/orders/'+serviceOrderId),owner),params(serviceOrderId));
  assert.equal(osRead.status,200,'the linked OS must be navigable as a real owner-scoped object');
  assert.equal((await opportunityRequest(outsider)).status,404,
   'foreign user may not read CRM opportunity documents even knowing their UUID');
  assert.equal((await serviceOrderRead(setTestIdentity(new Request(
   'http://localhost/api/orders/'+serviceOrderId),outsider),params(serviceOrderId))).status,404,
   'foreign user may not access downstream OS through a commercial document ID');
  const foreignLists=await Promise.all(['leads','opportunities','clients'].map(view=>list(outsider,view)));
  assert.deepEqual(foreignLists.map(response=>response.status),[200,200,200]);
  const foreignPages=await Promise.all(foreignLists.map(response=>response.json())) as Parameters<typeof validateCrmPages>[0];
  assert.doesNotThrow(()=>validateCrmPages(foreignPages,[1,1,1]));
  assert.equal(foreignPages[0].leads.length,0);
  assert.equal(foreignPages[1].opportunities.length,0);
  assert.equal(foreignPages[2].clients.length,0);
  console.log('CISNE_S24_CRM_CLIENT_PO_CONTRACT_OS_DOCUMENT_LINEAGE_AND_AUTHORIZED_UI_PAGES_PG_PASS');
});

test('a qualified CRM lead without a client can be linked later without stranding its opportunity',async()=>{
  const newProposalId=randomUUID();
  const createLead={action:'createLead',key:randomUUID(),lead:{id:unlinkedLeadId,contactName:'Contato sem cadastro ERP',companyName:'Prospecto CRM CI',contactEmail:null,source:'referral'}};
  assert.equal((await crmCommand(request('/api/crm',createLead))).status,201);
  const qualify={action:'qualifyLead',key:randomUUID(),leadId:unlinkedLeadId,expectedVersion:1,outcome:'qualified',clientId:null};
  assert.equal((await crmCommand(request('/api/crm',qualify))).status,200);
  assert.equal((await crmCommand(request('/api/crm',{action:'createOpportunity',key:randomUUID(),opportunity:{id:unlinkedOpportunityId,leadId:unlinkedLeadId,title:'Oportunidade prospectada sem cliente',amountCents:125050}}))).status,201);
  assert.equal((await crmCommand(request('/api/crm',{action:'changeStage',key:randomUUID(),opportunityId:unlinkedOpportunityId,expectedVersion:1,stage:'proposal'}))).status,200);
  const blocked=await crmCommand(request('/api/crm',{action:'createDraftProposal',key:randomUUID(),opportunityId:unlinkedOpportunityId,proposalId:newProposalId,expectedVersion:2,scope:'Proposta de prospecto ainda sem cliente',validUntil:'2099-12-31'}));
  assert.equal(blocked.status,409);
  assert.equal((await body(blocked)).code,'CLIENT_REQUIRED');
  const linked=await crmCommand(request('/api/crm',{action:'linkLeadClient',key:randomUUID(),leadId:unlinkedLeadId,expectedVersion:2,clientId}));
  assert.equal(linked.status,200,JSON.stringify(await body(linked)));
  const repairedDraft=await crmCommand(request('/api/crm',{action:'createDraftProposal',key:randomUUID(),opportunityId:unlinkedOpportunityId,proposalId:newProposalId,expectedVersion:3,scope:'Proposta de prospecto vinculada ao cliente ERP',validUntil:'2099-12-31'}));
  assert.equal(repairedDraft.status,201,JSON.stringify(await body(repairedDraft)));
  const persisted=await db.query(`SELECT l.client_id,o.client_id AS opportunity_client_id,p.client_id AS proposal_client_id
    FROM crm_leads l JOIN crm_opportunities o ON o.lead_id=l.id AND o.owner_id=l.owner_id
    JOIN crm_opportunity_proposals cp ON cp.opportunity_id=o.id AND cp.owner_id=o.owner_id
    JOIN proposals p ON p.id=cp.proposal_id AND p.owner_id=cp.owner_id
    WHERE l.owner_id=$1 AND l.id=$2`,[owner,unlinkedLeadId]);
  assert.deepEqual(persisted.rows[0],{client_id:clientId,opportunity_client_id:clientId,proposal_client_id:clientId});
});
