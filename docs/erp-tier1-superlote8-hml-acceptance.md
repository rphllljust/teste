# CISNE ERP Tier 1 — Superlote 8: dossiê de integração, release e homologação

**Base de código:** Superlote 7 no Railway Staging, SHA `4fb64fcd621ffc2a7fbc7496e149a6759c2dc282`.  
**PR de integração:** [#444](https://github.com/rphllljust/teste/pull/444). **Ambiente autorizado:** exclusivamente Railway `genuine-renewal/staging/cisne-web-staging`.  
**Classificação:** evolução empresarial e testes executáveis; **não é certificação de ERP Tier 1**, não libera produção, banco externo, SEFAZ ou atos de usuários reais.  
**Escopo:** sete frentes implementadas de forma independente, consolidadas em um SHA para teste de integração, sem merge em `main`.

## 1. Escopo funcional concreto

| Frente / PR | Evidência de implementação | Cenário protegido |
| --- | --- | --- |
| 8A / #438 | `lib/application/finance.ts`, `payable-close-readiness.ts`, contrato de fechamento | Não contar fatura, baixa, AP nem pagamento duas vezes por múltiplas ligações GL; nenhum fechamento limpo com dois links concorrentes ou journal incorreto |
| 8B / #439 | `lib/application/enterprise-transaction-integrity.ts`, contratos e testes integrais | Evolução **37 → 43** invariantes owner-scoped: AR múltiplo, origem de recebimento/estoque, fornecedor/PO, oportunidade ganha sem compromisso e custo de projeto de outro titular |
| 8C / #440 | `lib/application/erp-tier1-readiness.ts`, teste PostgreSQL de read models | Reconciliação bancária exige titular e valor corretos; documento de fornecedor exige PO+AP consistentes; tratamento antigo não desaparece ao ultrapassar limite de 120 eventos no feed |
| 8D / #441 | `lib/domain/procure-portfolio.mjs`, `procure-to-pay-status.mjs`, testes | BigInt exato, lançamento/reversão válido, custo não superalocado, quantidade e contadores íntegros; falha fechada em vez de estado fictício |
| 8E / #442 | `app/api/enterprise/order-to-cash/route.ts`, teste de liquidação | Filtro de exceção com AR 1:1, journal postado e balanceado, sem estorno, mesmo titular, sem sobrebaixa |
| 8F / #443 | `app/api/crm/route.ts`, `CRMWorkspace.tsx`, teste PostgreSQL | Consulta paginada e filtrada no servidor por empresa; busca por contato, e-mail e oportunidade; métricas completas do funil no banco e navegação progressiva na tela |
| 8G / #445 | `app/api/fiscal/documents/route.ts`, teste real PostgreSQL | Paginação fiscal validada, total filtrado verdadeiro, situação/competência e identidade isoladas, HTTP 400 para filtros inválidos; **registro fiscal continua manual** |

A base do Superlote 6/7 mantém 24 marcos documentais, snapshots de competência, e as verificações de cadeia comercial/operacional. Este lote fortalece integridade e consultas; não inventa integração externa nem altera atos financeiros de produção.

## 2. Critérios obrigatórios de aprovação técnica

Aprovar **apenas o HEAD exato** da PR #444 quando todos os jobs abaixo terminarem `success`, não somente o build:

1. TypeScript, ESLint, build de produção e invariantes de domínio; equivalência com `quality` (domínio, inventário de rotas, contratos empresariais e qualidade visual/estática).
2. PostgreSQL 16 e 18, ambas histórias de migração NextCRM, execução de migrations duas vezes, handlers HTTP reais por identidade e restore integral em banco efêmero; não usar dados de cliente.
3. PostgreSQL-only gate com integridade do manifest e restauração, validação de payload e isolamento de titulares adversários.
4. Inspecionar falhas de integração, inclusive expectativas fixas do número de regras: **43**. Um indicador sintético não é certificado externo.

**Regra de promoção:** `connect_service_source(...staged:true, environmentId=staging, commitSha=HEAD)` seguido de aceite explícito do patch somente no `staging`. Registrar ID, SHA, `SUCCESS`, réplica, healthcheck e logs. Nunca promover branches individuais ou status `in_progress` para produção.

## 3. Jornada UAT end-to-end (pendente de aceite humano)

**Comercial → operação → receita:** ator individual A cria lead, qualifica, abre oportunidade, emite proposta válida, consegue aprovação, converte em contrato ativo, cria OS, planeja, despacha, executa, aceita medição, fatura, registra AR, baixa, concilia extrato e prova o diário. Abertura, estorno, atraso e inadimplência precisam manter fatos contábeis e navegação bidirecional em todos os módulos. O ato humano não pode ser substituído por `setTestIdentity` de CI.

**Compra → fornecedor → estoque → custo:** PO com alçada válida, recebimento/SKU no mesmo titular, documento fiscal vinculado ao mesmo fornecedor, AP e GL em valor exato, pagamento e reversão, débito bancário negativo correspondente, custo de projeto/OS do mesmo titular. Verificar nota múltipla e faturamento parcial *somente após ampliar o modelo*.

**Identidades e multiempresa:** duas contas pessoais ativas, contextos de duas empresas e cargos distintos; teste de acesso indevido por UUID, ação após revogação, aprovação própria, acesso de leitura de outra empresa, origens copiadas e pedidos concorrentes. Identidade compartilhada de staging não deve assinar ações reservadas.

**Financeiro/fiscal externo:** controller independente assina período, banco independente retorna conciliação e SEFAZ/NFS-e exige autorização fiscal real com protocolo. O cadastro fiscal manual não substitui a transmissão. Ensaiar interrupção/retry, idempotência, rollback sem dados reais, RTO/RPO em restauração não destrutiva.

## 4. Bloqueios estruturais de Tier 1 não resolvidos por este PR

- **Limites de moeda:** DDL legado usa inteiros de 32 bits em propostas, faturas, recebíveis e obrigações, e o endpoint de propostas limita total escalonado a `2147483647`. É necessário migrar o modelo monetário de ponta a ponta sob pré-flight real de catálogo, sem truncamento ou perda de precisão. Não executar migração abrangente sem rehearsals e plano de compatibilidade.
- **Faturamento de compras parcial:** `procurement_supplier_invoices.order_id UNIQUE` e `procurement_supplier_invoice_receipts.receipt_line_id UNIQUE` precisam de nova cardinalidade e matching por linha antes de aceitar notas sucessivas por PO.
- **Integrações externas:** NextCRM bidirecional com controle de conflito, OFBiz quando exigido, gateway bancário, SEFAZ/NFS-e e entrega de evidências independentes não foram certificadas neste pacote.
- **Governança e capacidade:** trilha de aprovação por usuário real, separação de funções, auditoria externa, p95/p99 sob carga, RTO/RPO e testes em dispositivos e acessibilidade ainda exigem evidência de aceite.

## 5. Regras explícitas de não certificação

`PASS` em teste sintético, `200` em GET, `SUCCESS` no Railway, contagem 43 de regras ou referência de documento não significam título pago, tributo transmitido, estoque físico conferido, autorização pessoal ou GO de ERP Tier 1.

**Decisão formal para produção: NO-GO até prova independente, revisão de segurança e aceite operacional e financeiro.**