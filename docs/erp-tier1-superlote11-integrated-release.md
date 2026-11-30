# CISNE ERP — SUPERLOTE 11 integrado (11A + 11B), HML técnico, sem GO produção

## Base e rastreabilidade
- Ambiente alvo **exclusivo**: `genuine-renewal/staging/cisne-web-staging` (Railway). Último SHA **atualmente em execução** na base antes deste incremento: `b510608cfe8fe2e94f950fb692a13c61e65b7d6d`, deploy `6a9f9f86-2d79-40c6-b08b-fe83794f5575`.
- Código desta branch integra os trabalhos das [PR #466](https://github.com/rphllljust/teste/pull/466) (identidades) e [PR #467](https://github.com/rphllljust/teste/pull/467) (razão contábil big-money). **O código só poderá ser considerado implantado após deployment SUCCESS deste SHA**, cópia/restore e smoke confirmados. Commits ou workflow verdes não equivalem a implantação.
- Não realizar merge em `main` nem deploy em Railway produção. Nenhuma integração fiscal externa: documentos, revisões e auditoria fiscal são MANUAIS; SEFAZ, NFS-e, prefeituras e prestadores externos = OUT_OF_SCOPE.

## Matriz integrada de verificação
| ID | Critério | Evidência mínima | Estado inicial |
| --- | --- | --- | --- |
| 11-A1 | `0057` alarga APENAS colunas do diário contábil em PG18 e PG16 após 0056, com replay e legado preservado | migration ledger, test pg, restore em descartável | NÃO AVALIADO NO SHA FINAL |
| 11-A2 | Duas partidas R$ 100 milhões balanceadas, consulta fiel, idempotência, owner negado, reversão contábil inversa | `test/integration/accounting-journals.test.ts` em PG16 e 18 | NÃO AVALIADO NO SHA FINAL |
| 11-B1 | 3 contas pessoais distintas resultam em 3 provas de ator HMAC diferentes, não apenas cookies diferentes | `test/hml-strict-three-persona-uat.mjs` com credenciais em runner protegido | BLOQUEADO PELA CONFIGURAÇÃO SHARED |
| 11-B2 | Owner e operador não consultam dados de tenant estrangeiro; revogação negada | UAT autenticado, identidade pessoal, tenant real fictício | BLOQUEADO PELA CONFIGURAÇÃO SHARED |
| 11-G1 | TypeScript, ESLint, contratos, build, testes de domínio, PG16/PG18, NextCRM backup/restore e reexecução da migration no mesmo SHA | workflows sem skip em gates obrigatórios | NÃO AVALIADO NO SHA FINAL |
| 11-G2 | Staging usa exatamente mesmo SHA, 1+ réplica, 0 crashed, health `ready:true`, smoke real | Railway deployment ID e logs de saúde | NÃO IMPLANTADO |
| 11-G3 | UAT de compras, medição, faturamento, AP, AR, fiscal manual e 3 identidades humanas + controlador assinados | evidências persistidas e aceites nominativos | NÃO HOMOLOGADO |
| 11-G4 | Valores acima de int32 de ponta a ponta **fatura/AR/AP/banco** e carga p95/p99 e restore RTO/RPO | testes transacionais e SLOs aprovados | FORA DESTA ENTREGA / PENDENTE |

## Protocolo de promoção condicionado
1. Verificar SHA exato da branch integrada e todos os workflows exigidos sem `failure`, `queued`, `skipped` em testes obrigatórios; conferir PostgreSQL 16 e 18 e restore efetivo com ledger 0057. Se falhou, **não implantar**.
2. Provar restauração e snapshot seguro do banco **staging**, sem destruição de dados; migration 0057 deve ser aditiva, idempotente, com pré-checagens do tamanho da tabela e capacidade de rollback operacional.
3. Se houver aceite técnico formal para staging, alterar apenas o serviço de HML apontando SHA testado, monitorar deployment e executar smoke não mutável, negando origem não autenticada. Rollback para `b510608c...` em caso de falha (atentar: rollback de código NÃO desfaz migração; manter código compatível).
4. Mudar `CISNE_STAGING_AUTH_MODE` para `individual` **apenas** após provisionar contas e testar recuperação do login administrativo e segredos CI. A migração de autenticação é ação separada e NÃO é autorizada por esta PR.
5. Obter aprovação assinada do financeiro/operador/owner com dados fictícios e jornadas completas. Até isso, **GO produção = false**.

## Controles de verdade
- **Não declarar Tier 1 integral**: o aumento de `journal_lines` não inclui `invoices`, `measurements`, `receivables`, `payables`, liquidações, extratos, pagamentos ou bancos; limites e cálculos devem evoluir com testes de regressão.
- **Não declarar SoD operacional completo**: staging continua com identidade compartilhada até mudança explícita e testes reais com 3 pessoas, que estão fora do alcance de testes de código anônimos.
- **Não declarar homologação automática**: a PR e o CI provam apenas propriedades cobertas por artefatos. Sem produção, sem transação fiscal externa, sem banco simulado de quitação.
