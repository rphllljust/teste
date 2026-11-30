# CISNE ERP Tier 1 — Frente 11A: Razão contábil interno com valores altos exatos

**Natureza:** implementação incremental controlada; **ambiente de desenvolvimento:** branch isolada baseada no Superlote 10, commit `b510608cfe8fe2e94f950fb692a13c61e65b7d6d`. **Implantação atual:** não alterada. **GO produção:** NÃO.

## Implementado neste incremento
- Migration aditiva 0057: converte `journal_lines.debit` e `journal_lines.credit` de PostgreSQL `integer` para `bigint`, utilizando `USING ...::bigint`. A mudança preserva os registros anteriores, as chaves, o lançamento de origem, a integridade e a restrição `journal_one_side`. Não muda documentos fiscais, outros saldos ou contas.
- Schema Drizzle acompanha as colunas em modo numérico seguro, com os contratos HTTP de lançamento recebendo **inteiros decimais como strings escaladas por 10⁴**, convertidos a `BigInt` para validação e somatório. O limite por partida é `Number.MAX_SAFE_INTEGER` unidades de escala (≈ R$ 900,7 bilhões), abaixo do limite `int8`. Totais calculados com `BigInt`, sem ponto flutuante.
- Registro contábil: 2 ou mais partidas, débito=crédito, período aberto, plano de contas ativo e pertencente ao ator, chave idempotente e auditoria persistida. Reversão gera novas partidas inversas sem sobrescrever histórico; o código preexistente de estorno é preservado.
- Gate PostgreSQL-only, manifesto de migrações e ensaio de atualização finance-first / document-first incluem **0057 após 0056**. Novo teste PostgreSQL real cadastra débito e crédito de R$ 100 milhões, consulta valores exatos, simula replay, bloqueia outra identidade e reverte sem duplicação.
- O novo teste de contrato `enterprise-wave11-accounting-bigint.contract.test.mjs` é exigido pelo script `test:enterprise-contracts`.

## Casos de aprovação
| Teste | Critério objetivo | Estado antes da execução CI |
| --- | --- | --- |
| A11-1 | Histórico anterior preservado e migrações 0056→0057 exatamente uma vez | PENDENTE |
| A11-2 | POST diário R$ 100 milhões = 1.000.000.000.000 unidades; 2 partidas balanceadas, resposta exata | PENDENTE |
| A11-3 | Replay do mesmo comando não duplica diário nem partidas; ator estrangeiro recebe 409 | PENDENTE |
| A11-4 | Estorno cria diário inverso, mantém original e bloqueia estorno duplicado | PENDENTE |
| A11-5 | PG16/PG18, TypeScript, ESLint, build, replay dual-lineage e restore | PENDENTE |

**Nenhum caso é considerado aprovado sem evidência do workflow no SHA exato desta branch.**

## Limites e controles de risco
- **Não está implementado valor alto ponta a ponta**: `invoices`, `receivables`, `payables`, liquidações, pagamentos, banco e projeções secundárias ainda têm limitações monetárias ou validações próprias, incluindo `int32`; contratos e aprovações precisam acompanhar uma futura migração coordenada. **O2C/P2P high-value = NÃO HOMOLOGADO**.
- **Nenhum certificado fiscal externo**: fiscal 100% MANUAL; SEFAZ/NFS-e/prestadores fiscais são FORA DO ESCOPO por decisão do proprietário. Não realizar comunicação fiscal externa.
- Banco de dados vivo de staging não recebe migration 0057 antes de aprovação formal de workflows e ensaio de cópia/restore; a criação desta branch ou PR não libera deploy.
- A autorização individual no staging continua `shared`; aprovação humana com dois owners e um operador, segregação de funções e testes operacionais seguem bloqueados até habilitação segura com plano de rollback.
- Não tocar `main` nem produção, e não alterar segredos. Valores e pessoas de teste devem ser fictícios, em PG temporário.

**Próximo lote recomendado:** ampliar `measurements/invoices/AR/AP/settlements` de modo transacional, atualizar todas as validações e cálculos e provar O2C e P2P de alto valor com dados sintéticos e lançamento contábil persistido; executar UAT pessoal independente.
