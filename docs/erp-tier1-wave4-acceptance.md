# CISNE ERP Tier 1 — matriz executável de integridade e aceite
Data de referência: 2026-11-29. Nova frente de evolução no PR sobre o Superlote 3.

## Escopo efetivamente implementado nesta leva
O motor `enterpriseTransactionIntegrity` confere **30 invariantes** com SQL sobre documentos canônicos em uma transação `REPEATABLE READ READ ONLY`, com escopo do proprietário autenticado. `erpProcessProbes` observa **20 marcos** comerciais, operacionais, de compras, estoque, financeiros, de tesouraria, fiscais e contábeis. Os números são evidências de *existência de registros*, não homologação automática.

A rota `GET /api/enterprise/tier1-readiness` reúne as invariantes, os marcos, as sete dependências externas não verificadas e os eventos de tratamento. A rota `POST` registra decisões imutáveis de acompanhamento com chave idempotente, responsável autorizado, prazo, justificativa e referência de evidência. Não altera dados operacionais nem marca um controle como resolvido. Em staging compartilhado, decisões de pessoas ficam bloqueadas.

## Matriz de aceite

| Domínio | Teste de aceitação executável | Evidência mínima | Condição de GO |
| --- | --- | --- | --- |
| CRM → Propostas → PO → Contrato | Estágio não contradiz aceites e contratos; histórico preservado | `CRM_DOCUMENT_STAGE_DIVERGENCE`, `CRM_LOST_WITH_COMMITMENT`, `CONTRACT_ACTIVE_PROPOSAL_NOT_ACCEPTED` | 0 divergências críticas, transição UAT com versionamento |
| Contrato → OS → Execução → Medição | Titular/cliente consistente, apontamento rastreado, aprovações segregadas | `CONTRACT_CLIENT_MISMATCH`, `SERVICE_MEASUREMENT_APPROVAL_MISSING`, `SERVICE_MEASUREMENT_SELF_APPROVAL` | 0 divergências críticas e testes com identidades distintas |
| Compras → Recebimento → Estoque | Quantidade recebida corresponde à movimentação e não cria saldo negativo | `PO_RECEIPT_STOCK_DIVERGENCE`, `PO_LINE_OVERRECEIVED`, `STOCK_NEGATIVE` | Três-vias e saldo físico testados por usuário autorizado |
| Medição → Fatura → AR | Fatura vinculada à medição da OS e título do mesmo valor | `INVOICE_MEASUREMENT_ORIGIN_MISMATCH`, `INVOICE_RECEIVABLE_MISMATCH` | Origem e valores conciliados, sem emissão falsa |
| AR → Caixa → Banco | Pagamentos não ultrapassam título e vínculos de conciliação ativos | `RECEIVABLE_OVERSETTLED`, `BANK_MATCH_ON_REVERSED_RECEIPT` | Teste banco real, conciliação e estorno com provas independentes |
| AP → Contabilidade | Obrigações não são pagas duas vezes e diário publicado é equilibrado | `PAYABLE_OVERPAID`, `POSTED_JOURNAL_UNBALANCED`, `PAYABLE_LEDGER_AMOUNT_MISMATCH` | Regras de contabilização habilitadas e lançamentos assinados |
| Fechamento | Período bloqueia lançamentos posteriores e reversões incoerentes | `finance-period-integrity`, `order-to-cash-fictitious-journey` e dossiê | Fechamento gerencial-contábil revisado, aceite externo obrigatório |
| Segurança e auditoria | Teste cross-owner negativo, trilhas append-only, decisão idempotente | `erp-tier1-readiness.test.ts`, UAT com colaboradores distintos | Login pessoal, matriz RBAC, segregação de funções e logs revisados |
| Tributário/NextCRM/infraestrutura | Integração com retornos reais e cenários de falha/reprocessamento | Autorizações externas, relatório de carga, testes de recuperação | **Não verificado nesta leva** |

## Critério de liberação
**Nunca emitir GO automático.** Uma auditoria sem divergências só indica que as regras cobertas não identificaram erros naquele snapshot. A aprovação exige: CI completo verde no SHA exato; homologação isolada Railway; contas de teste individuais; evidências de autorização, execução, medição, faturamento, recebimento, conciliação e publicação contábil; testes de concorrência, erros e estornos; validação funcional por responsáveis humanos; e verificação externa independente de SEFAZ/bancos/NextCRM, carga e recuperação. Qualquer condição ausente implica **NÃO GO**.

## Engenharia e segurança
- Migração 0051 é aditiva; não reescreve registros históricos.
- `erp_readiness_actions` é append-only; replay só é permitido quando hash, owner e chave coincidem.
- A atribuição de responsabilidade a outro usuário exige vínculo organizacional ativo compartilhado e conta pessoal habilitada.
- Ações de acompanhamento não alteram resultados técnicos nem emitem certificados.
- Testes sintéticos só rodam em `NODE_ENV=test` e bancos descartáveis de loopback; nenhum fixture em staging/produção.
- Depender de dashboards sem os fluxos transacionais reais não é uma homologação aceitável.

## Responsáveis propostos (a definir)
Gestor Comercial (CRM), Coordenador de Operações (OS/execução), Suprimentos/Almoxarifado, Controller e Contador (livros e fechamento), Tesouraria (bancos), Fiscal (autorização externa), TI/SecOps (identidades e disponibilidade), QA/UAT (evidências e aceite). O código não atribui esses nomes automaticamente a pessoas reais.
