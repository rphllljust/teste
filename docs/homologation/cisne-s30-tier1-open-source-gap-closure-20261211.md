# CISNE ERP + NextCRM — comparação com ERPs abertos e fechamento de lacunas (11/12/2026)

**Ambiente autorizado:** Railway `cisne-superlote28-hml / homologation`; **PR:** #571, branch `feat/cisne-superlote28-outbox-hml-20261206`. Produção, schema e dados reais fora do escopo desta campanha. Nenhuma cópia de código proprietário ou migração de framework.

## Referências e correspondência de controles

- **ERPNext/Frappe (GPL / plataforma distinta)** — permissões por papel, por registro/documento e restrições por campo Company. Ref.: https://docs.frappe.io/erpnext/user-permissions e https://docs.frappe.io/erpnext/permissions .
- **Apache OFBiz (Apache-2.0 / Java)** — isolamento por tenant/banco e mecanismos de identidade/entidade; referência conceitual, não compatível para portar Java/Gradle ao CISNE Next.js/PostgreSQL/MinIO/Inngest. Refs.: https://github.com/apache/ofbiz-framework e https://cwiki.apache.org/confluence/spaces/OFBIZ/pages/14814279/Multitenancy+support .
- **CISNE** — a fronteira de autorização permanece na API e no PostgreSQL ERP; NextCRM atua com principals técnicos distintos assinados por HMAC; fluxo documental MinIO e Inngest permanecem separados. Não substituir a arquitetura produtiva por um clone de ERP.

## Melhorias implementadas nesta campanha (candidatas sob CI)

1. `lib/integrations/nextcrm/hml-tenant-identity-provision.ts`: após a prova de dois principals distintos, consultar **todos** os vínculos históricos do mesmo subject em transação. Rejeitar um subject já atribuído a outro proprietário, mesmo que o vínculo anterior tenha sido revogado. Falhar antes de criar novos mapeamentos ERP. Testes negativos ativos e revogados em `test/superlote30-hml-isolated-tenants.test.mjs`.
2. `integrations/nextcrm-bridge-overlay/app/api/internal/erp-account-create/route.ts`: serialização PostgreSQL por cliente ERP dentro da instância NextCRM (em vez de owner + cliente); busca sem filtro do usuário **somente para detectar reivindicação conflitante** da mesma referência. Caso a referência já exista fora da ACL atual, retornar 404 assinado sem revelar ID estrangeiro, sem duplicar conta e sem emitir evento Inngest. Teste de corrida entre dois principals em PostgreSQL descartável em `erp-account-lookup/__tests__/route.integration.test.ts`.

Ambos seguem o princípio do ERPNext: **não é suficiente filtrar a lista exibida; a transação deve negar leitura e gravação cruzadas**. O processo usa o isolamento existente, sem reutilizar contas de terceiros e sem inventar novo modo de SSO.

## Matriz de lacunas vinculantes (sem aprovação implícita)

| Critério | Implementação/prova ainda exigida para PASS |
|---|---|
| DOC-01 | deny-by-default de destino efetivo em todos os serviços e processos HML, inventário completo e rastros de saída com correlação de workload; scanner estático sozinho não aprova. |
| DOC-08 | dois tenants e principals nativos NextCRM, acesso positivo próprio + negativa de todas as rotas/arquivos entre empresas, 100% comprovado na HML. |
| SYNC-08 | matriz completa de operações proibidas após revogação, inclusive concorrência e ausência de escritas tardias. |
| SYNC-11 | falha transitória controlada do transporte na HML, retry observável e conclusão correlacionada sem duplicação. |
| UI-15 | baseline pixel a pixel de todas as telas e viewports críticas, diffs examinados e aceitação formal assinada. |
| ASYNC-08 | recuperação da função Inngest na engine HML após fault injection transitória. |
| ASYNC-09 | reenvio idêntico para a engine HML: uma execução/efeito lógico, sem duplicidade de conta ou documento. |
| ASYNC-10 | evento inválido permanente resultando em estado terminal FAILED da engine HML, sem efeito colateral nem SUCCESS falso. |
| REL-06 | E2E de todas as jornadas empresariais críticas na versão efetivamente publicada, sem skip, incluindo medição, faturamento e liquidação. |
| REL-10 | prova exaustiva de ausência de fuga entre duas empresas em ERP, NextCRM, MinIO, navegação, auditoria e transações; complementa DOC-08. |
| REL-11 | registro verificado dos defeitos críticos do escopo global, todos encerrados ou decisão formal explícita; status verde dos containers não é suficiente. |
| REL-12 | 60/60 critérios originais com evidência rastreável, SHA, ambiente e decisão independente; depende de todos os anteriores. |

**Status vinculante de partida:** 48 PASS / 0 FAIL / 3 BLOCKED / 9 NOT TESTED = 80%. Os patches acima reduzem risco e ampliam as provas; **não autorizam elevar o percentual** sem as evidências originais, nem mover o PR de draft para merge. Gates de GitHub e Railway devem permanecer fail-closed. Dados sintéticos previamente limpos não devem ser recriados somente para fabricar aprovação.

## Evidências requeridas antes de promoção

Registrar links de execuções GitHub Actions, testes PostgreSQL efêmeros e Playwright HML, hashes de build/deploy do ERP e NextCRM, hashes de PDFs/tickets, IDs correlacionados de execução Inngest, resultados negativos e relatórios de auditoria com zero skips. Para uma falha, anexar log sanitizado e manter NO_GO. Não expor senhas, HMAC, tokens, CPF/CNPJ ou dados empresariais em logs/artefatos.
