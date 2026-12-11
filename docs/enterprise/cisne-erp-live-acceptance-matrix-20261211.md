# CISNE ERP — Matriz viva integral de capacidades, evidências e release

> **Corte da auditoria:** 11/12/2026; base auditada `main@40df1ee62eeaad3cdb2ff6e3263b32c15ad0a122`.
> **Primeira consolidação:** PR #591, commit `caac4f24b2d3e84c14ca9a0ec0ef6fb071b44221`.
> **Frentes adicionais:** propostas PR #592; paginação de extratos PR #594.
> **Deploy HML em produção do ambiente de testes:** `40df1ee62...` (não é o candidato atual). Sem autorização de Production.

## Status e evidências: critérios rigorosos

`PASS` = comportamento e testes exigidos executados no ambiente indicado e anexados ao SHA. `PARTIAL` = implementação localizada, mas integração/aceite ainda insuficiente. `FAIL` = teste real reproduziu defeito. `MISSING` = capacidade exigida inexistente após inspeção. `BLOCKED` = bloqueio externo comprovado. `NOT TESTED` = ainda não verificado com profundidade suficiente.

**Não confundir** CI de código, execução PostgreSQL isolada, HML publicada, UAT empresarial e prontidão de produção. Os 60 gates históricos não representam a completude global do ERP.

## Frentes responsáveis e capacidades a comprovar

| Frente | Domínio / capacidade | Estado atual | Origem canônica / evidência inicial | Próximo gate concreto |
|---|---|---|---|---|
| 01 | Arquitetura, fontes de verdade e duplicidades | PARTIAL | `db/schema.ts`, `lib/application/`, inventário integral adjacente | comparar projeções, APIs e FKs por entidade, detectar duplicidades reais |
| 02 | Autenticação, segregação e isolamento multiempresa | PARTIAL | `lib/api/http.ts`, testes de tenancy | dois usuários/empresas reais, sessão, revogação e negativos de API em HML |
| 03 | NextCRM, SSO e sincronização | PARTIAL | `integrations/nextcrm-bridge-overlay/`, testes bridge | idempotência outbox, login integrado, documentos e falhas de rede em HML |
| 04 | Clientes, leads, contatos e CRM | PARTIAL | `app/api/clients/`, `app/api/crm/` | criar, atualizar e relacionar via sessão empresarial e testar deduplicação |
| 05 | Propostas, revisões, aprovação e pedidos | PARTIAL | `app/api/proposals/`, PR #592, migração 0060 | CI SHA exato da revisão, fluxo documento sucessor, regressão e HML |
| 06 | Contratos e aditivos | PARTIAL | `app/api/contracts/` | contrato→OS e aditivos/condições/encerramento em HML |
| 07 | OS, planejamento e recursos | PARTIAL | `app/api/orders/`, `app/api/resources/` | transições, alocação, concorrência e encerramento |
| 08 | Apontamentos, medições e estornos | PARTIAL | `app/api/enterprise/operational-chain/route.ts`, PR #589 | conferência de reversões na mesma OS publicada e aceite |
| 09 | Faturamento, recebíveis e cobranças | PARTIAL | `lib/application/billing.ts`, `app/api/finance/` | medição→fatura→título→liquidação sem duplicação |
| 10 | Tesouraria, extratos e conciliação | PARTIAL | PRs #588/#590/#594; migration 0059 | CI integrado, SQL de unicidade, 2 tenants, HML de conciliação |
| 11 | Contas a pagar, pagamentos e lotes | PARTIAL | `app/api/payables/`, `app/api/finance/payment-runs/` | compra→título→lote→liquidação e retries |
| 12 | Fornecedores, suprimentos e compras | PARTIAL | `app/api/procurement/` | requisição→pedido→recebimento→AP e 3-way match |
| 13 | Estoque, MRP, patrimônio e alocação | PARTIAL | `app/api/inventory/`, `app/api/mrp/`, `app/api/assets/` | reservas concorrentes, saldo físico, consumo e rastreabilidade |
| 14 | Locação, frota, despachos e transporte | PARTIAL | `app/api/rentals/`, `app/api/transport/` | contrato→viagem/locação→apontamento→medição/fatura |
| 15 | Fiscal e documentos eletrônicos | BLOCKED | `app/api/fiscal/`; registros manuais, sem transmissão oficial comprovada | provedores, certificados, credenciais e homologação legal aplicáveis |
| 16 | Razão, partidas dobradas e controladoria | PARTIAL | `app/api/accounting/`, `lib/application/*posting*` | lançamentos origem→GL, fechamento e estorno equilibrado |
| 17 | MinIO, anexos, revogação e auditoria | NOT TESTED | `integrations/nextcrm-bridge-overlay/`, cenários históricos | testar upload/download/revogar/403/404 no SHA HML atual |
| 18 | Gateway, jobs, worker e outbox/inbox | PARTIAL | `integrations/nextcrm-bridge-overlay/`, CI bridge | execução/retry/quarentena reais em HML, sem efeitos duplicados |
| 19 | E2E, regressão visual e segurança negativa | NOT TESTED | `test/integration/`, workflows GitHub | prova E2E autenticada ponta a ponta publicada na HML |
| 20 | Integração, CI/CD e Railway HML | BLOCKED | PRs #591/#599/#601; issues #593/#598; `scripts/staging-ci-release-gate.mjs` | sem backup por decisão do proprietário; preflight SQL real, CI completo no SHA final, deploy e UAT |

