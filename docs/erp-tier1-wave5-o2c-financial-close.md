# CISNE ERP — Superlote 5: prova transacional venda-caixa e fechamento financeiro
Referência de implantação: branch \`feat/erp-tier1-superlote5-finance-operations-20261129\` sobre o Superlote 4. Política de **não GO** até haver evidências adicionais.

## Mudanças canônicas desta leva

**1. Validação contábil e bancária antes de fechar período.** \`lib/application/finance-bank-close-proof.ts\` valida recebimentos e pagamentos ainda ativos na competência, vínculo entre extrato/linha e baixa canônica, mesma titularidade, valor e sinal, desconsideração de conciliações desfeitas e fatos estornados. \`assertPeriodReadyToClose\` passa a recusar fechamento com \`FINANCE_BANK_RECONCILIATION_REQUIRED\` ou \`FINANCE_BANK_INTEGRITY\`. **Uma correspondência em extrato importado internamente não comprova transferência bancária externa nem SEFAZ**.

**2. Pré-fechamento detalhado.** \`GET /api/finance/periods/preflight\` mostra, em paralelo às verificações de faturas/diários/AP, os controles \`unmatchedReceipts\`, \`unmatchedPayments\`, \`invalidActiveBankMatches\` e os valores escalados em 1/10.000. \`canClose\` permanece informativo e não gera lançamento. No fechamento real, a validação é repetida dentro da mesma transação sob lock de competência.

**3. Worklist de faturamento/recebimento por OS.** \`GET /api/enterprise/order-to-cash\`: fonte PostgreSQL com \`REPEATABLE READ READ ONLY\`, escopo do proprietário autenticado, paginação no servidor, filtros por estado e exceção. A projeção distingue medição rascunho/aprovada, fatura, título, saldo, recebimento, conciliação interna, diário de fatura e diário de baixa. Possíveis estados: operação, aguardando faturamento, cobrança, exceção financeira e liquidada internamente. **Não calcula recebimento a partir de uma fatura nem marca GL pelo texto de origem.**

**4. Fluxo de suprimentos à tesouraria.** A interface reutiliza a carteira canônica \`/api/enterprise/procure-to-pay/portfolio\` com filtros, recebimento físico, saldo AP, vínculo GL e pendência de conciliação; não duplica tabelas nem cria pedidos sintéticos.

**5. Segregação de identidade em 22 superfícies de mutação financeira.** O mesmo \`requireIndividualStagingAction\` já utilizado para execução de campo passa a proteger as rotas críticas principais e alternativas: fechar competência, conciliar extratos, criar lotes de pagamentos, publicar diários, alterar regra de contabilização, baixar ou estornar AR e pagar ou estornar AP. Em sessão compartilhada no staging, essas decisões são recusadas; consultas continuam disponíveis. Identidade individual não substitui as autorizações existentes por titular, período e comandos de negócio.

**6. Migração aditiva 0052.** Índices owner/date e chaves relacionais de OS→medição→fatura→AR→caixa→extrato para paginação e anti-joins por proprietário. Não modifica saldos, contratos, itens, clientes nem lançamentos históricos.

## Critérios executáveis de aceitação

| Domínio | Critério | Prova mínima |
| --- | --- | --- |
| Banco/AR | Baixa ativa sem match interno válido impede fechamento | Teste de caixa em PostgreSQL e HTTP 409, sem \`finance_period_closes\` registrado |
| Banco/AP | Pagamento ativo sem match interno válido impede fechamento | Teste de AP e extrato negativo, sem geração de comprovante fictício |
| Conciliação | Match estornado ou com montante/sinal incompatível não libera competência | \`invalidActiveBankMatches\` e regra de bloqueio |
| Fechamento | Lock e revalidação usam os mesmos documentos do pré-fechamento | Testes de concorrência e fechamento idempotente |
| Faturamento | OS concluída, medida, faturada e liquidada aparece uma vez com a mesma identidade | \`order-to-cash-fictitious-journey.test.ts\` |
| Segurança | Proprietário estranho não lê a carteira; sessão compartilhada não executa comando financeiro | Teste de isolamento e guard; 401/403/409 previstos |
| ERP Tier 1 externo | Banco real, NF-e/NFS-e/SEFAZ, NextCRM bidirecional e aceite humano não inferidos | Evidência independente ausente = **NÃO GO** |
| Deploy | SHA completo aprovado em CI PG16, PG18 e PostgreSQL-only; publicar apenas Railway staging | Observabilidade de migração e health check |

## Restrições preservadas

Sem produção, sem Vercel, sem merge forçado, sem serviços inventados, sem conversão retroativa de movimentos financeiros não contabilizados. **O sistema continua não certificado como ERP Tier 1** enquanto identidade individual e dependências externas não forem homologadas.

### Ampliação de superfície protegida
Os comandos alternativos de faturamento, lançamentos e estornos, importação OFX, extratos, lotes de conciliação, lotes de pagamento, registro fiscal e transferências também exigem identidade pessoal no staging. A mesma regra se aplica ao endpoint principal e aos endpoints legados de recebível e contas a pagar, impedindo desvio por URL alternativa.

### Gate de regressão para URLs alternativas
`test/erp-financial-staging-identity.contract.test.mjs` é obrigatório em `test:enterprise-contracts`: impede que uma das 22 rotas de escrita financeira/fiscal perca a exigência de sessão individual após alterações futuras, inclusive rotas legadas de reversão de transferências e baixas e decisões sobre documentos fiscais.
