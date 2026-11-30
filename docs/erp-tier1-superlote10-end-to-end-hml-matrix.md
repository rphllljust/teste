# CISNE ERP Tier 1 — Superlote 10: Integração end-to-end e matriz de homologação

## 1. Escopo, base e integridade da entrega

Base comprovada no Railway **staging**: `ba0e3fb2c53d849bbf200a2fa6008bf8edbf6558` (Superlote 9). A nova branch integrada é `feat/erp-tier1-superlote10-integrated-hml-20261129` ([PR #463](https://github.com/rphllljust/teste/pull/463)), **draft**, sem merge para `main` ou produção. Valores monetários têm quatro casas decimais, sem ponto flutuante em cálculos transacionais. O destino de deploy, quando e somente quando os gates do mesmo HEAD forem `SUCCESS`, é o serviço já existente `cisne-web-staging`.

A decisão formal do proprietário é **Fiscal MANUAL**: nenhum processo de emissão, autorização ou transmissão para SEFAZ, NFS-e, prefeitura ou fornecedor fiscal externo integra o projeto. O Fiscal permanece no escopo de cadastro, vínculo, validação, status, justificativa, auditoria e busca interna. Não marcar integração fiscal externa como bloqueio do GO. A inexistência de API fiscal não concede validade legal externa aos registros criados internamente.

## 2. Frentes de implementação real

| Frente | PR | Requisitos implementados | Testes de aceitação | Limitação expressa |
| --- | --- | --- | --- | --- |
| 10A Compras parciais | [#458](https://github.com/rphllljust/teste/pull/458) | Migração `0055` permite vários documentos MANUAIS de fornecedor por pedido. Cada receiptLine aceita é alocada integralmente **uma única vez**; valor proporcional de linha, rateio de frete/despesas e total são calculados por `BigInt`. Criados AP/GL e auditoria; `ProcurementWorkspace` oferece seleção de recebimentos disponíveis e novo documento. | PG real: PO aprovado, dois recebimentos físicos e dois documentos, valores exatos, idempotência, bloqueio de duplicação e outra empresa; sem contabilização/banco fictício. | Não permite dividir *uma mesma receiptLine* entre dois documentos; vários recebimentos podem sustentar vários documentos. |
| 10B Comercial bigint | [#459](https://github.com/rphllljust/teste/pull/459) | Migração `0056`: `proposals.total` e `proposal_lines.amount` passam para bigint losslessly. `db/schema.ts`, CRM, emissão/revisão e soma BigInt com `MAX_SAFE_INTEGER`. | PG: proposta comercial R$100 milhões, emissão, persistência exata e owner isolamento, replay/backup-restore. | **Faturamento, contas a receber, AP e razão contábil continuam com limites próprios**. Proposta high-value não autoriza completar O2C em valores ainda não homologados. |
| 10C Fiscal manual | [#460](https://github.com/rphllljust/teste/pull/460) | Nova rota `/api/fiscal/manual-assurance` com escopo do proprietário, isolamento `REPEATABLE READ`, doze invariantes de origem/lifecycle/auditoria e indicadores por competência. Frontend fiscal exibe anomalias internas e exige aceite de operador. | PG: documento de origem existente e de outro proprietário, evento obrigatório e sessão isolada. | Retorno nunca certifica SEFAZ ou registro fiscal externo; não há nenhuma transmissão. |
| 10D Governance truth | [#461](https://github.com/rphllljust/teste/pull/461) | `SEFAZ_EXTERNAL` passa a `OUT_OF_SCOPE`, seis gates efetivamente pendentes ficam `NOT_VERIFIED`, `fiscalPolicy.MANUAL_ONLY` explícito. | Testes reais de `getErpTier1Readiness` e jornada O2C com 51 invariantes. | Aceite operacional real do Fiscal manual ainda exige contas pessoais. |
| 10E P2P financial truth | [#462](https://github.com/rphllljust/teste/pull/462) | Portfolio agrega todos os documentos, obrigações, diários balanceados, pagamentos, conciliações e custos por pedido; não interpreta o primeiro documento como valor total. Parcela inferior ao PO fica `document` pendente, não erro financeiro. Dossiê único sinaliza `MULTI_DOCUMENT_DOSSIER_PARTIAL`. | Teste unitário de parcelas vs saldo final; integração combinada exige 2 notas/2 APs e classificador `payment` sem banco inventado. | Dossiê individual não é aceite de todos os APs nem comprova retorno bancário independente. |
| 10F Reversão fiscal interna | [#464](https://github.com/rphllljust/teste/pull/464) | Comando `reverse` separado de `cancel`, com razão, `FOR UPDATE`, período aberto, identidade pessoal, idempotência, trilha imutável. UI oferece estornar lançamento administrativo interno. | PG: usuário externo negado, motivo curto inválido, replay sem segundo evento, reversão persistida e inspeção de anomalias 0. | **Nunca** cancela documentos oficiais fora do ERP, estorna título AR/AP ou altera pagamentos/bancos; só o registro interno. |

## 3. Matriz de execução ponta a ponta — com evidência obrigatória

**O2C comercial e operacional:** lead → oportunidade → cliente qualificado → proposta/versão/aceite → pedido cliente → contrato assinado → OS → apontamento/execução → medição aceita → invoice → recebível → baixa → extrato interno → GL postado, não estornado → fechamento. Critério: cada vínculo tem o mesmo titular, valores e datas consistentes; mudanças de estado são autorizadas por responsáveis distintos, auditadas e idem-potentes; rollback em caso de falha não deixa metade de uma obrigação persistida. Testes sintéticos PG não são UAT humano.

**P2P operacional:** fornecedor ativo → PO aprovado → receiptLine físico de SKU e quantidade corretos → estoque lançado → documento manual e AP/GL por recebimento → pagamentos separados e estornos → conciliação bancária interna → alocação de custo à OS → fechamento. Critério P0 de parcelamento: duas entradas de 1 unidade de pedido 2 unidades podem gerar dois documentos de mesmo PO, sem consumo duplo do primeiro recebimento, e o portfolio deve somar dois APs e valor original do PO. Estado esperado antes de quitar: **pagamento pendente**, jamais `verified` por número de notas. Multidocumento deve ser mostrado integralmente na interface.

**Fiscal interno MANUAL:** registrar documento vinculado aos mesmos clientes, OS, contratos, invoice/AR e payable/AP; consultar, pesquisar e paginar, validar duplicidade/owner, provar eventos. Cancelar ou estornar registro interno somente mediante justificativa pessoal, fase aberta, com rastreio. A inexistência de transmissão externa é regra de produto, **não** falha.

**High-value commercial pipeline:** propostas com valor superior a int32 não perdem centavos e devem sobreviver a restore PostgreSQL. **Não** admitir como sucesso end-to-end de alto valor uma emissão de fatura ou baixa por API ainda limitada a int32.

**Segregação:** o staging atual reporta `authMode: shared`; já comprovado em [Chromium #46330872335](https://github.com/rphllljust/teste/actions/runs/46330872335). Isso bloqueia assinatura de SoD com dois responsáveis e um operador. Não mudar auth mode até provisionar contas, definir recuperação de acesso e aplicar `test/hml-strict-three-persona-uat.mjs` com tenant/necessidade fictícios autorizados. Nenhum segredo no GitHub público, doc ou chat.

## 4. Gates CI obrigatórios e migrações

1. Verificar que manifesto `scripts/migrate-postgres.mjs`, ensaio `scripts/rehearse-rc-document-first-finance-upgrade.mjs` e `.github/workflows/postgres-only-integration.yml` exigem **ambas** migrations `0055` e `0056`, em ordem; repetir migração idempotentemente e restaurar.
2. Executar full-stack do HEAD final: domain, TypeScript/ESLint, build, contratos, PostgreSQL16/18 handlers reais e restore.
3. Executar PostgreSQL-only gate independente quando disponível e NextCRM backup/restore sintético; qualquer `failure`, `queued` ou `in_progress` bloqueia promoção.
4. Examinar no Railway staging exatamente o mesmo SHA e ID de deployment `SUCCESS`, 1+ réplica running, 0 crashed, sem pendências, logs sem falhas. Não alterar produção.
5. Registrar na Matriz central os resultados e responsáveis. Somente **aceite humano** com três contas distintas, fluxos positivos/negativos, dados fictícios persistidos, teste de carga e ensaio real de recuperação poderão atestar entrega Tier1 final.

## 5. Riscos remanescentes — não maquiar

- Modelo monetário alto valor de **invoices, receivables, payables, GL** e interfaces secundárias continua exigindo migração coordenada, revisão de cálculos e aceites, independentemente do avanço em propostas.
- ReceiptLine físico individual não pode ser repartido entre documentos (reserva de unicidade preservada). Essa é limitação expressa, não defeito escondido.
- Operação autenticada de três identidades em HML continua bloqueada por modo compartilhado; nenhum CI sintético é prova de SOD real.
- Bancos externos e NextCRM bidirecional exigem decisão contratual e evidência independente; assinatura fiscal externa está **fora do escopo**.
- p95/p99 sob carga, RTO/RPO de base empresarial e aceite de controller/operador seguem NOT_VERIFIED.

**Decisão de promoção:** GO Staging somente quando todos os workflows exigidos no commit integrado estiverem `SUCCESS`; **GO produção = NÃO**, mesmo após deploy técnico. Não tocar `main`.
