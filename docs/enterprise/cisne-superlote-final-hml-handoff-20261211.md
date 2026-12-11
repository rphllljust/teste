# CISNE ERP Tier 1 — Superlote Final: registro de execução e critérios de entrega

**Corte:** 11/12/2026, Railway `cisne-superlote28-hml / homologation`. Documento incremental: complementa, sem substituir, `cisne-erp-live-acceptance-matrix-20261211.md` e a matriz original de 60 critérios. **Não é aceite funcional nem autorização de Production.**

## Identidade da entrega

- Repositório: `rphllljust/teste`.
- PR-mãe: [#571](https://github.com/rphllljust/teste/pull/571), aberta/draft; branch `feat/cisne-superlote28-outbox-hml-20261206`, corte `f339bed9ff9b743f77696c860008c9f3f8d6f249`.
- Runtime mais recente verificado na Railway: ERP deployment `08f2b4e6-3a3e-4ee5-95a0-dbc39c24324a`, `SUCCESS`, commit `f339bed9ff9b743f77696c860008c9f3f8d6f249`; worker `427615ce-a074-4aa9-b545-5d318e416f27`, `SUCCESS`, commit `824c8101c8f6eb0c21151990dff9faee33aef60f`. **O merge da correção fiscal `560d290af58235967722df87eca8198258a2bb1c` ainda NÃO foi comprovado como runtime ativo.**
- Saúde na verificação do corte: nove serviços HML com runtime saudável/cron executado; ERP com três deployments históricos `FAILED` na janela de consulta. Nenhuma mudança realizada na Railway por esta campanha neste corte.
- [Aceite HML 48886162013](https://github.com/rphllljust/teste/actions/runs/48886162013): cinco jobs `SUCCESS`, job `egress` `FAILURE` por divergência do inventário estático `275 !== 274`. [PR #621](https://github.com/rphllljust/teste/pull/621) foi integrada depois para corrigir a baseline por revisão de diff; não presumir resultado até reexecutar o aceite da árvore final.
- Os três deploys recentes do ERP recusados na Railway tiveram gates explícitos: `NO_GO:S28_RELEASE_CI_NOT_APPROVED_NextCRM_custom_bridge_end_to_end_image_smoke__ephemeral_` (1186eaac), `NO_GO:S28_RELEASE_RUNTIME_TREE_CHANGED` (85fe12a4) e `NO_GO:RELEASE_GITHUB_UNAVAILABLE` (6eae0b15). O retry proposto na PR #625 trata somente a última classe transitória.

## Frentes de código abertas pela campanha

| Frente | PR | Commit do código/teste | Prova pendente |
|---|---|---|---|
| Fiscal — integridade da cadeia cliente/contrato/fatura/recebível, sem emissão externa | [#622](https://github.com/rphllljust/teste/pull/622) | `24fae8f7afd6f1eeeaefce5cf17d1ca70dab0ac2` | **CI quality/full-stack/PG PASS; MERGED `560d290a`; falta deploy/aceite HML no SHA** |
| Financeiro — limites de paginação e filtros indevidos do histórico de fechamentos | [#623](https://github.com/rphllljust/teste/pull/623) | `663d70365dfbb1bc0a7ab1263a9d8c1605de940e` | CI exata, PostgreSQL real em CI, regressão HML no SHA publicado |
| Release / resiliência — retry limitado de GitHub 429/5xx sem relaxar SHA nem CI | [#625](https://github.com/rphllljust/teste/pull/625) | `dd840dc3347ea75bf5c219bcbe7973d53c5ef504` | quality, full-stack e teste do gate fail-closed |

**Atualização da campanha:** PR #622 **MERGED na branch HML** em `560d290af58235967722df87eca8198258a2bb1c` após quality, full-stack e PostgreSQL-only SUCCESS no HEAD exato. #623 e #625 seguem DRAFT; #624 é documentação em DRAFT. #623 obteve full-stack e PostgreSQL-only SUCCESS, mas quality ainda pendente na última consulta. O merge não comprova publicação em Railway ou aceite E2E. Merges e deployments adicionais permanecem condicionados a revisão e gates; contratos de código não substituem persistência e negativos entre empresas.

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
