export type ModuleIconKey = "accounting"|"activity"|"assets"|"billing"|"building"|"calendar"|"dashboard"|"field"|"file"|"finance"|"inventory"|"orders"|"people"|"procurement";
export type ModuleNavItem = { readonly id: string; readonly label: string; readonly icon: ModuleIconKey };
export type ModuleGroup = { readonly id: string; readonly label: string; readonly items: readonly ModuleNavItem[] };
const item=(id:string,label:string,icon:ModuleIconKey):ModuleNavItem=>({id,label,icon});
export const moduleGroups: readonly ModuleGroup[]=[
 {id:"operations",label:"INÍCIO E OPERAÇÃO",items:[item("operational-view","Visão operacional","dashboard"),item("enterprise-dossiers","Dossiês empresariais","file"),item("field-service-cockpit","Field Service Cockpit","activity"),item("resource-planning","Resource Planning Board","calendar"),item("service-orders","Ordens de serviço","orders"),item("service-needs","Necessidades de serviço","orders"),item("employee-inbox","Minha caixa de OS","field"),item("execution","Execução","field"),item("measurements","Medições","procurement")]},
 {id:"commercial",label:"COMERCIAL E RELACIONAMENTO",items:[item("crm","CRM e Vendas","people"),item("clients-proposals","Clientes e propostas","people"),item("proposals-purchase-orders","Propostas e PO","file")]},
 {id:"supply",label:"CONTRATOS E SUPRIMENTOS",items:[item("contracts","Contratos","file"),item("purchases","Compras","procurement"),item("inventory-purchases","Estoque e compras","inventory")]},
 {id:"resources",label:"RECURSOS E LOGÍSTICA",items:[item("assets","Frota e ativos","assets"),item("professionals","Profissionais","field")]},
 {id:"finance",label:"FINANCEIRO E CONTROLADORIA",items:[item("billing","Faturamento","billing"),item("finance-overview","Visão financeira","dashboard"),item("finance","Financeiro","finance"),item("cash-flow","Fluxo de caixa","finance"),item("treasury","Tesouraria","accounting"),item("payables","Contas a pagar","billing"),item("payment-runs","Lotes de pagamentos","finance"),item("collections","Cobrança e inadimplência","finance"),item("bank-reconciliation","Caixa e conciliação","accounting"),item("fiscal","Fiscal e tributos","file"),item("accounting","Contabilidade","accounting"),item("ledger","Razão contábil","accounting"),item("close","Fechamentos","calendar")]},
 {id:"admin",label:"ADMINISTRAÇÃO E GOVERNANÇA",items:[item("enterprise-governance","Governança empresarial","building")]}
];
export const moduleItems=moduleGroups.flatMap((group)=>group.items);
const moduleLabels=new Set(moduleItems.map((entry)=>entry.label));
export function isModuleLabel(label:string){return moduleLabels.has(label);}
export function moduleHash(label:string){return isModuleLabel(label)?"#"+encodeURIComponent(label):"#";}
export function moduleFromHash(hash:string){
 const raw=hash.startsWith("#")?hash.slice(1):hash;
 try{
  const decoded=raw?decodeURIComponent(raw):"Visão operacional";
  return isModuleLabel(decoded)?decoded:"Visão operacional";
 }catch{
  return "Visão operacional";
 }
}

/** Search vocabulary is presentation-only; each alias resolves to a real typed module. */
export const moduleSearchAliases: Readonly<Record<string,readonly string[]>>={
 "Ordens de serviço":["os","ordens","serviços","ordem operacional"],
 "Minha caixa de OS":["minhas ordens","caixa de ordens","fila pessoal","ordens atribuídas"],
 "Necessidades de serviço":["solicitações de serviço","requisições de serviço","necessidades"],
 "Execução":["apontamentos","produção","diário de execução"],
 "Medições":["boletins de medição","medições de serviço"],
 "Clientes e propostas":["cadastro de clientes","clientes"],
 "Propostas e PO":["pedidos comerciais","pedidos do cliente","propostas comerciais"],
 "Frota e ativos":["veículos","equipamentos","patrimônio"],
 "Profissionais":["colaboradores","equipe","pessoal"],
 "Estoque e compras":["materiais","estoque","almoxarifado"],
 "Visão financeira":["indicadores financeiros","posição financeira"],
 "Contas a pagar":["obrigações","fornecedores a pagar","pagamentos"],
 "Lotes de pagamentos":["lotes financeiros","pagamento em lote"],
 "Cobrança e inadimplência":["cobranças","devedores","inadimplência"],
 "Caixa e conciliação":["conciliação bancária","extratos","movimentações bancárias"],
 "Razão contábil":["ledger","razão","partidas"],
 "Fechamentos":["fechamento contábil","encerramento mensal"],
 "Dossiês empresariais":["dossiê","rastreabilidade documental"],
 "Governança empresarial":["auditoria","aprovações","permissões"],
};