**Observação:** PARTIAL não significa defeito comprovado. Significa que a capacidade **não pode ser classificada como PASS** sem toda a evidência requerida.

## Jornadas obrigatórias (ambiente HML, commit candidato)

| Jornada | Estado | Testes de partida / aceite exigido |
|---|---|---|
| A — comercial até liquidação e GL | NOT TESTED | `test/integration/order-to-cash-fictitious-journey.test.ts`; HML end-to-end autenticada ainda pendente |
| B — compras até GL | NOT TESTED | `test/integration/procurement-three-way-match.test.ts`; HML e conciliação pendentes |
| C — locação e faturamento | NOT TESTED | `test/integration/rental-lifecycle.test.ts`; HML pendente |
| D — transporte e faturamento | NOT TESTED | `test/integration/transport-dispatch.test.ts`; HML pendente |
| E — NextCRM integrado | NOT TESTED | bridge CI e sessão/identidade reais em HML pendentes |
| F — financeiro, bancos e escrituração | NOT TESTED | origens, títulos, saldos e GL em HML pendentes |
| G — multiempresa com referências coincidentes | NOT TESTED | testes de isolamento PostgreSQL candidatos em #590/#592; HML pendente |
| H — interrupções e recuperação | NOT TESTED | fault-injection/rollback e replay em HML pendentes |

## Evidência por alteração e critérios de promoção

| Mudança | PR | Teste principal | SHA a verificar | HML |
|---|---|---|---|---|
| Tesouraria: paginação inválida | #588 / #591 | `treasury-pagination.test.ts` | `caac4f24...` e sucessores | não publicada |
| Contagem operacional com estornos | #589 / #591 | `operational-chain-active-execution.test.ts` | `caac4f24...` e sucessores | não publicada |
| Extrato único por empresa | #590 / #591 / #599 | `bank-statement-multiowner-uniqueness.test.ts`; `enterprise-index-migrations-preflight.test.ts` | SHA candidato de #591 após integrar #599 | índice 0059 ainda não aplicado; preflight SQL real pendente |
| Revisão comercial imutável e CRM | #592 / #599 | `proposal-revision-lineage.test.ts`; `enterprise-index-migrations-preflight.test.ts` | SHA candidato final | migration 0060 ainda não aplicada; preflight SQL real pendente |
| Paginação de extratos | #594 | `bank-statement-pagination.test.ts` | SHA da PR #594 | não publicada |

## Bloqueios de release fail-closed

1. **Decisão expressa de 11/12/2026:** proprietário dispensou qualquer backup/snapshot/dump da Railway Homologation e assumiu risco de perda irrecuperável, conforme **issue #593**. Não executar backup. Essa dispensa NÃO substitui preflight SQL real de 0059/0060, locks/transação, auditoria do schema nem gates de release. A migração continua BLOCKED por **preflight e CI pendentes**, não por falta de consentimento para backup.
2. Gates `NO_GO:S28_RELEASE_RUNTIME_TREE_CHANGED` e `NO_GO:S28_RELEASE_CI_NOT_APPROVED` existiram em tentativas anteriores e **não devem ser desativados**. Exigir full-stack, PostgreSQL-only, NextCRM custom bridge no exato SHA e branch HML.
3. O browser externo de HML não fornece, por si, uma sessão autenticada. Sem sessão de UAT autorizada e sem release candidato publicado, nenhuma jornada nova pode ser chamada de homologada.
4. Produção fora do mandato; não atualizar services/branches de Production.

## Política de atualização

Após cada CI concluída, registrar resultado **no SHA**. Após cada HML deploy autorizado sem backup (risco formalizado na issue #593), com preflight SQL de leitura e integridade verificáveis, anexar deployment ID, dados sintéticos, SQL/evidência de leitura, logs e UAT; só então promover o estado da capacidade para PASS. Reabrir PARTIAL/FAIL se regressões reaparecerem. Não inventar porcentagem global.

## Continuidade executiva — 11/12/2026, rodada adicional

- **Issue #593:** dispensa de backup/snapshot/dump decidida pelo proprietário para HML exclusivamente; risco de perda irrecuperável assumido. O ambiente de produção não foi alterado.
- **PR #599:** preflight SQL apenas leitura para migrações 0059 e 0060, antes de DDL, com erro NO_GO por duplicidade, referência de proprietário vazia, vínculo anterior ausente, cross-tenant ou autorreferência. Consulta de dados reais do HML **ainda não executada**; CI do SHA atual pendente.
- **PR #600:** rota de detalhe dos extratos corrige `NaN`, paginação inválida, filtros duplicados/inesperados e `lineId` não UUID, mantendo UI. CI da correção ainda pendente.
- **PR #601:** promoção para a branch Railway Homologation criada como DRAFT, sem merge e sem deploy.
- **CI #591:** ao menos dois jobs externos falharam antes dos testes ao obter imagens no Docker Hub (HTTP 500/504 em autenticação). Não aprovar o candidato até passar os mesmos gates.
- **Issue #598:** duas suites HML de dupla aprovação e MinIO falharam antes das operações-alvo, aguardando sincronização de cliente ERP→NextCRM. Reexecução das suites e causa raiz ainda pendentes.
