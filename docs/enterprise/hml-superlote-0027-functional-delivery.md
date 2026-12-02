# CISNE — Superlote 0027: preparação de homologação real

Ambiente de destino: Railway genuine-renewal / staging / cisne-web-staging. Branch de trabalho: `feat/cisne-superlote-operacional-0025`. Base inicial: `a5b0a937`.

## Frentes implementadas

**Pessoas e serviço:** cadastro explícito de profissional no contexto autenticado por meio do endpoint original `POST /api/professionals`; depois, vinculação de operador com login pessoal a profissional ativo. Owner somente, com auditoria nativa e confirmação de condições reais. Prontidão, caixa do empregado e atribuição recusam agora o vínculo quando o profissional está inativo.

**Contabilidade:** painel de cadastro explícito de contas reais, sem quaisquer presets artificiais; configuração de regra de faturamento e baixa por controlador com controle de versão, hash do comando, idempotência e segregação pelo ator autenticado, reutilizando as APIs existentes. Não emite faturas, não cria receitas, não liquida ou concilia automaticamente. Ambos os controladores precisam confirmar sob sessões separadas.

**Necessidades:** POST de criação real retorna o ID e abre o dossiê recém-criado; GET paginado de necessidades com filtro no PostgreSQL e total real, sem truncamento de 200 registros silencioso; a rota sem parâmetros preserva o contrato legado. Seleção direta permanece possível mesmo que o registro não esteja na página de pesquisa.

**Operação:** OS liberada só pode ser atribuída a operador pessoal elegível, escolhido por login habilitado e vínculo profissional válido. A caixa do controlador informa que ordens não aparecem sob a identidade owner; a execução requer a própria conta operator. Os indicadores zero mostram ausência de cadastros, nunca suposta prova de fluxo.

**Integridade e evidência:** relatório financeiro mantém limite explícito de amostra, agora calculado pela contagem de necessidades não rejeitadas. Em erro de consulta, o painel não mantém números antigos como se fossem atuais.

## Aceite técnico obrigatório

- Quality incluindo lint, testes de contrato e build, no SHA integrado final.
- PostgreSQL-only e full-stack PG16/PG18 no mesmo SHA; integração descarta credenciais e bases entre runs.
- Testar negação de operador sem credencial, profissional inativo, papéis e tenants não autorizados, idempotência, versionamento contábil, paginação e auditoria.
- Deploy SUCCESS em staging exatamente no SHA validado, healthcheck e sessão real. Produção intocada.

## Pendências humanas não automatizáveis sem fabricar registros

A empresa precisa registrar um profissional real e vinculá-lo ao operador atual; cada controlador deve cadastrar/selecionar suas próprias contas legítimas e aprovar suas regras financeiras. Necessidades de cliente, contratos, PO, materiais, execuções, medições, faturas, baixas e conciliação devem representar operações legítimas, nunca registros fictícios no banco da empresa. Fiscal manual, sem transmissão externa. Enquanto faltarem essas evidências, a plataforma permanece NO-GO funcional apesar de checks técnicos verdes.
