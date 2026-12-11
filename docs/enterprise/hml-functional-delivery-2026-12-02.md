# CISNE ERP — Superlote HML 0026: vínculo de empregado e prontidão funcional

Data de execução: 2026-12-02. Ambiente exclusivo: Railway **staging** / serviço `cisne-web-staging`. Branch `feat/cisne-superlote-operacional-0025`; base `237de7d35d978ed519581eefcacf17ccaae43cb8`. Produção e `main` fora do escopo.

## Defeitos corrigidos em código

1. Vinculação de campo: a API agora exige operador ativo **com credencial individual habilitada**, e profissional ativo pertencente a controlador verificado **na mesma empresa**; um membro de outro papel e um profissional de outro tenant não são elegíveis.
2. O comando de vínculo passa a ser idempotente por `commandKey`, conferindo ator, empresa e hash. Replays idênticos respondem 200 e não geram um segundo evento; conflitos retornam 409. O vínculo persistido tem evento de permissão com `correlationId`.
3. Atribuição de OS exige que o vínculo continue associado a operador ativo e credenciado; não permite atribuir a identidade desativada.
4. Em **Necessidades de serviço → Prontidão**, há lista owner-scoped de candidatos com logins pessoais ativos e profissionais da empresa, permitindo vincular sem esperar uma OS e sem pedir IDs arbitrários. Sem candidatos, o sistema orienta a regularizar a identidade/cadastro, sem simular dados.
5. A própria tela esclarece que cada controlador deve salvar, sob sua sessão individual, as duas regras financeiras no módulo Contabilidade. O endpoint de prontidão não é alterado para fabricar aprovação.

## Evidências esperadas / critérios de aceitação

- `quality`, `CISNE full-stack checks` com PostgreSQL descartável e `PostgreSQL-only gate` aprovados **no SHA do commit resultante**.
- Integração real em PostgreSQL descartável deve verificar owner vs admin, operador sem conta pessoal, replay exato, trilha auditável, vínculo e atribuição.
- Railway staging precisa executar o SHA exato, reportar `SUCCESS` e atender `/api/health/ready`. Os jobs verdes NÃO certificam sozinho a jornada humana.
- Dois owners reais com identidade pessoal distinta, um empregado ativo vinculado e com credencial individual, regras `invoice_billing` e `receivable_receipt` ativas para **cada** owner e aceite humano sob sessões separadas.
- Fluxo a homologar com evidências persistidas: Necessidade → aprovação → OS → planejamento → atribuição → execução → relatório → aceite → medição → faturamento → recebível → baixa contabilizada → conciliação.
- Fiscal permanece **manual**, sem integrações externas. Nunca alterar dados financeiros ou emitir documentos reais apenas para colorir o GO.

## Estado que a entrega NÃO presume

Se qualquer pré-condição acima falhar, prontidão permanece **NO-GO** e os indicadores zerados não comprovam a jornada. Este lote não executa criação de empregado real, cadastro de contas, emissão ou baixa. A configuração contábil é ato administrativo de cada controlador e requer contas legítimas.
