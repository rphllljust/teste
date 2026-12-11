# CISNE ERP — Auditoria funcional integral e benchmark ERP open source

**Corte de código analisado:** `main@40df1ee62eeaad3cdb2ff6e3263b32c15ad0a122` em 11/12/2026.  
**Escopo:** produto ERP completo; sem recorte por superlote, PR anterior ou matriz histórica.  
**Estado deste documento:** INVENTÁRIO TÉCNICO INICIAL; não é aceite funcional nem autorização de produção.

## 1. Fundamento e metodologia

O repositório tinha **1.016 arquivos**, **165 rotas HTTP `app/api/**/route.ts`**, **93 testes `test/integration/*.test.ts`** e **68 arquivos de migração SQL** na árvore `main` não truncada. Esses totais são indicadores de cobertura de código, **não de percentual de ERP completo**.

Referências oficiais para comparação de **capacidades** e **integridade entre documentos**, nunca para copiar UI ou reescrever plataforma:

- ERPNext / Frappe: [venda](https://docs.frappe.io/erpnext/selling), [compras](https://docs.frappe.io/erpnext/buying), [contabilidade](https://docs.frappe.io/erpnext/accounting-introduction), [ativos](https://docs.frappe.io/erpnext/assets/introduction).
- Apache OFBiz: [manual de negócio](https://nightlies.apache.org/ofbiz/stable/ofbiz/html5/user-manual.html), [pedidos](https://ofbiz.apache.org/order-management.html), [contabilidade](https://ofbiz.apache.org/accounting.html).
- Odoo Community: [distinção de edições](https://www.odoo.com/page/editions), [código e escopo Community](https://www.odoo.com/page/community).

A equivalência requerida não é ter os mesmos nomes de menus. É executar com uma identidade e uma fonte da verdade por entidade, preservar saldo/competência/referência e negar duplicações e transações cruzadas.

Cada capacidade deve ter as fases **código localizado → regra comprovada → teste integrado → E2E autenticado → HML no SHA exato → UAT assinada**. Não elevar um estágio automaticamente ao próximo.

## 2. Mapa de fontes canônicas identificadas

| Entidade / fato principal | Fonte persistida | Ponto de código |
|---|---|---|
| Cliente | `clients` | `app/api/clients/route.ts` |
| Lead e oportunidade | CRM nativo e vínculo NextCRM explicitamente controlado | `app/api/crm/`, `lib/integrations/nextcrm/` |
| Proposta e revisão | `proposals`, `proposal_lines` | `app/api/proposals/` |
| Contrato | `contracts` | `app/api/contracts/` |
| Ordem de serviço | `service_orders` | `app/api/orders/` |
| Apontamento de execução / anulação | `execution_entries`, `order_events` | `app/api/orders/[id]/execution/route.ts` |
| Medição | `measurements` e vínculos de serviço | `lib/application/service-measurements.ts` |
| Faturamento / recebível | `invoices`, `receivables` | `lib/application/billing.ts`, `app/api/finance/billing/route.ts` |
| Baixa de recebível | `receivable_settlements` | `app/api/finance/receivables/settlements/` |
| Obrigação / pagamento | `payables`, `payable_payments` | `app/api/payables/`, `lib/application/payable-posting.ts` |
| Diário / razão | `journal_entries`, `journal_lines` | `app/api/accounting/journals/` |
| Estoque | `inventory_items`, `inventory_movements` | `app/api/inventory/` |
| Frota e locação | `assets`, `rental_jobs`, `transport_jobs` | `app/api/assets/`, `app/api/rentals/`, `app/api/transport/` |
| Banco / conciliação | `bank_statements`, `bank_statement_lines` | `app/api/bank/`, `app/api/treasury/route.ts` |
| Integração CRM | outbox e mapeamentos assinados | `integrations/nextcrm-bridge-overlay/`, `lib/integrations/nextcrm/` |

**Não criar registros concorrentes para a mesma entidade** sem provar que os contextos e responsabilidades são distintos. Antes de consolidar quaisquer registros existentes, produzir análise de identidade, FK, proprietário e auditoria.

## 3. Inventário por domínio (sem extrapolar verificação)

| Área | Evidência de código encontrada | Diagnóstico atual | Prova crítica faltante |
|---|---|---|---|
| Identidade, empresas e autorização | `app/api/auth/`, `app/api/enterprise/tenants/`, controles HTTP | implementação localizada | E2E de papéis/empresas, sessões e revogações |
| CRM / vendas | `app/api/crm/`, `app/api/clients/` | implementação localizada | qualificação→proposta→conversão e integração CRM |
| Propostas e pedidos comerciais | `app/api/proposals/`, `app/api/purchase-orders/` | lacuna explícita: revisão de proposta desabilitada no detalhe | regras de revisão, unicidade, lineage e testes |
| Contratos | `app/api/contracts/` | implementação localizada | vigência, aditivos, encerramento e contrato→OS |
| OS, execução, medição | `app/api/orders/`, `lib/application/service-measurements.ts` | implementação localizada; indicador de anulações corrigido em PR #589 | jornada completa de execução, estorno e aceite |
| Recursos e profissionais | `app/api/resources/`, `app/api/professionals/` | implementação localizada | reservas e concorrência por janela |
| Frota / transportes | `app/api/transport/`, `app/api/assets/` | implementação localizada | disponibilidade, quilometragem, apontamento e custo |
| Locações e ativos | `app/api/rentals/`, `app/api/assets/` | implementação localizada | devolução, evidências, períodos e faturamento |
| Compras | `app/api/procurement/`, `app/api/purchase-orders/` | implementação localizada | requisição→pedido→recebimento→título |
| Estoque e MRP | `app/api/inventory/`, `app/api/mrp/` | implementação localizada | reservas, valorização, concorrência e reposição |
| Contas a pagar/receber | `app/api/payables/`, `app/api/finance/` | implementação localizada | receita→baixa; compras→pagamento sem duplicação |
| Contabilidade / controladoria | `app/api/accounting/`, `app/api/controlling/` | lançamentos, regras de postagem condicional e fechamentos encontrados | reconciliação integral, competência, estorno e valuation |
| Fiscal e faturamento | `app/api/fiscal/`, `app/api/finance/billing/` | documentos fiscais **manuais**; transmissão oficial não demonstrada | definir documentos/autoridades aplicáveis e integrações autorizadas |
| Governança, BI e exceções | `app/api/workflow/`, `app/api/enterprise/` | implementação localizada | dossiês, projeções, aceite humano e proveniência |

**Legenda de estado:** "implementação localizada" significa que arquivos e rotas foram identificados, não que seu fluxo completo tenha sido testado, implantado ou homologado.

## 4. Constatações sustentadas por leitura direta

1. **Revisão de proposta indisponível:** `app/api/proposals/[id]/route.ts` remove `revision` de `availableCommands` e declara o fluxo de cópia ainda não implementado. Não criar revisão sem contrato de linhagem e identidade única.
2. **Lote de pagamentos não é ordem bancária externa:** `app/api/finance/payment-runs/route.ts` informa que prepara lotes internos e não transmite pagamentos ao banco. Uma contabilização interna não prova transferência de recursos.
3. **Tesouraria não representa saldo online:** `app/api/treasury/route.ts` utiliza último extrato documentado. A API não autoriza inferir saldo disponível em tempo real.
4. **Fiscal manual:** `app/api/fiscal/documents/route.ts` e `app/FiscalWorkspace.tsx` operam sobre documentos declarados; não se pode declarar NF-e/NFS-e/CT-e/MDF-e autorizada.
5. **Contabilidade automática condicional existe:** `lib/application/billing.ts`, `lib/application/receivable-posting.ts` e `lib/application/payable-posting.ts` possuem caminhos de contabilização por regras ativas; documentação anterior que diga "nada automático" não retrata completamente o HEAD atual.
6. **Integridade de faturamento/recebível na estrutura:** `db/schema.ts` declara unicidade `invoices.measurement_id` e `receivables.invoice_id`. Isso reduz duplicação local, mas não prova todos os caminhos de idempotência.
7. **Dossiê operacional supercontava apontamentos anulados:** `app/api/enterprise/operational-chain/route.ts` contava `kind='report'` sem excluir origens estornadas; `app/api/orders/[id]/execution/route.ts` já aplica a exclusão canônica. Correção e teste submetidos na PR #589, aguardando CI.
8. **Paginação de tesouraria:** entrada inválida antes normalizada/encaminhada à consulta; correção submetida na PR #588, ainda não homologada.

## 5. Jornadas e obrigatoriedade de prova

| Jornada | Arquivos / testes de ponto de partida | Aceite ainda exigido |
|---|---|---|
| Lead→proposta→contrato→OS | `test/integration/crm-proposal-to-service-order.test.ts` | IDs persistidos, versiones e transições válidas em HML |
| OS→apontamento→medição→fatura→recebível→liquidação→GL | `test/integration/order-to-cash-fictitious-journey.test.ts`, `billing-receivables.test.ts`, `accounting-auto-billing.test.ts` | sem duplicação, contas corretas, reconciliação e estorno |
| Compra→recebimento→estoque→AP→pagamento | `test/integration/procurement-three-way-match.test.ts`, `accounting-payable-lifecycle.test.ts` | quantidade, valorização, separação de funções e despesas |
| Locação→devolução→medição | `test/integration/rental-lifecycle.test.ts` | períodos, evidências, custo e faturamento |
| Transporte→viagem→apontamento→custo | `test/integration/transport-dispatch.test.ts` | recurso/horímetro/odômetro, relatório, custos e reversão |
| Fechamento e controle multiempresa | `test/integration/finance-cash-close-integrity.test.ts`, `enterprise-tenancy.test.ts` | origem contábil completa, acesso negativo, rollback/restore |

Testes em PostgreSQL descartável são necessários, mas **não substituem** acesso pelo navegador com sessões reais de homologação no SHA publicado.

## 6. Política de implementação e avaliação

- **Design congelado:** zero mudança em CSS, layout, rotas visuais, componentes e identidade visual. Corrigir comportamento usando as telas existentes.
- **Fonte canônica:** não criar outro CRM, outro cliente, outro estoque ou outro financeiro para suprir lacunas já atendidas parcialmente.
- **Integridade:** transação, autorização por tenant/ator, idempotência, versionamento, recibos duráveis, travas concorrentes e lançamento compensatório.
- **Sem sucesso fabricado:** não aceitar HTTP 200, CI verde, print ou frontend sem banco como prova de negócio concluído.
- **Sem alterações destrutivas:** nenhuma migração que apague histórico ou mescle clientes por heurística.
- **Implantação controlada:** CI no HEAD, HML em SHA/digest verificado, UAT, backup/restauração e autorização formal antes de produção.

**Próximas tarefas baseadas em evidência:** terminar gates das PRs #588 e #589; auditar o fluxo de revisão de propostas e PO; provar P2P e O2C até o GL; executar matriz de dois tenants independentes incluindo NextCRM/MinIO; listar integrações fiscais/bancárias externas e seus bloqueios reais.

**Veredito:** a arquitetura possui funcionalidades significativas e lacunas comprovadas, mas não há base atual para atribuir percentual global de conclusão, nem para aprovar produção.
