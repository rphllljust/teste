# CISNE ERP + NextCRM — Homologação S30 (matriz conservadora 60/60)

> Auditoria baseada em evidências reais; os nomes e critérios originais devem ser consultados na [matriz vinculante do PR #571](https://github.com/rphllljust/teste/pull/571#issuecomment-7463623863). Não constitui aprovação de entrega.

- **Commit de aplicação auditado:** `2978b4d90be33ca21b3af9935602697cc10d0f84` (Railway `cisne-superlote28-hml / homologation`).
- **Execução GitHub Actions:** [47720809976](https://github.com/rphllljust/teste/actions/runs/47720809976). Resultado final `CANCELLED` por timeout de job de 24 minutos; **Playwright 10 PASS, 0 FAIL, 0 SKIP** (JUnit no artefato).
- **Evidências:** [16017659119](https://github.com/rphllljust/teste/actions/runs/47720809976/artifacts/16017659119), arquivos `evidence/evidence.json` e `junit.xml`.
- **Matriz anterior:** [S29 19/60](https://github.com/rphllljust/teste/pull/571#issuecomment-7467557327).
- **Diagnóstico do timeout:** teste iniciou 00:12:43 UTC, 10/10 finalizados 00:36:16 UTC; o job foi cancelado imediatamente ao alcançar 24 minutos. Alteração de workflow proposta: 60 minutos, mantendo serialização e `if: always()` na publicação.
- **Classificação conservadora:** **27 PASS (45.00%) · 0 FAIL · 5 BLOCKED · 28 NOT TESTED**. Quatro critérios passaram de NOT TESTED para PASS pelo artefato S30 (UI-07, SYNC-07, SYNC-10 e SYNC-12); outros quatro por logs adicionais Railway HML (ASYNC-02, ASYNC-03, ASYNC-04 e ASYNC-07). A existência de eventos `inngest/function.finished` sem vínculo inequívoco ao ID da função `cisne-account-sync-receipt` não aprova ASYNC-05 nem REL-09.
- **Limite explícito:** REL-10 não passou. `REL-10-TENANTS-SAMPLED` cobre membros/solicitações de serviço, mas **não** clientes, contas CRM ou documentos cross-tenant. `UI-03-SAMPLED` cobre navegação e não a jornada transacional. `UI-13-SAMPLED` não comprova estabilidade integral. Resultados parciais não foram convertidos em PASS.
- **Decisão:** **NO-GO entrega integral / NO-GO produção**. Não houve redesign, alteração cosmética, merge, backup ou snapshot nesta correção.

## Matriz individual

| ID | Requisito original (síntese) | Estado | Observação e limite | Evidência | SHA / Ambiente |
|---|---|---|---|---|---|
| DOC-01 | Compatibilidade HML | **NOT TESTED** | Nenhuma transação documento–OS–MinIO publicada com evidência fim a fim | — | `2978b4d90b` / homologation |
| DOC-02 | Upload autorizado | **NOT TESTED** | Nenhuma transação documento–OS–MinIO publicada com evidência fim a fim | — | `2978b4d90b` / homologation |
| DOC-03 | Persistência | **NOT TESTED** | Nenhuma transação documento–OS–MinIO publicada com evidência fim a fim | — | `2978b4d90b` / homologation |
| DOC-04 | Vínculo com OS | **NOT TESTED** | Nenhuma transação documento–OS–MinIO publicada com evidência fim a fim | — | `2978b4d90b` / homologation |
| DOC-05 | Recuperação | **NOT TESTED** | Nenhuma transação documento–OS–MinIO publicada com evidência fim a fim | — | `2978b4d90b` / homologation |
| DOC-06 | Integridade SHA-256 | **NOT TESTED** | Nenhuma transação documento–OS–MinIO publicada com evidência fim a fim | — | `2978b4d90b` / homologation |
| DOC-07 | Idempotência | **NOT TESTED** | Nenhuma transação documento–OS–MinIO publicada com evidência fim a fim | — | `2978b4d90b` / homologation |
| DOC-08 | Isolamento empresarial | **NOT TESTED** | Nenhuma transação documento–OS–MinIO publicada com evidência fim a fim | — | `2978b4d90b` / homologation |
| DOC-09 | Assinaturas e expiração | **NOT TESTED** | Nenhuma transação documento–OS–MinIO publicada com evidência fim a fim | — | `2978b4d90b` / homologation |
| DOC-10 | Proteção de destino externo | **NOT TESTED** | Nenhuma transação documento–OS–MinIO publicada com evidência fim a fim | — | `2978b4d90b` / homologation |
| SYNC-01 | Cadastro ERP | **PASS** | HTTP real do ERP criou cliente sintético; ID correlacionável no artefato S30 | [S30 E2E](https://github.com/rphllljust/teste/actions/runs/47720809976/artifacts/16017659119) | `2978b4d90b` / homologation |
| SYNC-02 | Outbox transacional | **PASS** | Evento `client.changed` v1 identificado na outbox PostgreSQL da HML | [S30 E2E](https://github.com/rphllljust/teste/actions/runs/47720809976/artifacts/16017659119) | `2978b4d90b` / homologation |
| SYNC-03 | Processamento positivo | **PASS** | Sincronização `completed`, tentativas=1 e mapeamento ativo na HML | [S30 E2E](https://github.com/rphllljust/teste/actions/runs/47720809976/artifacts/16017659119) | `2978b4d90b` / homologation |
| SYNC-04 | Persistência NextCRM | **PASS** | ID de conta CRM comprovado por consulta Prisma/PostgreSQL HMAC assinada | [S30 E2E](https://github.com/rphllljust/teste/actions/runs/47720809976/artifacts/16017659119) | `2978b4d90b` / homologation |
| SYNC-05 | Correspondência ERP–CRM | **NOT TESTED** | Não há execução HML conclusiva para a condição original | — | `2978b4d90b` / homologation |
| SYNC-06 | Atualização da conta remota | **PASS** | Atualização remota de nome comprovada na versão 2 | [S30 E2E](https://github.com/rphllljust/teste/actions/runs/47720809976/artifacts/16017659119) | `2978b4d90b` / homologation |
| SYNC-07 | Idempotência | **PASS** | 10 requisições repetidas; 1 evento v1 confirmado e 1 conta CRM | [S30 E2E](https://github.com/rphllljust/teste/actions/runs/47720809976/artifacts/16017659119) | `2978b4d90b` / homologation |
| SYNC-08 | Revogação | **NOT TESTED** | Não há execução HML conclusiva para a condição original | — | `2978b4d90b` / homologation |
| SYNC-09 | Reaprovação formal | **NOT TESTED** | Não há execução HML conclusiva para a condição original | — | `2978b4d90b` / homologation |
| SYNC-10 | Concorrência | **PASS** | 10 requisições concorrentes; exatamente 1 conta CRM confirmada | [S30 E2E](https://github.com/rphllljust/teste/actions/runs/47720809976/artifacts/16017659119) | `2978b4d90b` / homologation |
| SYNC-11 | Recuperação por retry | **NOT TESTED** | Não há execução HML conclusiva para a condição original | — | `2978b4d90b` / homologation |
| SYNC-12 | Rollback transacional | **PASS** | Conflito HTTP 409; registro revertido ausente (404) e 0 eventos outbox | [S30 E2E](https://github.com/rphllljust/teste/actions/runs/47720809976/artifacts/16017659119) | `2978b4d90b` / homologation |
| UI-01 | Login ERP | **PASS** | Login autenticado ERP com identidade nomeada | [S30 E2E](https://github.com/rphllljust/teste/actions/runs/47720809976/artifacts/16017659119) | `2978b4d90b` / homologation |
| UI-02 | Sessão única ERP–CRM | **PASS** | Sessão ERP sem segundo login CRM | [S30 E2E](https://github.com/rphllljust/teste/actions/runs/47720809976/artifacts/16017659119) | `2978b4d90b` / homologation |
| UI-03 | Navegação crítica | **NOT TESTED** | Não há execução HML conclusiva para a condição original | — | `2978b4d90b` / homologation |
| UI-04 | Clientes | **PASS** | Cadastro 201 e atualização 200 por API ERP real | [S30 E2E](https://github.com/rphllljust/teste/actions/runs/47720809976/artifacts/16017659119) | `2978b4d90b` / homologation |
| UI-05 | Operações CRM | **NOT TESTED** | Não há execução HML conclusiva para a condição original | — | `2978b4d90b` / homologation |
| UI-06 | Proposta–contrato–OS | **NOT TESTED** | Não há execução HML conclusiva para a condição original | — | `2978b4d90b` / homologation |
| UI-07 | Persistência após recarregamento | **PASS** | Formulário React, recarregamento de navegador e persistência observados | [S30 E2E](https://github.com/rphllljust/teste/actions/runs/47720809976/artifacts/16017659119) | `2978b4d90b` / homologation |
| UI-08 | Logout | **PASS** | Logout confirmado no navegador | [S30 E2E](https://github.com/rphllljust/teste/actions/runs/47720809976/artifacts/16017659119) | `2978b4d90b` / homologation |
| UI-09 | Permissões | **PASS** | Identidade anônima e falsificada rejeitadas (403) | [S30 E2E](https://github.com/rphllljust/teste/actions/runs/47720809976/artifacts/16017659119) | `2978b4d90b` / homologation |
| UI-10 | Desktop | **PASS** | Desktop 1440×900 verificado | [S30 E2E](https://github.com/rphllljust/teste/actions/runs/47720809976/artifacts/16017659119) | `2978b4d90b` / homologation |
| UI-11 | Tablet | **PASS** | Tablets 1024×768 e 768×1024 verificados | [S30 E2E](https://github.com/rphllljust/teste/actions/runs/47720809976/artifacts/16017659119) | `2978b4d90b` / homologation |
| UI-12 | Integridade visual | **PASS** | Barra azul preservada; verificação visual sem mudança estética | [S30 E2E](https://github.com/rphllljust/teste/actions/runs/47720809976/artifacts/16017659119) | `2978b4d90b` / homologation |
| UI-13 | Estabilidade JS | **NOT TESTED** | Não há execução HML conclusiva para a condição original | — | `2978b4d90b` / homologation |
| UI-14 | Estados operacionais | **NOT TESTED** | Não há execução HML conclusiva para a condição original | — | `2978b4d90b` / homologation |
| UI-15 | Regressão visual | **NOT TESTED** | Não há execução HML conclusiva para a condição original | — | `2978b4d90b` / homologation |
| ASYNC-01 | Evento legítimo | **NOT TESTED** | Não há execução HML conclusiva para a condição original | — | `2978b4d90b` / homologation |
| ASYNC-02 | Identificação do evento | **PASS** | Inngest reconheceu `event=cisne/account.synchronized` e `event_id=cisne-d6d5a2e78e6276ad61ef624e78d6514989b74933d6891f0781817643cb40e16a` | Railway HML / nextcrm-jobs-hml deploy log 07/12 00:40:57Z | `2978b4d90b` / homologation |
| ASYNC-03 | Recepção Inngest | **PASS** | Inngest registrou `received event` para `cisne/account.synchronized` com ID de evento e internal ID | Railway HML / nextcrm-jobs-hml deploy log 07/12 00:40:57Z | `2978b4d90b` / homologation |
| ASYNC-04 | Execução da função | **PASS** | Log `initializing fn` da função `CISNE Account Synchronization Receipt`, ID `15a9e3d9-9d43-537c-ac2e-e8f73f86c371`, vinculado ao event ID acima | Railway HML / nextcrm-jobs-hml deploy log 07/12 00:40:57Z | `2978b4d90b` / homologation |
| ASYNC-05 | Conclusão da função | **NOT TESTED** | Não há execução HML conclusiva para a condição original | — | `2978b4d90b` / homologation |
| ASYNC-06 | Persistência correlacionada | **NOT TESTED** | Não há execução HML conclusiva para a condição original | — | `2978b4d90b` / homologation |
| ASYNC-07 | Worker automático | **PASS** | Worker cron da Railway registrou `CISNE_SYNC_OUTBOX_COMPLETED` para evento `4a3b4355-1be0-4c8c-ba56-ee028a1b65da`, cliente `69a8567f-14eb-437a-86b4-c227dd6ce9ae`, conta `7d1ace3a-92c9-4588-b352-d6017216623a`, versão 2 | Railway HML / cisne-sync-worker-hml deploy log 07/12 00:26:00Z | `2978b4d90b` / homologation |
| ASYNC-08 | Recuperação por retry | **NOT TESTED** | Não há execução HML conclusiva para a condição original | — | `2978b4d90b` / homologation |
| ASYNC-09 | Deduplicação | **NOT TESTED** | Não há execução HML conclusiva para a condição original | — | `2978b4d90b` / homologation |
| ASYNC-10 | Falha segura | **NOT TESTED** | Não há execução HML conclusiva para a condição original | — | `2978b4d90b` / homologation |
| REL-01 | HEAD correto | **PASS** | HEAD do PR #571 confirmado por API GitHub | PR #571 | `2978b4d90b` / homologation |
| REL-02 | CI do PR | **PASS** | 9 workflows de pull_request SUCCESS no S30; o job Playwright cancelado não foi convertido em SUCCESS | Actions (9 PR / workflow funcional CANCELLED) | `2978b4d90b` / homologation |
| REL-03 | Deploy HML | **PASS** | Serviços Railway HML ativos e aplicações S30 publicadas; sem mudança em produção | Railway HML | `2978b4d90b` / homologation |
| REL-04 | Versão publicada | **PASS** | GET /api/health/ready retornou o SHA S30 esperado | [S30 E2E](https://github.com/rphllljust/teste/actions/runs/47720809976/artifacts/16017659119) | `2978b4d90b` / homologation |
| REL-05 | Sem impacto externo | **PASS** | Sem merge ou mudança produtiva identificada na auditoria S30 | PR #571 | `2978b4d90b` / homologation |
| REL-06 | Playwright HML integral | **BLOCKED** | 10/10 Playwright passaram, mas o JOB foi CANCELLED e os testes não cobrem todas as jornadas críticas | [S30 E2E](https://github.com/rphllljust/teste/actions/runs/47720809976/artifacts/16017659119) e [S29](https://github.com/rphllljust/teste/pull/571#issuecomment-7467557327) | `2978b4d90b` / homologation |
| REL-07 | Integração HML comprovada | **BLOCKED** | Sem auditoria individual transacional de todos os vínculos nos dois PostgreSQL | [S30 E2E](https://github.com/rphllljust/teste/actions/runs/47720809976/artifacts/16017659119) e [S29](https://github.com/rphllljust/teste/pull/571#issuecomment-7467557327) | `2978b4d90b` / homologation |
| REL-08 | Documentos HML | **NOT TESTED** | Não há execução HML conclusiva para a condição original | — | `2978b4d90b` / homologation |
| REL-09 | Inngest HML | **BLOCKED** | Sem ID final de execução bem-sucedida de `cisne-account-sync-receipt` na HML | [S30 E2E](https://github.com/rphllljust/teste/actions/runs/47720809976/artifacts/16017659119) e [S29](https://github.com/rphllljust/teste/pull/571#issuecomment-7467557327) | `2978b4d90b` / homologation |
| REL-10 | Multiempresa integral | **BLOCKED** | Duas empresas sintéticas separadas comprovadas somente para memberships e service needs; faltam ACLs de clientes, contas e documentos | [S30 E2E](https://github.com/rphllljust/teste/actions/runs/47720809976/artifacts/16017659119) e [S29](https://github.com/rphllljust/teste/pull/571#issuecomment-7467557327) | `2978b4d90b` / homologation |
| REL-11 | Ausência de defeitos críticos | **NOT TESTED** | Não há execução HML conclusiva para a condição original | — | `2978b4d90b` / homologation |
| REL-12 | Rastreabilidade 60/60 | **BLOCKED** | 33 critérios ainda sem PASS, incluindo documentação e jornada empresarial integral | [S30 E2E](https://github.com/rphllljust/teste/actions/runs/47720809976/artifacts/16017659119) e [S29](https://github.com/rphllljust/teste/pull/571#issuecomment-7467557327) | `2978b4d90b` / homologation |
| REL-13 | Sem liberação produtiva indevida | **PASS** | PR permanece draft e não foi feito merge/publicação produtiva | PR #571 | `2978b4d90b` / homologation |

## Pendências para GO

1. Executar transação autorizada de documento OS → MinIO → vínculo → download → hash SHA-256, incluindo negativas de autenticação e isolamento entre empresas.
2. Obter execução Inngest `cisne-account-sync-receipt` com ID, conclusão e persistência cruzada verificável, bem como recuperação de falhas e deduplicação.
3. Validar cliente, conta NextCRM e documentos entre dois tenants reais de HML; os dados sintéticos de duas empresas isolados em `service needs` são insuficientes.
4. Testar todas as operações empresariais existentes (solicitação, proposta, contrato, OS, execução, medição, faturamento e financeiro), sem substituir operações por navegação.
5. Validar workflow GitHub Actions após aumento do timeout; teste interno PASS com workflow CANCELLED nunca é aprovação do workflow.

**Evidências de logs consultadas em 07/12/2026 UTC:** eventos `cisne/account.synchronized` aceitos/identificados pela instância Inngest e função `CISNE Account Synchronization Receipt` iniciada no mesmo `event_id`; o worker cron registra outbox `COMPLETED` com evento, cliente, conta e versão. O evento genérico `inngest/function.finished` não foi correlacionado a uma execução terminal bem-sucedida da função empresarial específica. Esses logs não autorizam a aprovação da jornada documental nem da integração integral de todos os módulos.

**Nota de proveniência:** esta matriz registra a versão de aplicação S30 de 2026-12-07 00:12–00:36 UTC. O commit exclusivamente de workflow e documentação que adiciona este relatório não é nova versão funcional homologada; atualização de SHA exige novo confronto de release.
