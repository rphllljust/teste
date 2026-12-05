# CISNE ERP · Superlote 0025 · reconciliação de homologação

Esta integração reconcilia o PR #478 com a branch de homologação `fix/cisne-hml-parallel-audit-20261127`. A implantação da versão 0025 originalmente produzida sobre a `main` antiga foi recusada porque a branch de HML já oferece a jornada operacional nativa por meio das migrações `0034`–`0038` (e extensões posteriores), de `lib/application/service-needs.ts`, `ServiceNeedsWorkspace` e `ServiceNeedsMeasurementPanel`.

## Política de resolução de conflito

O merge preserva integralmente a árvore da branch de HML como ponto de partida. **Não** importa as tabelas paralelas `operational_service_needs` / `operational_order_assignments`, nem `/api/operational-flow` ou `OperationalFlowWorkspace` do 0025 antigo. A trilha autorizada continua: necessidade `svc_needs` → OS `service_orders` → liberação/atribuição `svc_assignments` → apontamentos `svc_actual_lines` → relatório aceito → medição `svc_measurement_links` → faturamento/recebível. Não altera as migrações existentes nem as políticas fiscais (manual).

Este PR adiciona verificações de não duplicação, reforça no frontend a indicação de identidade individual na caixa e deixa explícito que somente o papel owner recebe o formulário de criação de necessidades (o backend mantém a exigência adicional de identidade de controlador verificada).

## Condições de aceitação para HML

1. CI no SHA **resultante do merge**: `pnpm exec tsc --noEmit`, `pnpm test`, `pnpm build`, `node --test test/superlote-0025-hml-reconciliation.contract.test.mjs`.
2. Conferir migrações aditivas existentes e recuperação do PostgreSQL; **nenhum** cadastro/valor/ordem fabricado para preencher indicadores.
3. Homologação com duas contas de controlador e uma conta de empregado, individualmente autenticadas, e necessidade de teste persistida autorizada. Validar do cadastro ao financeiro e bloqueios entre empresas.
4. Investigar healthcheck `/api/health/ready` do serviço Railway e confirmar execução com SHA exato. Não aplicar o patch de variável HML pendente sem avaliação específica.
5. Railway *staging* somente; produção intocada. Resolver avisos e registrar log, versão e evidências funcionais antes de qualquer GO.

**Esta conciliação resolve conflitos de código, mas não equivale a deploy ou homologação funcional.**
