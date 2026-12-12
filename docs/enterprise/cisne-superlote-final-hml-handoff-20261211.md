# CISNE ERP Tier 1 — Superlote Final: registro de execução e critérios de entrega

**Corte:** 11/12/2026, Railway `cisne-superlote28-hml / homologation`. Documento incremental: complementa, sem substituir, `cisne-erp-live-acceptance-matrix-20261211.md` e a matriz original de 60 critérios. **Não é aceite funcional nem autorização de Production.**

## Identidade da entrega

- Repositório: `rphllljust/teste`.
- PR-mãe: [#571](https://github.com/rphllljust/teste/pull/571), aberta/draft; branch `feat/cisne-superlote28-outbox-hml-20261206`, corte `f339bed9ff9b743f77696c860008c9f3f8d6f249`.
- Runtime HML **comprovado no corte atualizado**: ERP deployment `229ed3f7-2eff-424f-a96a-e3b3f97fb9b4`, `SUCCESS`, commit `560d290af58235967722df87eca8198258a2bb1c`, e worker `427615ce-a074-4aa9-b545-5d318e416f27`, `SUCCESS`, commit `824c8101c8f6eb0c21151990dff9faee33aef60f`. O commit ERP `560d290a` obteve **6/6 SUCCESS** em [HML acceptance 48898912071, attempt 2](https://github.com/rphllljust/teste/actions/runs/48898912071), com reexecução apenas de cinco jobs antes reprovados por descompasso de SHA. **O HEAD consolidado após #623 e #625 ainda exige CI e novo aceite no SHA publicado.**
- Saúde na verificação atualizada: nove serviços HML operacionais. O ERP teve três deployments históricos `FAILED` por gates de liberação; houve deploy HML específico (ERP `229ed3f7`) para ajustar SHA, sem alterar Production. Não houve escrita manual em PostgreSQL.
- Aceite histórico [48886162013](https://github.com/rphllljust/teste/actions/runs/48886162013): egress falhou em baseline antiga; [PR #621](https://github.com/rphllljust/teste/pull/621) corrigiu baseline mediante revisão. No commit `560d290a`, [run 48898912071](https://github.com/rphllljust/teste/actions/runs/48898912071) terminou **6/6 SUCCESS** com egress, documental, core, visual, Inngest e dual-owner. O aceite não vale automaticamente para commits posteriores.
- Os três deploys recentes do ERP recusados na Railway tiveram gates explícitos: `NO_GO:S28_RELEASE_CI_NOT_APPROVED_NextCRM_custom_bridge_end_to_end_image_smoke__ephemeral_` (1186eaac), `NO_GO:S28_RELEASE_RUNTIME_TREE_CHANGED` (85fe12a4) e `NO_GO:RELEASE_GITHUB_UNAVAILABLE` (6eae0b15). O retry implementado e integrado pela PR #625 trata somente a última classe transitória; não altera a regra fail-closed.

## Frentes de código abertas pela campanha

| Frente | PR | Commit do código/teste | Prova pendente |
|---|---|---|---|
| Fiscal — integridade da cadeia cliente/contrato/fatura/recebível, sem emissão externa | [#622](https://github.com/rphllljust/teste/pull/622) | `24fae8f7afd6f1eeeaefce5cf17d1ca70dab0ac2` | **MERGED e publicado `560d290a`; HML S30 6/6 PASS para este SHA** |
| Financeiro — limites de paginação e filtros indevidos do histórico de fechamentos | [#623](https://github.com/rphllljust/teste/pull/623) | `663d70365dfbb1bc0a7ab1263a9d8c1605de940e` | **PR MERGED `2f1220a`; quality, full-stack e PG PASS; aguardando aceite conjunto HML** |
| Release / resiliência — retry limitado de GitHub 429/5xx sem relaxar SHA nem CI | [#625](https://github.com/rphllljust/teste/pull/625) | `dd840dc3347ea75bf5c219bcbe7973d53c5ef504` | **PR MERGED `eab40f7`; quality, full-stack e PG PASS; aguardando aceite conjunto HML** |

**Atualização de integração:** PR #622 **MERGED** em `560d290af58235967722df87eca8198258a2bb1c`, publicada em Railway HML e atestada com 6/6 suites S30 no SHA. PR #623 **MERGED** em `2f1220a313db9e1fc425742b07d885d5b5ed1ec9` após quality, full-stack e PostgreSQL-only SUCCESS do HEAD próprio. PR #625 **MERGED** em `eab40f7558b954438215796e78f779f528fcb9f3` com os três workflows SUCCESS do HEAD próprio. #624 é documentação pendente de merge. **Importante:** os gates verdes de PR não autorizam considerar `eab40f7` publicado e homologado; gates combinados da branch e testes assinados HML precisam de nova evidência. Nenhuma mudança em Production foi solicitada.

## Restrições e riscos pendentes

1. A matriz original estava em **48 PASS / 0 FAIL / 3 BLOCKED / 9 NOT TESTED**, ou 80% dos **critérios**, não da cobertura integral do ERP. Permanecem sem aceite global `DOC-01`, `DOC-08`, `SYNC-08`, `SYNC-11`, `UI-15`, `ASYNC-08`, `ASYNC-09`, `ASYNC-10`, `REL-06`, `REL-10`, `REL-11` e `REL-12`. Evidências recentes positivas não promovem estados sem confrontar o requisito original e SHA.
2. **Fechamento contábil histórico:** `invoicesWithoutVerifiedPosting`, `unpostedCashEvents`, `unpostedPayables` e `unpostedPayablePayments` foram identificados no pré-fechamento de ambos proprietários. O fechamento em competência *sintética isolada* foi aprovado, mas competências históricas continuam sem atestação. Não gerar diários retroativos fictícios ou reduzir o gate.
3. **Fiscal externo:** o módulo registra documentos fiscais *manuais* e declara explicitamente que não transmite à SEFAZ ou prefeitura. NF-e/NFS-e/CT-e/MDF-e dependem da definição do escopo tributário real, prestador/autoridade, credenciais e testes oficiais. Nenhuma autorização fiscal pode ser simulada.
4. **Banco externo:** lotes e conciliações internas não equivalem a transferência bancária, retorno homologado de banco nem saldos online.
5. **Segurança/SSO e integração:** resultados por amostra A/B e MinIO não equivalem a ACL exaustiva de todos os módulos, dois principals nativos NextCRM, nem fault-injection/replay da engine Inngest em HML.
6. **Visual e usuário:** capturas de três viewports não são baseline assinada de todas as telas. Exigir revisão de responsividade, acessibilidade, jornadas e UAT funcional de responsáveis.
7. **Deploy:** não promover SHA diferente daquele testado. Os serviços estão saudáveis, mas o histórico inclui falhas de deployment. Falhas transitórias de CI e de infraestrutura precisam ser distinguidas de falhas funcionais.

## Sequência obrigatória de promoção

1. Concluir quality, full-stack, PostgreSQL-only e bridge NextCRM (quando afetado) no commit exato de cada mudança; investigar qualquer falha, cancelamento ou skip. Uma verificação pendente não é `PASS`.
2. Revisar diffs, testes e efeitos multiempresa; integrar somente PRs aprovadas à **branch HML**, com reexecução dos gates obrigatórios na árvore consolidada.
3. Com CI aprovada e preflight transacional adequado, implantar exclusivamente `cisne-erp-hml` e, **se houver alteração de worker**, `cisne-sync-worker-hml`, apontando ao mesmo SHA candidato. Não reiniciar ou mudar Production.
4. Confirmar SHA exato via `/api/health/ready`, estado Railway e gates de deploy; executar `cisne-s30-hml-release-acceptance` sem skips (core, documentary, dual-owner, Inngest, visual, egress), além de cenários fiscais/financeiros novos, e anexar artefatos imutáveis.
5. Realizar reconciliação de cada um dos 60 critérios, prova de integração fiscal/bancária efetivamente contratada, UAT com responsáveis e decisão formal. Só declarar `GO` com **60/60 PASS**, nenhum incidente crítico não tratado e ressalvas de escopo explicitadas.

**Decisão do corte: NO-GO para entrega global Tier 1 / Production.** Correções já propostas não autorizam promoção automática. Dados empresariais, migrations e Production não foram alterados por este relatório. Não executar snapshots/backups na HML em desrespeito à decisão do responsável; isso não elimina o risco operacional.
