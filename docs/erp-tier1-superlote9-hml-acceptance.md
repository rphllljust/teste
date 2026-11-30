# CISNE ERP Tier 1 — Superlote 9: Matriz Executável de Integração e Homologação

**Base anterior verificada:** Railway staging SHA `870e1595ba608e8a22523564b7077467131b9812` (Superlote 8); PR de origem [#444](https://github.com/rphllljust/teste/pull/444).  
**PR de integração desta entrega:** [#454](https://github.com/rphllljust/teste/pull/454); reúne 9A–9I ([#446](https://github.com/rphllljust/teste/pull/446), [#447](https://github.com/rphllljust/teste/pull/447), [#448](https://github.com/rphllljust/teste/pull/448), [#449](https://github.com/rphllljust/teste/pull/449), [#450](https://github.com/rphllljust/teste/pull/450), [#451](https://github.com/rphllljust/teste/pull/451), [#452](https://github.com/rphllljust/teste/pull/452), [#453](https://github.com/rphllljust/teste/pull/453)).  
**Destino exclusivo:** Railway projeto genuine-renewal / ambiente staging / serviço cisne-web-staging. **NENHUM merge em main, deploy de produção, baixa bancária ou transmissão fiscal autorizados.**

## 1. Matriz de implementação, evidência e aceite

| Frente | Domínio | Operação real e contrato | Critério de aceite do CI | Limitação explícita |
| --- | --- | --- | --- | --- |
| 9A | P2P/GL/banco | Dossiê não aceita mero link: conta GL postada, titular, valor, partidas, exatamente um vínculo contábil por evento e match bancário ativo não duplicado | `test/integration/procure-to-pay-dossier.test.ts` e PostgreSQL 16/18 | Match interno ≠ confirmação bancária externa |
| 9B | CRM/RBAC/SOD | Atribuição, política, submissão e decisão comercial revalidam revisor pessoal ativo, membro ativo da mesma empresa, delegação ainda válida | `test/enterprise-crm-tier1.contract.test.mjs`; UAT negativo obrigatório | Sem duas contas pessoais reais não homologar segregação |
| 9C | Fiscal / origens | Seis tipos de origem pesquisáveis por tenant, paginação 100 registros e tela com pesquisa + mais resultados | `test/integration/fiscal-documents.test.ts` | Origem interna ≠ autorização da SEFAZ |
| 9D | Financeiro / fechamento | GET de competências valida limite 10/25/50, pagina, conta documentos reais de proprietário, referencia somente seus eventos | `test/integration/ap-close-readiness.test.ts` | A consulta não fecha competência nem assina controlador |
| 9E | Valores empresariais | GET `/api/enterprise/monetary-readiness` faz consulta *read-only* do catálogo e de extremos de nove colunas de propostas, AR, AP, compras e razão | `test/integration/enterprise-monetary-readiness.test.ts`; prova proprietário distinto, `maxObservedScaled` exato | Colunas `integer` continuam bloqueantes; nenhuma migração unsafe |
| 9F | Auditoria transversal | **51 invariantes** (43 anteriores + 8 novas): baixa/estorno de outro ator, divergência de linha ou recebimento de PO, custo de projeto, origem fiscal crossowner | `test/integration/enterprise-transaction-integrity.test.ts`, `erp-tier1-readiness.test.ts`, contratos e PG | Invariantes só-leitura, não corrigem automaticamente dados |
| 9G | O2C | Impossível reduzir AR com baixa de outro ator; GL e banco exigem vínculo único; múltiplos recebíveis de uma invoice viram exceção | `test/integration/erp-o2c-settlement-proof.test.ts` e jornadas PostgreSQL | Liquidação **interna** não certifica banco |
| 9H | Compras | Valida SKU real do recebimento por linha de PO; GET nota de fornecedor diferencia diário presente de diário postado, balanceado e não estornado | `test/integration/procurement-three-way-match.test.ts` em PG | Política atual: 1 nota/PO, recebimento integral; múltiplas notas ainda pendentes |
| 9I | Performance/PostgreSQL | Migration aditiva `0054_erp_wave9_operational_indexes`: 12 índices de consultas owner-scoped em CRM, fiscal, fechamento, P2P, contabilidade e auditoria | `test/integration/enterprise-wave9-indexes.test.ts` exige catálogo real e migration ledger | Índice melhora plano de execução mas não comprova p95/p99 sob carga; não adiciona `UNIQUE` nem migra dados |

## 2. Critérios de auditoria por transação

**Jornada Comercial → OS → Medição → Financeiro:** criar dois atores com empresas isoladas, lead e oportunidade, proposta, aprovação (autor distinto do revisor), contrato, OS, execução, medição, invoice, título, baixa, extrato, diário e fechamento. Negativos obrigatórios: revogar revisor entre submissão/decisão, baixar AR de outra empresa, forjar invoice sem medição, duplicar vínculo contábil, estornar após quitação. Verificar resposta 403/409 e ausência de mutações parciais.

**Jornada Procure → Receive → Match → Pay:** PO aprovado, aceite de estoque validado por SKU e linha, documento fornecedor, AP, diário, pagamento, reversão, banco, atribuição de custo/OS. Negativos: trocas de `item_id`, outro proprietário, débito bancário com sinal divergente, pagamento reverso, diário com duas partidas não equilibradas. A coluna `order_id UNIQUE` para documentos de fornecedor **não permite afirmar faturamento parcial empresarial**.

**Fiscal e contábil:** percorrer busca/paginação de origens quando existem mais de 100 registros; garantir que UUID copiado de outra empresa não é registrável; fechamento por controlador com status e trilha; sem comprovar SEFAZ/NFS-e real, status fiscal permanece manual.

**Capacidade monetária:** o novo endpoint verifica tipos reais de coluna e máximos precisos por empresa, sem converter números via float JS ou alterar origem. Um `dataType='integer'` em colunas de valor representa **MIGRATION_REQUIRED**, mesmo que o valor atual esteja abaixo de R$214.748,36 em escala de quatro decimais. Aprovação Tier 1 exige plano de conversão de ponta a ponta, compatibilidade de JSON, fixtures grandes, backup/restauração e simulação no mesmo SHA.

## 3. Gates de CI e implantação

Exigir migration 0054 aplicada uma única vez, seus 12 índices reais no catálogo e compatibilidade de replay/restore com PG 16/18.

Exigir em **exatamente um HEAD consolidado**: TypeScript, ESLint, build, domain invariants, testes de qualidade estática, PostgreSQL 16 + 18, história de migrações, restauração sintética, testes de handlers reais, isolamento e `PostgreSQL-only gate`. Não aceitar check `queued/in_progress/failure` como verde. Se um teste reprovar, corrigir no PR original e propagar à integração, gerando um **novo HEAD** e repetindo checks nele.

Após dois workflows obrigatórios `SUCCESS`, conectar serviço existente à branch exata (staged) e aceitar patch **somente no ambiente staging**. Verificar deployment `SUCCESS`, service `online`, `replicas.running>=1`, zero mudanças pendentes, logs runtime, acesso público somente com autorização. Registrar SHA, URL e ID no Space.

## 4. Estado de segurança e certificação

**Automação não equivale a homologação operacional.** A API protegida e o CI em identidade sintética não demonstram segregação de duas contas reais, autorização externa, escrituração assinada, conciliação oficial, custo/lucro completo, p95/p99 sob carga nem RTO/RPO. Evidência de recuperação com base CI não é restauração produtiva. Governança de mudanças exige aprovação independente antes de main/produção.

**Bloqueadores estruturais não resolvidos por esta leva:** limites monetários `int32` de partes do core; múltiplas notas por PO ou faturamento parcial; NextCRM bidirecional real com conflitos/retries; banco/SEFAZ externos; OFBiz quando necessário; prova de aprovação com usuários individuais; monitoramento de carga e recuperação cronometrada. **GO produção = NÃO; aceite funcional integral = NOT_VERIFIED.**
