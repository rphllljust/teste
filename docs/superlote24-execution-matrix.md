# Superlote 24 — matriz de execução por frente

Candidato: PR #553, branch `feat/cisne-superlote24-isolation-evidence`. Esta matriz separa o estado técnico da UAT. Nenhum teste local equivale a UAT autenticada. Os avanços abaixo precisam dos gates do HEAD final antes de promoção técnica.

| Nº | Frente | Engenharia | Homologação | Implementação / evidência e pendência |
|---:|---|---|---|---|
| 01 | Reconstrução dos contratos de consulta | EM EXECUÇÃO | NÃO EXECUTADA | Filtros e listas em propostas, contratos, compras, operações e pagáveis; conferir testes de comportamento. |
| 02 | Contexto multiempresa | EM EXECUÇÃO | NÃO EXECUTADA | Troca de empresa na carteira de necessidades; validação completa multiempresa depende do staging. |
| 03 | Navegação entre documentos | EM EXECUÇÃO | NÃO EXECUTADA | Navegação contrato→ordem e compras→pedido vinculado; teste de vínculo incluído. |
| 04 | Componentes empresariais transacionais | EM EXECUÇÃO | NÃO EXECUTADA | Ordenação estável de tabelas e validação de recibos em requisições, aprovações, MRP e banco; teste do HEAD obrigatório. |
| 05 | Confirmação autoritativa de comandos | EM EXECUÇÃO | NÃO EXECUTADA | Recibos de comandos comerciais, operacionais, compras e pagáveis; testar HEAD final. |
| 06 | Performance e carteiras extensas | EM EXECUÇÃO | NÃO EXECUTADA | Ordenação memoizada avalia uma chave por registro sem alterar a página autorizada; regressão de 200 registros, carga ampla ainda pendente. |
| 07 | Executor autenticado do railway | EM EXECUÇÃO | NÃO EXECUTADA | Runner de leitura com validação de SHA e jornada; execução real depende do serviço Railway. |
| 08 | Isolamento do executor | EM EXECUÇÃO | BLOQUEADA | Railway genuine-renewal/staging: runner cisne-hml-signed-readonly-runner encontrado como STAGED-CREATE, sem deployment. Precisa de autorização e verificação antes de ativar. |
| 09 | Autenticação dos três perfis | EM EXECUÇÃO | BLOQUEADA | A UAT com proprietário A, proprietário B e empregado não foi executada; identidades e documentos autorizados ainda exigem evidência real. |
| 10 | Descoberta autorizada da empresa | EM EXECUÇÃO | BLOQUEADA | A descoberta de empresas autorizadas depende de autenticação real por identidade; não comprovada com documentos persistidos. |
| 11 | Rbac positivo e negativo | EM EXECUÇÃO | BLOQUEADA | A verificação RBAC positiva/negativa das três identidades não foi executada. |
| 12 | Isolamento entre atores e empresas | EM EXECUÇÃO | BLOQUEADA | Segregação empresarial por documento não executada em staging; exigir titularidade, empresa e resposta de autorização. |
| 13 | Crm real | EM EXECUÇÃO | NÃO EXECUTADA | CRM: buscas/filtros/páginas invalidam snapshots, validam carteiras e descartam respostas atrasadas; teste dirigido 2/2. |
| 14 | Clientes | EM EXECUÇÃO | NÃO EXECUTADA | Clientes: lista e requisições antigas invalidadas em filtro, paginação e refresh; teste dirigido 2/2. |
| 15 | Propostas | EM EXECUÇÃO | NÃO EXECUTADA | Consultas e comandos de propostas corrigidos; sem consulta autenticada a documentos. |
| 16 | Pedidos comerciais | EM EXECUÇÃO | NÃO EXECUTADA | Comandos de proposta e PO conferem a versão exata do documento; teste dirigido da criação de PO. |
| 17 | Contratos | EM EXECUÇÃO | NÃO EXECUTADA | Contratos corrigidos e vínculo contrato→ordem verificado no frontend. |
| 18 | Cadeia comercial integrada | EM EXECUÇÃO | NÃO EXECUTADA | Vínculo comercial parcial verificado no frontend; cadeia persistida depende do staging. |
| 19 | Ordens de serviço | EM EXECUÇÃO | NÃO EXECUTADA | Consulta operacional e comando de apontamento corrigidos; OS persistida não consultada. |
| 20 | Necessidades de serviço | EM EXECUÇÃO | NÃO EXECUTADA | Carteiras e troca de empresa em necessidades corrigidas; autenticação pendente. |
| 21 | Minha caixa de ordens | EM EXECUÇÃO | NÃO EXECUTADA | Corrigida incompatibilidade real: PostgreSQL retorna events=null quando a atribuição ainda não tem eventos; a UI normaliza para [] sem presumir aceite, preservando a ordem na caixa individual. Erro de consulta não aparece como fila vazia. Testes de atribuição inicial e negações malformadas no PR; UAT individual pendente. |
| 22 | Planejamento e recursos | EM EXECUÇÃO | NÃO EXECUTADA | Pacotes de trabalho exigem recibos de OS, estado, versão e identidade; nova validação da consulta por ordem, página, total, estado, versões e custo planejado/atribuído, com testes de rejeição. Cadeia persistida, alocações e UAT ainda pendentes. |
| 23 | Execução e apontamentos | EM EXECUÇÃO | NÃO EXECUTADA | Recibos de apontamento/estorno corrigidos; regressão dirigida. |
| 24 | Cadeia operacional integrada | EM EXECUÇÃO | NÃO EXECUTADA | Contrato→ordem e execução parciais; cadeia persistida pendente. |
| 25 | Requisições de compra | EM EXECUÇÃO | NÃO EXECUTADA | Requisições: paginação autoritativa validada, consultas independentes da lista auxiliar de OS, erro não apresentado como carteira vazia, OS encerradas filtradas; testes dirigidos no PR. |
| 26 | Pedidos de compra | EM EXECUÇÃO | NÃO EXECUTADA | Recibos de pedidos corrigidos; fluxo persistido não homologado. |
| 27 | Recebimento físico | EM EXECUÇÃO | NÃO EXECUTADA | Recibo de recebimento vinculado ao pedido corrigido; staging pendente. |
| 28 | Estoque | EM EXECUÇÃO | NÃO EXECUTADA | Navegação compra→estoque no frontend corrigida; saldo persistido não homologado. |
| 29 | Mrp e necessidades de materiais | EM EXECUÇÃO | NÃO EXECUTADA | MRP: recibos de decisão/conversão e projeção persistida; nova validação de snapshot e distinção entre consulta inválida e estoque legitimamente vazio, com testes no PR. |
| 30 | Cadeia de suprimentos | EM EXECUÇÃO | NÃO EXECUTADA | Cadeia compras→estoque parcialmente corrigida e testada no frontend. |
| 31 | Medição | EM EXECUÇÃO | NÃO EXECUTADA | Medição: confirmação do documento na cobrança conferida; consulta persistida pendente. |
| 32 | Aprovações | EM EXECUÇÃO | NÃO EXECUTADA | Decisão de workflow exige mesmo ID, versão e estado, com reutilização da chave quando resultado for indeterminado. |
| 33 | Faturamento e recebíveis | EM EXECUÇÃO | NÃO EXECUTADA | Faturamento: recibo exige medição, OS, fatura e recebível relacionados; teste dirigido 1/1. |
| 34 | Contas a pagar e tesouraria | EM EXECUÇÃO | NÃO EXECUTADA | Recibos de pagamento/estorno e atualização de pagáveis corrigidos. |
| 35 | Conciliação bancária | EM EXECUÇÃO | NÃO EXECUTADA | Banco: lotes agora confrontam todos os pares linha/destino/valor antes do aceite; conciliação assistida exige eventos persistidos exatos; importação manual confirma ID. Testes de divergência incluídos, UAT pendente. |
| 36 | Contabilidade e fechamento | EM EXECUÇÃO | NÃO EXECUTADA | Razão: consulta cancela respostas tardias, valida conta e forma de dados; 3 testes; fechamento ainda pendente. |
| 37 | Jornada de 26 etapas | EM EXECUÇÃO | NÃO EXECUTADA | Runner valida 26 etapas, vínculo e estados; execução real pendente. |
| 38 | Conciliação entre apis | EM EXECUÇÃO | NÃO EXECUTADA | Projeção compras→recebimento→pagável→banco valida fonte PostgreSQL, página e valores; confirmação bancária individual por vínculo ampliada; conciliação persistida transversal não executada. |
| 39 | Falhas intermediárias | EM EXECUÇÃO | NÃO EXECUTADA | Frontend distingue confirmação e falha de refresh em pagáveis; demais falhas não cobertas. |
| 40 | Concorrência e idempotência | EM EXECUÇÃO | NÃO EXECUTADA | Chaves repetíveis em aprovações, plano e banco; resposta de lote desatualizada abortada e vínculo duplicado rejeitado. Corridas com PostgreSQL descartável ainda precisam ser executadas no HEAD final. |
| 41 | Reversões e recuperação | EM EXECUÇÃO | NÃO EXECUTADA | Estorno operacional e financeiro exigem recibo; recuperação ampla pendente. |
| 42 | Auditoria, rastreabilidade e consistência | EM EXECUÇÃO | BLOQUEADA | Auditoria documental persistida e segregação dependem de UAT autenticada; verificações locais de recibos não constituem prova completa. |
| 43 | Matriz postgresql descartável | EM EXECUÇÃO | NÃO EXECUTADA | Suite PostgreSQL 16/18 do SHA anterior aprovada; reexecutar no novo HEAD. |
| 44 | Homologação autenticada no staging | EM EXECUÇÃO | BLOQUEADA | Railway genuine-renewal/staging: cisne-web-staging LIVE/SUCCESS implantado no SHA 9600ccb7; runner assinado auxiliar apenas STAGED-CREATE. UAT das três identidades não executada; novo HEAD não implantado. |
| 45 | Testes de regressão frontend | EM EXECUÇÃO | NÃO EXECUTADA | Adicionadas regressões bancárias de correspondência exata, importação, MRP e paginação de requisições; resultados do HEAD final ainda aguardam CI. |
| 46 | Integração ci/cd | EM EXECUÇÃO | NÃO EXECUTADA | CI disparado para novos commits, mas conclusão do SHA final não confirmada no momento da atualização. |
| 47 | Consolidação git e release | EM EXECUÇÃO | NÃO EXECUTADA | PR #553 permanece Draft, HEAD atualizado com correções de finanças, suprimentos e testes. Sem merge/deploy; concluir revisão e gates no SHA final. |
| 48 | Homologação final e aceite | EM EXECUÇÃO | BLOQUEADA | Aceite empresarial não realizado; depends de UAT com três identidades, jornadas transacionais, integridade e gates no SHA final. |

