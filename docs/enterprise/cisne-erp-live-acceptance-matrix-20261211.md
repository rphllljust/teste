# CISNE ERP — Matriz viva integral de capacidades, evidências e release

## Corte auditável do release publicado — 11/12/2026, 21:29 UTC

**SHA empresarial publicado e atestado:** `1b05e36f124d4c1958f4e20a8f85dcb0ebafd0ad`; Railway ERP deployment `8b54ff0a-933f-4559-bb31-c06339003f8c` SUCCESS, worker `58bfb02e-b41e-458a-a1b4-d7d53ecafc45` SUCCESS. Ambiente exclusivo `homologation`, projeto `cisne-superlote28-hml`. Predeploy ERP `CISNE_STAGING_RELEASE_GATE_APPROVED` no SHA exato, incluindo full-stack, PostgreSQL-only, bridge NextCRM; 9 serviços healthy, sem alteração na Production e sem backups.

| Capacidade | Aceite observado | Evidência imutável e restrição |
|---|---|---|
| AP / pagamentos em lote, replays e ACL A/B | **PASS — HML** | [Run 48873738236](https://github.com/rphllljust/teste/actions/runs/48873738236), artefato `16568526781`, 1/1 PASS. Lançamentos anteriores sem regra eram somente baixa operacional, NÃO GL. |
| AP / GL nativo e conciliação / estorno A/B | **PASS — HML dirigido** | [Run 48875034507](https://github.com/rphllljust/teste/actions/runs/48875034507), artefato `16569122568`, 1/1 PASS; regras internas ativadas só quando ausentes; obrigação, pagamento e reversão com diários equilibrados, conciliação, idempotência e isolamento. |
| AR comercial/contrato/OS/medição → fatura e recebimento → GL → banco/estorno A/B | **PASS — HML dirigido** | [Run 48879155473](https://github.com/rphllljust/teste/actions/runs/48879155473), artefato `16570916907`, 1/1 PASS no SHA `1b05e36f`; três diários por owner, origem contábil e reversão, replay e negativas 404. |
| Fechamento de competência isolada futura A/B | **PASS — HML somente da competência sintética** | [Run 48879164497](https://github.com/rphllljust/teste/actions/runs/48879164497), artefato `16571056930`, 1/1 PASS no SHA `1b05e36f`: preflight, fechamento 201, replay 200, sobreposição 409, operações/estornos após fechar 409, cross-owner 404. |
| Fechamento das competências correntes / históricas | **NO-GO — FATOS LEGADOS** | Preflight real encontrou `invoicesWithoutVerifiedPosting`, `unpostedCashEvents`, `unpostedPayables`, `unpostedPayablePayments` em ambos proprietários. Não inventar, migrar automaticamente ou omitir diários de origem. |
| Locação e transporte, ativos, profissionais, reservas e medições | **PASS — HML dirigido** | [Run 48879175423](https://github.com/rphllljust/teste/actions/runs/48879175423), artefato `16570614396`, dois testes PASS no SHA `1b05e36f`, replay, reserva concorrente 409, foreign owner 404, apontamento e medição persistidos. Não implica fatura/GL de locação e transporte nem fiscalização externa. |
| Estorno de AR ainda conciliado | **PASS HML — negativa real nos dois proprietários** | PR #610 publicada no SHA empresarial `1b05e36f`; regressão HML reforçada pela PR #616: [run 48881262870](https://github.com/rphllljust/teste/actions/runs/48881262870), artefato `16572826152`, **1/1 PASS**. Em ambos proprietários, estorno enquanto conciliado recusado com `409 BANK_RECONCILIATION_ACTIVE`, extrato permaneceu conciliado; após `unmatch`, estorno de origem, diário inverso e replay idempotente comprovados. |
| NextCRM/MinIO/S30 dual-owner | **PASS HML — SHA atual** | [Run 48879175087](https://github.com/rphllljust/teste/actions/runs/48879175087), **6/6 jobs SUCCESS** no SHA runtime `1b05e36f`: documentary 1/1 PASS (artefato `16570817900`), dual-owner 1/1 PASS (artefato `16571482303`), core, visual, Inngest e egress. Evidências anteriores do SHA `a90551bb` preservadas. |
| NextCRM ASYNC-09 / SYNC-11 | **PASS HML — regressão anterior resolvida** | [Run 48880206596](https://github.com/rphllljust/teste/actions/runs/48880206596), **6/6 Playwright PASS**, artefato `16571292887`, SHA runtime e CSS atestados; cenário ASYNC-09 executou 2 atualizações de perfil, conta remota única, website consistente e outbox concluído. Worker `1b05e36f` processou 17/17 eventos em 3 passagens no mesmo cron e esvaziou fila. Issue [#598](https://github.com/rphllljust/teste/issues/598) **CLOSED**, causa original documentada. Efeito único Inngest e recuperação após outage induzido NÃO foram provados nesta suíte. |
| Testes isolados PG, integridade multiempresa e bridge | **PASS para CI exata, não homologação global** | Full-stack, PostgreSQL-only, identity e NextCRM bridge do SHA `1b05e36f` concluídos SUCCESS. Testes funcionais A/B HML acima são comprovações independentes. |
| Fiscal externo, emissão oficial, conciliação bancária externa e Tier 1 integral | **NOT ATTESTED / NO-GO global** | Registros fiscais manuais não demonstram autorização/transmissão fiscal eletrônica. Lançamentos bancários homologados foram internos e sintéticos, sem remessa externa. Fechamento das competências correntes permanece bloqueado por origens contábeis históricas irregulares. Regressão específica NextCRM #598 está RESOLVIDA; não confundir com resiliência universal e fault-injection. |

**Critério de atualização:** um resultado `PASS` vale somente para o cenário, proprietários, SHA e artefato citados; novos merges exclusivamente de teste/documentação não alteram o SHA empresarial publicado. Preservar trilha de preflight, reexecuções obrigatórias e evidência de HML por release. Nenhum controle foi relaxado.

---



## Atualização transacional financeira — 11/12/2026 (prevalece sobre os estados históricos abaixo)

**Release de aplicação realmente publicado em Railway HML:** `a90551bb89f6126e248276c93bb06d1901d47174`, deployments ERP `fb1ae937-8bd1-438e-a076-bb0150ef61f7` e worker `3f328fc6-f2a8-4731-b2d5-74c430435534`. A branch de HML já integrou PR #605 (merge `a5cc143e`), PR #606 (merge `1c061d37`) e PR #607 (merge `087c1155`), mas estes commits só alteraram **teste/workflow/documentação**; não constituem novo SHA de aplicação implantado. Production não foi alterada.

| Capacidade / cenário | Estado comprovado | Evidência, limitação e próximo gate |
|---|---|---|
| Obrigações a pagar e pagamento em lote com 2 proprietários | **PASS HML dirigido** | [Run 48873738236](https://github.com/rphllljust/teste/actions/runs/48873738236), job `150296809693`, **1/1 PASS**, artefato `16568526781`: obrigação por owner, preparo/executar lote, baixa total, replay 200, execução terminal 409, estrangeiro 404 para obrigação/lote/comando. Confirma somente baixas financeiras internas, sem remessa real. |
| Razão automático de AP/pagamento, partidas dobradas e GL | **PASS HML dirigido para novos registros** | [Run 48875034507](https://github.com/rphllljust/teste/actions/runs/48875034507), 1/1 PASS em PostgreSQL real, artefato `16569122568`, SHA aplicação `a90551bb`. Ambos os owners com `payable_accrual` + `payable_payment` ativas, mesma conta passivo, sem sobrescrever regra existente; reconhecimento, pagamento e reversão com **3 diários equilibrados por owner**, origens e IDs auditados. Os fatos legados não foram contabilizados retroativamente. |
| Conciliação bancária e estorno AP | **PASS HML dirigido** | No mesmo artefato `16569122568`, ambos proprietários: importação de extrato interno, conciliação HTTP 201, replay 200, desconciliação 201, reversão e saldo a pagar integralmente recomposto; acesso estrangeiro a banco/obrigação/lote 404 e razão sem dados estrangeiros. Não houve transferência bancária externa. |
| Pré-fechamento financeiro atual | **BLOCKED por integridade legada** | O E2E do GL capturou `precloseReadyForOwnerPeriod=false` nos dois owners, com `invoicesWithoutVerifiedPosting`, `unpostedCashEvents`, `unpostedPayables` e `unpostedPayablePayments`. **Não** criar diários fictícios para aprovar fechamento; exigir investigação de origem, retificação contábil legal e novo preflight. |
| AR comercial → medição → fatura → baixa | **PASS HML dirigido** | [Run 48870708180](https://github.com/rphllljust/teste/actions/runs/48870708180), core test `superlote30-hml-operation-to-cash.spec.mjs` 1/1 PASS. **Não** comprova que GL de faturamento/recebimento estava configurado. |
| AR → GL → extrato → estorno e origem contábil | **NOT ATTESTED** | PR #609 introduz jornada autenticada A/B com regras de ativo/receita e caixa, diários nativos, match/unmatch e estorno. PR #610 corrige o estorno de recebível ainda conciliado, com teste real PostgreSQL; nenhuma delas está aprovada em HML no corte deste registro. |
| Sincronização ASYNC-09 / SYNC-11 | **FAIL / issue #598 reaberta** | [Run 48872895196](https://github.com/rphllljust/teste/actions/runs/48872895196): 5/6 PASS, polling 300000ms para `mapped=true`, `sync.status=completed`, `accountCount=1` falhou antes de PATCH/replay. Permanecem válidos PASS anteriores de documentos/MinIO e dupla aprovação (runs 48870708061 e 48870708014). PR #608 adiciona diagnóstico sanitizado; PR #611 (DRAFT) propõe drenagem limitada do worker, sem relaxar segurança. |
| Continuidade operacional/estoque/fiscal manual | **PASS parcial por caso** | Jornada dirigida de suprimentos/estoque 1/1 PASS e casos patrimônio/fiscal manual 2/2 PASS em [run 48870708180](https://github.com/rphllljust/teste/actions/runs/48870708180). Emissão fiscal eletrônica oficial, locações, transporte e rastreabilidade contábil transversal seguem não homologados integralmente. |
| PostgreSQL, integridade e CI | **CI não substitui HML** | PR #605 teve full-stack e PostgreSQL-only SUCCESS; deploys ERP/worker `a90551bb` e nove serviços online. Para novos SHAs, exigir CI e preflight exatos, publicação identificada e E2E autenticado após cada deploy relevante. |

**NO-GO para homologação integral Tier 1:** regras contábeis efetivamente ativas e GL/AP/AR, conciliação/estornos, preflight de fechamento, regressão de sync e setores independentes ainda dependem de evidências de HML. Não atribuir porcentagem global. Sem backup, redesign, credenciais públicas ou mudanças em Production.

---


## Estado mais recente verificado — 11/12/2026, Railway Homologation (prevalece sobre o corte histórico abaixo)

**Código empresarial publicado:** `a90551bb89f6126e248276c93bb06d1901d47174` (ERP deployment Railway `fb1ae937-8bd1-438e-a076-bb0150ef61f7`, SUCCESS). **Worker sincronização:** mesmo SHA, deployment `3f328fc6-f2a8-4731-b2d5-74c430435534`, SUCCESS. **Branch HML:** `feat/cisne-superlote28-outbox-hml-20261206`; **merge exclusivamente CI** da PR #603 `989fc2f745fb34e4e1925a59559a048f732e11da`, que não modifica a aplicação. **Production:** não alterada. **Backup/snapshot/dump:** não executado, conforme decisão da issue #593.

### Gates e dados transacionais observados — fontes imutáveis

| Prova | Status restrito ao alcance real | Evidência e ressalva |
|---|---|---|
| Runtime + pré-migração SQL 0059/0060 | PASS | Railway `fb1ae937`; log `CISNE_STAGING_RELEASE_GATE_APPROVED` e preflights `CISNE_ENTERPRISE_INDEX_PREFLIGHT_PASS` (2 verificações 0059, 3 de 0060). Não se inferem migrations de versões futuras. |
| ERP/NextCRM bridge e identidades | PASS para cenários assinados | [HML acceptance 48870708180](https://github.com/rphllljust/teste/actions/runs/48870708180), jobs core, dual-owner, documentary, Inngest e egress SUCCESS; [dupla aprovação independente 48870708014](https://github.com/rphllljust/teste/actions/runs/48870708014) SUCCESS. SSO universal e todas as integrações fora dos casos seguem PARTIAL. |
| MinIO / vínculo OS / revogação | PASS para cenário autenticado | Job `150286288802` documental 1/1 PASS, artefato `16566929307`: upload de PDF sintético, SHA-256, consulta, download, repetição, revogação, negativas de proprietário e ticket assinado. [Reexecução independente 48870708061](https://github.com/rphllljust/teste/actions/runs/48870708061), attempt 2, job `150291638292`: **1/1 PASS em 4,9 min**, artefato `16566994990`, SHA de runtime `a90551bb` confirmado igual à árvore empresarial aprovada. |
| Dois owners e ACL | PASS no conjunto testado | Job core `150286288847` e dual-owner `150286288899` SUCCESS; artefatos `16567604501`, `16567034333`. Não inferir cobertura de todos os endpoints do ERP. |
| Comercial → OS → medição → fatura → AR → baixa | PASS para jornada dirigida | `test/superlote30-hml-operation-to-cash.spec.mjs` 1/1 PASS no core. NÃO contém atestação integral GL, conciliação, emissão fiscal externa ou fechamento. |
| Suprimentos → PO → recebimento → estoque | PASS para jornada dirigida | `test/superlote30-hml-procurement-supply.spec.mjs` 1/1 PASS; ACL estrangeira e idempotência incluídas. NÃO cobre ainda obrigação AP, execução de lote financeiro e GL correspondente. |
| Patrimônio e fiscal manual | PASS para casos dirigidos | `test/superlote30-hml-assets-fiscal.spec.mjs` 2/2 PASS. Não equivale à autorização/transmissão de documento fiscal eletrônico externo. |
| Integridade visual e fontes externas | PASS para cenários publicados | Jobs visual e egress na matriz HML SUCCESS; CSS idêntico em `40df1ee6` e `a90551bb` (GitHub compare: zero stylesheets alteradas). A PR #603 reancorou o congelamento no último release HML aprovado, sem mudar CSS. Auditoria runtime DOC-01 completa continua distinta de scanner estático. |
| Fila ERP→NextCRM | PASS na amostra registrada | Worker `a90551bb`, 20:50:13 UTC: `pending=0`, `processing=0`, `blocked=0`, `dead=0`, `oldestPendingSeconds=0`, owners=2, eventos `client.changed/account.approved` concluídos. Não demonstra latência máxima universal sob carga. Issue #598 mantém rastreio e evidências. |
| Contas a pagar, lotes, GL, fechamento e conciliação | PARTIAL / sem aceite integral HML | Testes PostgreSQL isolados de lançamentos não substituem validação publicada. PR #605 prepara teste real de pagamento em lotes, replay, isolamento A/B e consulta ao GL sem alterar regras de contabilização. Issue #598 foi inicialmente encerrada após dois PASS, mas reaberta em 11/12 após regressão ASYNC-09 adicional no SHA publicado; ver atualização superior. Só alterar este status após job HML concluído e evidência. |
| Playwright funcional publicado | PASS no escopo do job | [Run 48870708258](https://github.com/rphllljust/teste/actions/runs/48870708258): job `150286093823` SUCCESS. Não representa cobertura dos 20 domínios. |
| Pré-condição de fechamento deste release | NO-GO para aceitação integral | 9 serviços online não provam todas as jornadas; concluir S30 remaining após PR #603, MinIO independente, testagem AP/GL (PR #605), documentos financeiros/fiscal, e atualizar matriz com os IDs finais. |

### Matriz dos oito percursos obrigatórios — corte publicado

| Percurso | Estado rigoroso no SHA a90551bb | Evidência / lacuna |
|---|---|---|
| A — comercial até liquidação e GL | PARTIAL | Cliente→proposta→contrato→OS→medição→fatura→AR→baixa PASS; não houve checagem publicada ponta a ponta de diário/razão e reconciliação. |
| B — compras até GL | PARTIAL | Requisição→pedido→recebimento→estoque PASS; AP, lotes e GL ainda pendentes de prova HML. |
| C — locação e faturamento | NOT TESTED | Sem artefato HML autenticado específico desta rodada. |
| D — transporte e faturamento | NOT TESTED | Sem artefato HML autenticado específico desta rodada. |
| E — NextCRM integrado | PARTIAL | Dupla aprovação e documento MinIO PASS; SSO universal e falhas de rede não completamente homologados. |
| F — financeiro, bancos e escrituração | PARTIAL | AR settlement PASS; AP, lote, banco/GL/fechamento não comprovados integralmente. |
| G — multiempresa com referências coincidentes | PARTIAL | Testes assinados A/B e negativas 404 PASS no alcance especificado; faltam todos os domínios. |
| H — interrupções e recuperação | PARTIAL | Idempotência, revogação e expiração de ticket PASS; recuperação de todas as filas e injeção de falhas não homologadas. |

**Regras de promoção:** este quadro registra resultados observados e não atribui certificado Tier 1 global. CI verde, deployment SUCCESS, teste com banco descartável e saúde de serviços são dimensões separadas; nenhum PASS legado deve ser reaproveitado fora do SHA e caso documentados. Não relaxar limites de polling, autenticação, egress ou regressão visual.

---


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
