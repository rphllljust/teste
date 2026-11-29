# CISNE ERP Tier 1 — Superlote 6: prova de liquidação e governança de fechamento

Referência: 29/11/2026. PR empilhado sobre o Superlote 5 implantado em **Railway Staging**. Nenhuma alteração em produção e nenhum GO automático.

## Diagnóstico de origem

Na versão anterior, a Worklist Order-to-Cash podia considerar “liquidada internamente” uma OS faturada com saldo exibido como zero mesmo sem título a receber ou sem baixa, porque a soma agregada retornava zero na ausência dos documentos. Essa conclusão era indevida: **ausência de registro não constitui evidência de quitação**.

## Escopo implementado

### 1. Reconciliação Order-to-Cash com prova positiva

A API `GET /api/enterprise/order-to-cash` agora obtém separadamente as quantidades de títulos, recibos ativos, faturas sem AR, diferenças de valor, diários de faturas/baixas e conciliações bancárias. A classificação `internally_settled` exige, cumulativamente: OS concluída, medição vinculada, fatura positiva, títulos para todas as faturas, baixa ativa, valor recebido igual ao faturado, saldo de AR zero, ausência de anomalia de montante, medição aprovada, diários válidos (com linhas de débito e crédito do mesmo valor e datas correspondentes) e conciliações bancárias internas válidas.

A existência de fatura sem título com saldo zero torna-se **`awaiting_receivable`**, e não liquidada. O fluxo diferencia `awaiting_gl`, `awaiting_reconciliation`, `collection`, `financial_exception`. Os blocos são conservadores: um pedido parcialmente faturado ou erro de status não pode ser usado para emissão de GO.

### 2. Matriz de integridade transversal ampliada para 37 verificações

Foram acrescentados sete controles sobre pagamentos estornados com conciliação ativa, conciliação de recebimento com titular/valor divergente, pagamento com sinal ou valor divergente, linha bancária conciliada mais de uma vez, pagamento sem conciliação ativa, documento de fornecedor divergente do AP, e documento com recebimento físico incompatível. O motor continua consultando os fatos canônicos em um snapshot somente leitura e escopo do titular autenticado.

### 3. Matriz de evidências ampliada para 24 marcos

Quatro evidências adicionais: aceite de relatório de campo, documento de fornecedor ligado ao AP, extratos bancários persistidos e snapshots de pré-fechamento. Quantidade de documentos existentes não equivale a qualidade, legitimidade da transação, transmissão externa ou aprovação humana.

### 4. Snapshot imutável de pré-fechamento

A migração `0053_erp_period_close_evidence.sql` adiciona `erp_period_close_evidence`. A API `/api/finance/periods/evidence` consulta os 10 bloqueios internos de fechamento e gera SHA-256 do estado por titular e competência. A gravação exige uma sessão pessoal e valida se o hash consultado permanece atual, com justificativa, idempotência e histórico somente acréscimo. O registro é **prova documental interna**, não comando de fechamento, assinatura independente, certificação bancária externa ou autorização de produção.

### 5. Interface

O Centro de Comando exibe a classificação financeira reforçada na Worklist; o Pré-fechamento traz conferência do snapshot, SHA-256, pendências e histórico imutável por competência. A sessão compartilhada de staging não pode assinar nem registrar prova de pessoa real.

### 6. Engenharia de homologação

- A migração 0053 é aditiva, usa trigger de imutabilidade da migração 0051 e não altera fatos financeiros anteriores.
- O migrador, ensaio de replay/restauração e gate PostgreSQL-only incluem 0053.
- Testes de classificação cobrem zero de AR sem título, ausência de baixa, valores divergentes, estorno, diário ausente, falta de banco e OS não concluída.
- Teste de API prova hash por titular, replay idempotente, rejeição de snapshot obsoleto, histórico imutável e inexistência de lançamento em `finance_period_closes`.
- Teste bancário prova que pagamentos passam de pendentes a conciliados e retornam a pendência quando a correspondência bancária é desfeita.
- Jornada O2C já existente confirma a prova positiva com dados sintéticos **apenas em PostgreSQL descartável de CI**, sem tocar no Staging.

## Critérios de aceite

| Domínio | Condição verificável | Bloqueio |
| --- | --- | --- |
| Comercial e contratos | Documento e titular corretos, sem estágios contraditórios | Divergência CRM/contrato |
| OS e medição | Execução, medição e aceite persistidos | OS não concluída / medição sem vínculo |
| AR / Caixa | Fatura, título e baixa ativa de mesmo valor, com diário | Falta de recebível, baixa ou GL |
| Bancos | Correspondência bancária interna ativa e com valor/sinal exato | Match estornado, duplicado, divergente ou ausente |
| Compras/AP | Documento fornecedor, recebimento físico, AP e pagamentos coerentes | Divergência de documento, saldo e contabilização |
| Fechamento | Prova imutável dos bloqueios observados no mesmo estado dos livros | Hash obsoleto ou falta de identidade pessoal |
| Produção | UAT real, aprovação contábil independente, SEFAZ/município e banco externo | **GO permanentemente não automático** |

## Responsáveis a definir

Comercial/Contratos, Operações/Qualidade, Suprimentos/Almoxarifado, Controladoria, Contabilidade, Tesouraria, Fiscal, SecOps e QA/UAT. Sem designação automática de usuários reais.

## Limitações expressas

Esta leva não implementa banco eletrônico externo, emissão fiscal, certificação contábil, sincronização NextCRM bidirecional ou carga/DR em ambiente real. Ela fortalece integridade e evidência executável desses processos, sem declarar equivalência definitiva com SAP S/4HANA ou Oracle Fusion.