## Execução adicional — frentes anteriormente não iniciadas
- Grupo A: plataforma e performance de tabelas e validação transversal procure-to-pay.
- Grupo B: PO comercial, caixa de ordens e plano de trabalho da OS.
- Grupo C: requisições, MRP e decisões de governança.
- Grupo D: conciliação bancária, integridade entre APIs e chaves idempotentes.
- Estes avanços são **EM EXECUÇÃO**, não aprovação; os testes dirigidos foram incorporados ao comando principal `pnpm test:superlote24` e ao `pnpm test` para que CI os execute no HEAD final.
- Homologação Railway, sessão de três identidades, ownership de documentos e aceite permanecem bloqueados até execução real e autorização.

## Evidência e limites

- Código em `app/ProposalsWorkspace.tsx`, `app/ContractsWorkspace.tsx`, `app/ExecutionWorkspace.tsx`, `app/ServiceNeedsWorkspace.tsx`, `app/ProcurementWorkspace.tsx`, `app/PayablesWorkspace.tsx`, `app/CRMWorkspace.tsx`, `app/ClientsWorkspace.tsx`, `app/BillingPreparation.tsx`, `app/LedgerWorkspace.tsx` e runner; ver diff do PR #553.
- Testes dirigidos em `test/hml-real-signed-acceptance.test.mjs`, `test/payables-command-receipt.test.ts`, `test/superlote24-execution-receipt.test.ts`, `test/superlote24-procurement-chain.test.mjs`, `test/enterprise-journey-links.contract.test.mjs`.
- Railway conectado: `genuine-renewal`/`staging` contém `cisne-web-staging` LIVE, com SHA `9600ccb7ec7f5ac197eea5244e63b7d3b05c10df`, e `cisne-hml-signed-readonly-runner` STAGED-CREATE sem deploy. O HEAD deste PR não foi implantado; não foi feita operação de banco.
- Engenharia implementada neste complemento: `app/BankReconciliationBatchPanel.tsx`, `app/BankReconciliationWorkspace.tsx`, `app/components/enterprise/PurchaseRequisitionsPanel.tsx`, `app/MRPWorkspace.tsx`, `app/ServiceNeedsWorkspace.tsx`, `app/EnterpriseServiceOrderWorkPlan.tsx`; regressões ampliadas em `test/superlote24-bank-evidence-integrity.test.ts`, `test/superlote24-requisition-receipts.test.ts`, `test/superlote24-mrp-receipts.test.ts`, `test/superlote24-operational-planning-and-commercial.test.ts`.
- Reclassificar cada frente somente após integração do HEAD final, testes aplicáveis e, quando requerida, consulta autenticada do staging.
