# Superlote 24 — matriz de execução por frente

Candidato: PR #553, branch `feat/cisne-superlote24-isolation-evidence`. Esta matriz separa o estado técnico da UAT. Nenhum teste local equivale a UAT autenticada. Os avanços abaixo precisam dos gates do HEAD final antes de promoção técnica.

| Nº | Frente | Engenharia | Homologação | Implementação / evidência e pendência |
|---:|---|---|---|---|
| 01 | Reconstrução dos contratos de consulta | IMPLEMENTADA, SEM TESTE SUFICIENTE | NÃO EXECUTADA | CRM: três carteiras independentes agora exigem página exata, pageSize=25, contagem autoritativa, número de itens completo, hasMore consistente e IDs únicos; controles de requisição, MRP e operações também são verificados. Gates do HEAD final ainda pendentes. |
| 02 | Contexto multiempresa | EM EXECUÇÃO | NÃO EXECUTADA | Troca de empresa na carteira de necessidades; validação completa multiempresa depende do staging. |
| 03 | Navegação entre documentos | EM EXECUÇÃO | NÃO EXECUTADA | Cadeia CRM → cliente → proposta aceita → PO comercial → contrato ativo → OS é reconciliada por JOINs PostgreSQL e IDs reais, e retornada por consultas protegidas dos documentos; novos testes aguardam CI. |
| 04 | Componentes empresariais transacionais | EM EXECUÇÃO | NÃO EXECUTADA | Ordenação estável de tabelas e validação de recibos em requisições, aprovações, MRP e banco; teste do HEAD obrigatório. |
| 05 | Confirmação autoritativa de comandos | EM EXECUÇÃO | NÃO EXECUTADA | Recibos de comandos comerciais, operacionais, compras e pagáveis; testar HEAD final. |
| 06 | Performance e carteiras extensas | EM EXECUÇÃO | NÃO EXECUTADA | Ordenação memoizada avalia uma chave por registro sem alterar a página autorizada; regressão de 200 registros, carga ampla ainda pendente. |
| 07 | Executor autenticado do railway | IMPLEMENTADA, SEM TESTE SUFICIENTE | NÃO EXECUTADA | Executor de leitura agora valida códigos canônicos e fatos das 26 etapas, dependências, estado pendente de aceite humano, identidade da OS em GET autorizado por dois proprietários e negação ao empregado; testes sintéticos adicionados, UAT real não executada. |
| 08 | Isolamento do executor | EM EXECUÇÃO | BLOQUEADA | Railway genuine-renewal/staging: runner cisne-hml-signed-readonly-runner encontrado como STAGED-CREATE, sem deployment. Precisa de autorização e verificação antes de ativar. |
| 09 | Autenticação dos três perfis | EM EXECUÇÃO | BLOQUEADA | Três sessões individuais são simuladas com credenciais fictícias e PostgreSQL descartável na integração de necessidades; sessões de três pessoas reais no staging ainda não foram executadas. |
| 10 | Descoberta autorizada da empresa | EM EXECUÇÃO | BLOQUEADA | A descoberta de empresas autorizadas depende de autenticação real por identidade; não comprovada com documentos persistidos. |
| 11 | Rbac positivo e negativo | EM EXECUÇÃO | BLOQUEADA | A verificação RBAC positiva/negativa das três identidades não foi executada. |
| 12 | Isolamento entre atores e empresas | EM EXECUÇÃO | BLOQUEADA | Segregação empresarial por documento não executada em staging; exigir titularidade, empresa e resposta de autorização. |
| 13 | Crm real | IMPLEMENTADA, SEM TESTE SUFICIENTE | NÃO EXECUTADA | CRM PostgreSQL com lead, qualificação, oportunidade e proposta, consulta real a três worklists, detalhe/histórico e negação externa; frontend rejeita página parcial, cruzada ou duplicada. Os 16 requisitos corporativos originais não foram integralmente implementados/homologados. |
| 14 | Clientes | EM EXECUÇÃO | NÃO EXECUTADA | Clientes: lista e requisições antigas invalidadas em filtro, paginação e refresh; teste dirigido 2/2. |
| 15 | Propostas | EM EXECUÇÃO | NÃO EXECUTADA | Consultas e comandos de propostas corrigidos; sem consulta autenticada a documentos. |
| 16 | Pedidos comerciais | EM EXECUÇÃO | NÃO EXECUTADA | Comandos de proposta e PO conferem a versão exata do documento; teste dirigido da criação de PO. |
| 17 | Contratos | EM EXECUÇÃO | NÃO EXECUTADA | Contrato ativo após aceite/PO comercial é verificado com chave de replay e versão na trilha CRM→OS; homologação com documentos reais pendente. |
| 18 | Cadeia comercial integrada | IMPLEMENTADA, SEM TESTE SUFICIENTE | NÃO EXECUTADA | Teste de cadeia comercial confirma por JOIN documental CRM→proposta→PO→contrato→OS, navegação GET e negação entre titulares; novo teste PostgreSQL 16/18 no CI ainda pendente. |
| 19 | Ordens de serviço | EM EXECUÇÃO | NÃO EXECUTADA | Consulta operacional e comando de apontamento corrigidos; OS persistida não consultada. |
| 20 | Necessidades de serviço | EM EXECUÇÃO | NÃO EXECUTADA | Necessidade→decisão→OS integra atribuição individual e eventos reais em PostgreSQL descartável; não confundir autorização do empregado com sessão de proprietário. |
| 21 | Minha caixa de ordens | IMPLEMENTADA, SEM TESTE SUFICIENTE | NÃO EXECUTADA | Consulta real de employee-inbox após atribuição sem eventos devolve null; frontend transforma somente esse campo em [], não cria aceite e preserva a identidade. Testes de dois empregados e segregação; CI do novo SHA pendente. |
| 22 | Planejamento e recursos | IMPLEMENTADA, SEM TESTE SUFICIENTE | NÃO EXECUTADA | Planejamento WBS exige OS, página, versão, estados e custos válidos; teste de handlers executa dependências, transições, colisão concorrente e atribuição AP→custo de OS, confrontando payload com o frontend. |
| 23 | Execução e apontamentos | EM EXECUÇÃO | NÃO EXECUTADA | Recibos de apontamento/estorno corrigidos; regressão dirigida. |
| 24 | Cadeia operacional integrada | EM EXECUÇÃO | NÃO EXECUTADA | Transições reais de OS e planejamento com dependências persistidas; integração de execução e medição existem em testes, mas jornada combinada final não aprovada. |
| 25 | Requisições de compra | IMPLEMENTADA, SEM TESTE SUFICIENTE | NÃO EXECUTADA | Teste PostgreSQL de requisição cobre criação concorrente, aprovação, bloqueio de OS encerrada, conversão idempotente e correspondência com recibo frontend; novos cenários no CI. |
| 26 | Pedidos de compra | EM EXECUÇÃO | NÃO EXECUTADA | Recibos de pedidos corrigidos; fluxo persistido não homologado. |
| 27 | Recebimento físico | EM EXECUÇÃO | NÃO EXECUTADA | Requisição→PO aprovada→recebimentos parcial e final confirmados por handler real; pagamentos e banco documentados em outra jornada, ainda sem aceite consolidado. |
| 28 | Estoque | EM EXECUÇÃO | NÃO EXECUTADA | Confronto direto das quantidades de linhas de PO, recebimentos e deltas das movimentações físicas por proprietário; previsão não representa entrega. |
| 29 | Mrp e necessidades de materiais | IMPLEMENTADA, SEM TESTE SUFICIENTE | NÃO EXECUTADA | MRP consulta demanda da OS, reserva, PO aprovada, recebimento e cálculo líquido no PostgreSQL; frontend valida mesma projeção e valor físico é confrontado com ledger de estoque; CI novo pendente. |
| 30 | Cadeia de suprimentos | EM EXECUÇÃO | NÃO EXECUTADA | Jornadas de suprimentos testam demanda OS→MRP→PO→saldo físico e requisição→PO→recebimento; cadeia financeira e estornos ainda dependem de evidências consolidadas. |
| 31 | Medição | EM EXECUÇÃO | NÃO EXECUTADA | Medição: confirmação do documento na cobrança conferida; consulta persistida pendente. |
| 32 | Aprovações | EM EXECUÇÃO | NÃO EXECUTADA | Decisão de workflow exige mesmo ID, versão e estado, com reutilização da chave quando resultado for indeterminado. |
| 33 | Faturamento e recebíveis | EM EXECUÇÃO | NÃO EXECUTADA | Faturamento: recibo exige medição, OS, fatura e recebível relacionados; teste dirigido 1/1. |
| 34 | Contas a pagar e tesouraria | EM EXECUÇÃO | NÃO EXECUTADA | Teste procure-to-pay segue PO recebida, nota de fornecedor, pagável e pagamento parcial, preservando saldo; conciliação bancária subsequente deve não inventar postagem GL. |
| 35 | Conciliação bancária | IMPLEMENTADA, SEM TESTE SUFICIENTE | NÃO EXECUTADA | Teste de handler e PostgreSQL: pré-validação sem gravação, lote concorrente sob mesma chave, pares exatos, fato gravado, trilha auditável, repetição idempotente, conflitos e estorno; novo teste integrado ao PR. |
| 36 | Contabilidade e fechamento | EM EXECUÇÃO | NÃO EXECUTADA | Razão: consulta cancela respostas tardias, valida conta e forma de dados; 3 testes; fechamento ainda pendente. |
| 37 | Jornada de 26 etapas | IMPLEMENTADA, SEM TESTE SUFICIENTE | NÃO EXECUTADA | Executor da jornada de 26 etapas compara códigos e ordem canônicos, estado, detalhes, resumos, dois controladores e GET independente da OS; não confunde contagem de linhas com aceite real. |
| 38 | Conciliação entre apis | IMPLEMENTADA, SEM TESTE SUFICIENTE | NÃO EXECUTADA | Dossiê procure-to-pay agora recebe prova de integração real PO→movimento físico→AP→pagamento→banco e reconsulta do dossiê, preservando saldo parcial e alerta de contabilização não verificada. |
| 39 | Falhas intermediárias | EM EXECUÇÃO | NÃO EXECUTADA | Ensaios de ausência de confirmação, respostas conflitantes, prévia sem lançamento e falha antes do commit adicionados em testes reais; perda de rede após commit ainda não comprovada por integração completa. |
| 40 | Concorrência e idempotência | EM EXECUÇÃO | NÃO EXECUTADA | Concorrência de lote bancário com mesma chave e verificação de um único evento audível, mais concorrência de requisições e WBS. Gates PostgreSQL 16/18 do HEAD final pendentes. |
| 41 | Reversões e recuperação | EM EXECUÇÃO | NÃO EXECUTADA | Estorno bancário mantém linha não conciliada, altera controle de tesouraria e evita estorno duplo em teste persistido; outras reversões ainda não cobertas integralmente. |
| 42 | Auditoria, rastreabilidade e consistência | EM EXECUÇÃO | BLOQUEADA | Auditoria documental persistida e segregação dependem de UAT autenticada; verificações locais de recibos não constituem prova completa. |
| 43 | Matriz postgresql descartável | EM EXECUÇÃO | NÃO EXECUTADA | As novas provas estão em test/integration/*.test.ts, executadas pelo pnpm test:integration dos jobs PostgreSQL 16/18 no workflow fullstack; o HEAD final ainda não tem gate aprovado. |
| 44 | Homologação autenticada no staging | EM EXECUÇÃO | BLOQUEADA | Railway genuine-renewal/staging: cisne-web-staging permanece no SHA 9600ccb7; executor assinado read-only segue STAGED-CREATE, sem deploy. UAT dos três indivíduos não autorizada/executada. |
| 45 | Testes de regressão frontend | IMPLEMENTADA, SEM TESTE SUFICIENTE | NÃO EXECUTADA | Regressões frontend associadas a handlers reais e PostgreSQL em CRM (inclusive dados de página), WBS, requisições, MRP, banco, dossiê AP e jornada de 26 etapas. Tipagem do teste WBS corrigida após falha real do CI; gates finais aguardam conclusão. |
| 46 | Integração ci/cd | EM EXECUÇÃO | NÃO EXECUTADA | Quality, PostgreSQL-only e executor do SHA de referência eefa3098 estavam verdes; nova campanha altera o SHA, portanto Full-stack/PostgreSQL 16/18, Quality e executor do HEAD final precisam de novo SUCCESS. |
| 47 | Consolidação git e release | EM EXECUÇÃO | NÃO EXECUTADA | PR #553 Draft recebe trabalho em 4 macrogrupos e testes de integração real; sem merge/deploy. Integrar apenas após verificação do HEAD e revisão da matriz. |
| 48 | Homologação final e aceite | EM EXECUÇÃO | BLOQUEADA | Aceite final NO-GO: falta CI no HEAD final, 3 identidades reais, autorização de staging, jornadas autenticadas e aceite assinado. Nenhum serviço auxiliar ativado. |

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

## Campanha adicional — prova de processos integrados (HEAD em revisão)

A suíte existente `pnpm test:integration` é executada contra PostgreSQL 16 e 18 descartáveis pelos jobs de `.github/workflows/fullstack.yml`. Somente o resultado do HEAD efetivo habilita reclassificação. Os testes abaixo foram **incorporados ao PR, sem aprovação presumida**.

| Processo | Fonte efetiva | Pós-condições e evidência proposta | Limite |
|---|---|---|---|
| CRM → cliente → proposta → PO → contrato → OS | `test/integration/crm-proposal-to-service-order.test.ts` | JOIN exato dos documentos persistidos, carteiras do CRM consumíveis pelo frontend, detalhes, histórico, GET de OS, negação de terceiros | Não cobre todas as 16 lacunas de CRM |
| Necessidade → autorização → atribuição → execução | `test/integration/service-need-to-execution.test.ts` | Três credenciais fictícias, RBAC de proprietário/empregado, recém atribuída sem eventos, acesso negativo, eventos, execução, evidências de campo | UAT real não realizada |
| OS → plano WBS → custo AP | `test/integration/service-order-workplan.test.ts` | Recibos reais de transição, dependências, competição por versão, orçamento, custos reais atribuídos, projeção validada no frontend | Não substitui medição e aceite de campo |
| Requisição → PO → recebimento parcial/final → estoque | `test/integration/purchase-requisitions.test.ts` | Bloqueio de OS encerrada, criação/conversão idempotentes, quantidade comprada/recebida/movimentada idêntica | Integração contábil do fornecimento tem gate separado |
| OS demandada → MRP → reserva → PO → estoque | `test/integration/mrp-demand-cross-domain.test.ts` | Saldos físicos equivalentes aos movimentos PostgreSQL, previsão distinta de entrada física, rejeição de decisão defasada | Teste não é previsão de performance em carteira extensiva |
| Compra → AP → pagamento parcial → banco → dossiê | `test/integration/procure-to-pay-dossier.test.ts` | Dossiê muda após conciliação efetiva, saldo residual permanece, lacuna GL não é ocultada | Não é quitação nem escrituração automática |
| Conciliação financeira concorrente e reversível | `test/integration/bank-reconciliation-batches.test.ts` | Duas submissões simultâneas, uma persistência, replay da mesma chave, rejeição de chave reutilizada, ligação por valor e proprietário, auditoria e estorno | Cenário de perda de rede necessita ensaio adicional |
| Jornada canônica HML de 26 etapas | `scripts/hml-real-signed-acceptance.mjs` e `test/hml-real-signed-acceptance.test.mjs` | Validação da sequência empresarial, estados e metadados, origem da OS, negação individual, revisão por dois proprietários | Executor de leitura não assina homologação humana |

**Veredito desta matriz:** engenharia e testes adicionados; ainda não promovidos a CONCLUÍDA TECNICAMENTE até confirmação dos gates do HEAD. O deployment do Railway permanece na versão anterior, sem alteração de backend ou PostgreSQL persistente.

### Critério CRM adicionado
A validação da carteira comercial não se limita a `pageInfo` existente: o frontend agora confronta `leads`, `opportunities` e `clients` com a página originalmente solicitada, rejeita respostas truncadas, IDs repetidos, `hasMore` incoerente e preserva o zero legítimo. Evidências em `app/CRMWorkspace.tsx`, `test/superlote24-crm-pagination.test.ts` e `test/integration/crm-proposal-to-service-order.test.ts`. Isso não comprova forecast, metas, automações ou demais capacidades CRM Tier 1 ausentes.
