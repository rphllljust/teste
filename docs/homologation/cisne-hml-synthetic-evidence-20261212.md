# CISNE ERP — Dados fictícios e evidências executáveis na HML (12/12/2026)

**Exclusivamente homologation — Railway cisne-superlote28-hml.** Production e bancos externos não são destinos de testes. Não executar backups, não usar clientes reais, não transmitir notas fiscais e não simular integrações bancárias inexistentes.

## Fonte e segregação

- Fonte funcional do release a comparar: `71106df0872cc001ee1d65c5846225799f5ecb3a`. O workflow usa o SHA **efetivamente servido** por `/api/health/ready` e compara o business tree antes de qualquer POST.
- Dataset identificável: `HML FICTICIO <TAG>` no CRM, cliente e proposta, e prefixos `S30 HML` / `S30 SYNTHETIC` nos demais testes. Registros são gravados por endpoints reais com owner autorizado; nada é inventado em JSON de resposta.
- Reutilização de credenciais de owners **somente por secrets do GitHub Actions**, sem imprimir ou copiar credenciais. Sessões emitidas pelo próprio login ERP.
- Evidência auditável: status JUnit, JSON Playwright, IDs sintéticos, resultados HTTP, digest SHA-256 das capturas quando aplicável; cada suíte salva artefato próprio mesmo na falha.
- Os testes positivos de vendas/criação de OS e financeiros deixam registros **sintéticos persistentes no banco HML**; eles não criam contas NextCRM nativas de usuário automaticamente, não são contas reais nem documentos fiscais transmitidos.
- Uma suíte verificada não significa que todos os comandos daquele módulo foram homologados. Não reclassificar a matriz de 60 critérios sem conferência individual.

## Matriz de navegação: 31 estações

**Cobertura de navegação:** um browser autenticado visita cada estação, salva imagem e digest. Isto não basta para comprovar CRUD. **Cobertura transacional dirigida:** testes específicos indicados.

| Estação do ERP | Evidência de negócio solicitada | Abrangência |
|---|---|---|
| Visão operacional | Navegação e indicadores | Apenas navegação; agregações não aprovadas |
| Dossiês empresariais | Navegação e vínculos entre objetos | Apenas navegação; dossiê integral não aprovado |
| Field Service Cockpit | Execução real sintética de OS | Jornada dirigida |
| Resource Planning Board | Alocação de recursos | Navegação; alocação geral não comprovada |
| Ordens de serviço | Cliente→contrato→OS→execução | Jornada dirigida |
| Necessidades de serviço | Negação cross-tenant e fila paginada | Controle dirigido; criação autorizada de todas as modalidades não coberta |
| Minha caixa de OS | Navegação | Designação do profissional não comprovada |
| Execução | Apontamento de horas e conclusão | Jornada dirigida |
| Medições | Medição vinculada e aprovação | Jornada dirigida |
| CRM e Vendas | Dois leads, qualificação, oportunidade e isolamento entre owners | Fixture nova em HML |
| Clientes e propostas | Cliente real sintético, vínculo e rascunho | Fixture nova em HML |
| Propostas e PO | Emissão e aceite de proposta comercial | Jornada dirigida |
| Contratos | Contrato firmado e ativado | Jornada dirigida |
| Compras | Requisição→aprovação→pedido→recebimento | Jornada dirigida |
| Estoque e compras | Item, movimentação e saldo | Jornada dirigida |
| Frota e ativos | Equipamento, manutenção e mudança auditada | Jornada dirigida |
| Profissionais | Motorista e recurso de transporte | Jornada dirigida parcial |
| Faturamento | Fatura da medição e recebível | Jornada dirigida |
| Visão financeira | Dados contábeis sintéticos | Navegação + resultados parciais; projeções não integralmente comprovadas |
| Financeiro | Baixa e títulos | Jornada dirigida |
| Fluxo de caixa | Projeções e consistência | Apenas navegação; projeção integral não aprovada |
| Tesouraria | Caixa, extratos e conciliação manual | Jornada dirigida parcial |
| Contas a pagar | Obrigação e pagamento sintéticos | Jornada dirigida |
| Lotes de pagamentos | Lote, aprovação e liquidação | Jornada dirigida |
| Cobrança e inadimplência | Recebíveis e baixa | Parcial; cobrança ativa não comprovada |
| Caixa e conciliação | Conciliação e estorno | Jornada dirigida |
| Fiscal e tributos | Documento fiscal *manual*, estorno e auditoria | Jornada dirigida, **sem transmissão externa** |
| Contabilidade | Lançamentos de débito/crédito | Jornada dirigida |
| Razão contábil | Diário/livro razão dos fatos sintéticos | Jornada dirigida parcial |
| Fechamentos | Verificação de competência | Navegação; aceite de fechamento global não comprovado |
| Governança empresarial | Dois tenants, owners, negativas ACL | Jornada dirigida parcial |

## Suítes de evidência

A workflow `.github/workflows/cisne-hml-synthetic-all-modules.yml` executa em **12 jobs paralelos**, todos fail-closed e sem retries que mascarem falhas.

1. `crm-client-proposal`: cria no CRM usuário B cliente, 2 leads, oportunidade e proposta. Consulta autenticada, replay sem duplicação, acesso negado ao usuário A e 403 sem sessão. Confirma ausência do alerta vermelho somente após login correto.
2. `order-execution-billing`: cliente, proposta, contrato, OS, execução, medição, fatura, recebível, baixa.
3. `procurement-inventory`: cadastro fornecedor/item, requisição, aprovação, pedido, recebimento, estoque, idempotência e ACL.
4. `equipment-manual-fiscal`: ciclo de ativo e documento fiscal manual cancelável.
5. `payables-payment-batches`: obrigação, lote, liquidação e ledger.
6. `accounting-bank-reconciliation`: contabilidade, conciliação bancária **manual** e estornos.
7. `rental-transport-resources`: locação, devolução, transporte e recursos.
8. `nextcrm-minio-documents`: documentos protegidos no NextCRM/MinIO real da HML.
9. `governance-tenant-isolation`: duas empresas ERP, dados segregados e ações negadas.
10. `async-inngest`: consulta terminal do mecanismo assíncrono, sem fingir falha/retry não verificada.
11. `enterprise-visual`: capturas do CRM, contratos e OS em três viewports, não baseline aprovada.
12. `all-31-workspace-navigation`: 31 estações autenticadas, capturas com hash e registro explícito de que navegação não é prova funcional.

**Situação inicial:** IMPLEMENTADO NO PR, AINDA SEM EXECUÇÃO DESTA CAMPANHA. Somente marcar PASS por suíte após Actions terminar SUCCESS e examinar os artefatos. REL-06/REL-10/REL-12 e o aceite empresarial de 60 critérios permanecem independentes.
