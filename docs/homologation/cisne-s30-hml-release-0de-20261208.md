# CISNE ERP S30 — release de homologação 0de967c2 — 8 de dezembro de 2026

## Imutabilidade e infraestrutura

- **SHA aplicativo efetivamente publicado nos SEIS serviços:** `0de967c2c3e86305675245ef4df991aedcd1bff7`.
- **GitHub revisão pré-publicação:** 10/10 gates do [commit](https://github.com/rphllljust/teste/commit/0de967c2c3e86305675245ef4df991aedcd1bff7) `completed/success`, incluindo banco PostgreSQL 16/18, Prisma NextCRM real, Docker/pinned upstream e smoke de MinIO.
- **Railway HML:** `cisne-superlote28-hml / homologation`: **6/6 aplicações SUCCESS + 3/3 bancos PostgreSQL SUCCESS**. Nenhuma alteração de migrations/schema ou de bancos foi publicada nesta mudança; o NextCRM detectou **58 migrations já existentes e nenhuma pendente**.
- **Ativação protegida:** os nomes de variáveis `CISNE_HML_NEXTCRM_ISOLATED_TENANTS_CONFIRM` e `CISNE_HML_NEXTCRM_ISOLATED_TENANT_IDS` não estavam configurados no worker nem no NextCRM Web; portanto a integração por tenant, embora compilada/publicada, **permanece DESATIVADA**. Vínculos legados preservados.
- **Produção, PR merge e alterações persistentes externas:** não executados.

### Seis deployments de aplicação observados SUCCESS

| Serviço | Deployment Railway | SHA publicado |
|---|---|---|
| ERP | `0ce46340-c618-4474-a824-3f56b54305c6` | `0de967c2` |
| NextCRM Web | `0efd0905-a503-4a5b-a37d-088e34d1cbcf` | `0de967c2` |
| Worker automático | `e8de281f-8ef3-4d0a-9557-fd5174bbff35` | `0de967c2` |
| Gateway HMAC | `be358889-64da-4eb0-95ec-e1b18f893e91` | `0de967c2` |
| MinIO | `099b20ea-f653-47a9-9a52-f295236ecf72` | `0de967c2` |
| Inngest | `ce15e10f-3448-493e-b249-3d7289550670` | `0de967c2` |

## Campanha unificada de aceitação real HML

[Workflow 48168944130 — seis jobs, seis SUCCESS](https://github.com/rphllljust/teste/actions/runs/48168944130), todos sobre o deployment HML aprovado, com correspondência fail-closed da árvore de código, 0 retries e 0 skips em Playwright. **9 casos Playwright aprovados**, além da auditoria de código.

| Job | Resultado | Artefato GitHub | Prova limitada |
|---|---|---|---|
| Core (quatro suítes, cinco casos) | SUCCESS, 5/5 | [16220119955](https://github.com/rphllljust/teste/actions/runs/48168944130/artifacts/16220119955) | Compras/estoque; contrato→OS→medição→financeiro; manutenção/frota; fiscal **manual** (sem SEFAZ); dois tenants ERP com negativas |
| Documentary | SUCCESS, 1/1 | [16220992457](https://github.com/rphllljust/teste/actions/runs/48168944130/artifacts/16220992457) | PDF ERP/NextCRM/MinIO, SHA256, ticket SigV4, expiração real, revogação/documentos |
| Dual-owner | SUCCESS, 1/1 | [16222255968](https://github.com/rphllljust/teste/actions/runs/48168944130/artifacts/16222255968) | Revogar→rejeitar quatro mutações (incl. três paralelas)→recusar autoaprovação→segundo aprovador→outbox `completed`→retomar |
| Inngest terminal | SUCCESS, 1/1 | [16220836965](https://github.com/rphllljust/teste/actions/runs/48168944130/artifacts/16220836965) | Execução real de função persistida `COMPLETED`, propriedade e evento atestados; negação de proprietário alheio |
| Visual | SUCCESS, 1/1 | [16222170832](https://github.com/rphllljust/teste/actions/runs/48168944130/artifacts/16222170832) | 9 screenshots com carregamento finalizado; **baseline ainda NÃO aprovada pelo responsável visual** |
| Egress source | SUCCESS, 11/11 | [16218949940](https://github.com/rphllljust/teste/actions/runs/48168944130/artifacts/16218949940) | 271 arquivos, 167 expressões candidatas, 23 fetch e 5 send; origem fixa e no-redirect — **não é inventário completo de firewall** |

## Evidência adicional de operação

- Execuções manuais do cron de sincronização, após novas solicitações de teste, concluíram com `succeeded`. Logs `CISNE_SYNC_OUTBOX_COMPLETED` confirmaram eventos `client.changed` e `account.approved` com correlação a contas CRM e eventos Inngest. A rotina permanece com agendamento `*/5 * * * *` e salvaguarda `FOR UPDATE SKIP LOCKED`.
- Na janela examinada de HTTP/ERP, 363 requisições foram observadas, com **zero respostas 5xx**; status 404/409 foram usados também para negativas esperadas. Não inferir que toda operação/módulo está sem bugs.
- Uma tentativa inicial de registro Inngest feita pelo NextCRM durante reinício teve `ConnectTimeoutError`, mas o serviço voltou e a suíte terminal posterior foi PASS. Registros históricos de falha não foram apagados e ainda exigem análise em REL-11.
- [Diagnóstico visual por pixels](./cisne-s30-ui15-visual-diff-0de-20261208.md): shell essencial preservado, diferenças de dados e alteração de altura em uma captura; UI-15 **não recebe PASS sem baseline aprovada**.

## Decisão de governança vinculante

A matriz empresarial **original** ainda está em **48/60 PASS, 0 FAIL, 3 BLOCKED, 9 NOT TESTED** (80%). Não extrapolar 6/6 jobs PASS para 60/60 de requisitos. Os 12 IDs que permanecem sem aceite completo são: **DOC-01, DOC-08, SYNC-08, SYNC-11, UI-15, ASYNC-08, ASYNC-09, ASYNC-10, REL-06, REL-10, REL-11 e REL-12**.

**GO: HML funcional para testes e demonstração empresarial controlada. NO-GO: produção/aceite empresarial integral/merge.** O código S30 por tenant exige ativação explícita, dois proprietários NextCRM independentes e migração governada sem sobrescrever revogações; logo não declarar DOC-08/REL-10 satisfeitos.

O relatório executável `test/cisne-s30-release-readiness.mjs` preserva os 60 IDs e gera artefato com GO/NO-GO sem maquiar testes nem alterar a matriz. Só se aceita liberação global com evidências reais dos 12 restantes.
