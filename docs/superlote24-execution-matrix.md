# Superlote 24 — matriz de execução por frente

Candidato: PR #553, branch `feat/cisne-superlote24-isolation-evidence`. Esta matriz registra limites da evidência; nenhum teste local equivale a UAT autenticada.

| Nº | Frente | Estado | Implementação / evidência e pendência |
|---:|---|---|---|
| 01 | Reconstrução dos contratos de consulta | EM EXECUÇÃO | Filtros e listas em propostas, contratos, compras, operações e pagáveis; conferir testes de comportamento. |
| 02 | Contexto multiempresa | EM EXECUÇÃO | Troca de empresa na carteira de necessidades; validação completa multiempresa depende do staging. |
| 03 | Navegação entre documentos | EM EXECUÇÃO | Navegação contrato→ordem e compras→pedido vinculado; teste de vínculo incluído. |
| 04 | Componentes empresariais transacionais | NÃO INICIADA | Sem intervenção ou evidência suficiente nesta campanha; permanece pendente. |
| 05 | Confirmação autoritativa de comandos | EM EXECUÇÃO | Recibos de comandos comerciais, operacionais, compras e pagáveis; testar HEAD final. |
| 06 | Performance e carteiras extensas | NÃO INICIADA | Sem intervenção ou evidência suficiente nesta campanha; permanece pendente. |
| 07 | Executor autenticado do railway | EM EXECUÇÃO | Runner de leitura com validação de SHA e jornada; execução real depende do serviço Railway. |
| 08 | Isolamento do executor | BLOQUEADA | Serviço auxiliar não aparece no Railway acessível; sem ativação autorizada. |
| 09 | Autenticação dos três perfis | BLOQUEADA | Três credenciais protegidas e serviço CISNE staging indisponíveis nesta conexão. |
| 10 | Descoberta autorizada da empresa | BLOQUEADA | Não há sessões reais para consultar empresas autorizadas. |
| 11 | Rbac positivo e negativo | BLOQUEADA | Sem sessões reais para RBAC positivo e negativo. |
| 12 | Isolamento entre atores e empresas | BLOQUEADA | Sem titularidade por documento e três sessões para provar isolamento. |
| 13 | Crm real | EM EXECUÇÃO | CRM: buscas/filtros/páginas invalidam snapshots, validam carteiras e descartam respostas atrasadas; teste dirigido 2/2. |
| 14 | Clientes | EM EXECUÇÃO | Clientes: lista e requisições antigas invalidadas em filtro, paginação e refresh; teste dirigido 2/2. |
| 15 | Propostas | EM EXECUÇÃO | Consultas e comandos de propostas corrigidos; sem consulta autenticada a documentos. |
| 16 | Pedidos comerciais | NÃO INICIADA | Sem intervenção ou evidência suficiente nesta campanha; permanece pendente. |
| 17 | Contratos | EM EXECUÇÃO | Contratos corrigidos e vínculo contrato→ordem verificado no frontend. |
| 18 | Cadeia comercial integrada | EM EXECUÇÃO | Vínculo comercial parcial verificado no frontend; cadeia persistida depende do staging. |
| 19 | Ordens de serviço | EM EXECUÇÃO | Consulta operacional e comando de apontamento corrigidos; OS persistida não consultada. |
| 20 | Necessidades de serviço | EM EXECUÇÃO | Carteiras e troca de empresa em necessidades corrigidas; autenticação pendente. |
| 21 | Minha caixa de ordens | NÃO INICIADA | Sem intervenção ou evidência suficiente nesta campanha; permanece pendente. |
| 22 | Planejamento e recursos | NÃO INICIADA | Sem intervenção ou evidência suficiente nesta campanha; permanece pendente. |
| 23 | Execução e apontamentos | EM EXECUÇÃO | Recibos de apontamento/estorno corrigidos; regressão dirigida. |
| 24 | Cadeia operacional integrada | EM EXECUÇÃO | Contrato→ordem e execução parciais; cadeia persistida pendente. |
| 25 | Requisições de compra | NÃO INICIADA | Sem intervenção ou evidência suficiente nesta campanha; permanece pendente. |
| 26 | Pedidos de compra | EM EXECUÇÃO | Recibos de pedidos corrigidos; fluxo persistido não homologado. |
| 27 | Recebimento físico | EM EXECUÇÃO | Recibo de recebimento vinculado ao pedido corrigido; staging pendente. |
| 28 | Estoque | EM EXECUÇÃO | Navegação compra→estoque no frontend corrigida; saldo persistido não homologado. |
| 29 | Mrp e necessidades de materiais | NÃO INICIADA | Sem intervenção ou evidência suficiente nesta campanha; permanece pendente. |
| 30 | Cadeia de suprimentos | EM EXECUÇÃO | Cadeia compras→estoque parcialmente corrigida e testada no frontend. |
| 31 | Medição | EM EXECUÇÃO | Medição: confirmação do documento na cobrança conferida; consulta persistida pendente. |
| 32 | Aprovações | NÃO INICIADA | Sem intervenção ou evidência suficiente nesta campanha; permanece pendente. |
| 33 | Faturamento e recebíveis | EM EXECUÇÃO | Faturamento: recibo exige medição, OS, fatura e recebível relacionados; teste dirigido 1/1. |
| 34 | Contas a pagar e tesouraria | EM EXECUÇÃO | Recibos de pagamento/estorno e atualização de pagáveis corrigidos. |
| 35 | Conciliação bancária | NÃO INICIADA | Sem intervenção ou evidência suficiente nesta campanha; permanece pendente. |
| 36 | Contabilidade e fechamento | EM EXECUÇÃO | Razão: consulta cancela respostas tardias, valida conta e forma de dados; 3 testes; fechamento ainda pendente. |
| 37 | Jornada de 26 etapas | EM EXECUÇÃO | Runner valida 26 etapas, vínculo e estados; execução real pendente. |
| 38 | Conciliação entre apis | NÃO INICIADA | Sem intervenção ou evidência suficiente nesta campanha; permanece pendente. |
| 39 | Falhas intermediárias | EM EXECUÇÃO | Frontend distingue confirmação e falha de refresh em pagáveis; demais falhas não cobertas. |
| 40 | Concorrência e idempotência | NÃO INICIADA | Sem intervenção ou evidência suficiente nesta campanha; permanece pendente. |
| 41 | Reversões e recuperação | EM EXECUÇÃO | Estorno operacional e financeiro exigem recibo; recuperação ampla pendente. |
| 42 | Auditoria, rastreabilidade e consistência | BLOQUEADA | Auditoria persistida depende de consulta autenticada; cobertura local parcial. |
| 43 | Matriz postgresql descartável | EM EXECUÇÃO | Suite PostgreSQL 16/18 do SHA anterior aprovada; reexecutar no novo HEAD. |
| 44 | Homologação autenticada no staging | BLOQUEADA | Serviço cisne-web-staging não aparece na conexão Railway. |
| 45 | Testes de regressão frontend | EM EXECUÇÃO | Testes dirigidos de contratos, operações, compras e pagáveis; ampliar e reexecutar. |
| 46 | Integração ci/cd | EM EXECUÇÃO | Workflows de CI disparados; gates do HEAD final pendentes. |
| 47 | Consolidação git e release | EM EXECUÇÃO | PR #553 Draft; consolidar novo HEAD, revisar CI e não implantar prematuramente. |
| 48 | Homologação final e aceite | BLOQUEADA | Aceite depende dos gates e homologação real. |

## Evidência e limites

- Código em `app/ProposalsWorkspace.tsx`, `app/ContractsWorkspace.tsx`, `app/ExecutionWorkspace.tsx`, `app/ServiceNeedsWorkspace.tsx`, `app/ProcurementWorkspace.tsx`, `app/PayablesWorkspace.tsx`, `app/CRMWorkspace.tsx`, `app/ClientsWorkspace.tsx`, `app/BillingPreparation.tsx`, `app/LedgerWorkspace.tsx` e runner; ver diff do PR #553.
- Testes dirigidos em `test/hml-real-signed-acceptance.test.mjs`, `test/payables-command-receipt.test.ts`, `test/superlote24-execution-receipt.test.ts`, `test/superlote24-procurement-chain.test.mjs`, `test/enterprise-journey-links.contract.test.mjs`.
- Railway conectado mostra `nextcrm-hml-isolado` e `genuine-renewal`; não apresenta `cisne-web-staging` ou runner auxiliar. Nenhum deploy ou operação de banco foi feito.
- Reclassificar cada frente somente após integração do HEAD final, testes aplicáveis e, quando requerida, consulta autenticada do staging.
