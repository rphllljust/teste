# HML — Contadores financeiros empresariais e isolamento de contexto da OS

Os contadores de faturas sem diário, baixas sem diário e recebimentos sem
conciliação somavam somente 200 necessidades priorizadas. Agora a consulta
agrega todas as necessidades não rejeitadas da empresa, no mesmo snapshot
REPEATABLE READ READ ONLY. A fila de atuação continua intencionalmente
limitada a 200 necessidades/50 cartões, claramente marcada como amostra.

A regressão real com PostgreSQL insere 205 necessidades urgentes fictícias
após uma baixa bancária não conciliada e exige que o contador global encontre
a lacuna ausente da amostra. A interface da auditoria é remontada sempre
que o usuário seleciona outra OS; dados e cursores anteriores não persistem.

Estas mudanças não homologam o fluxo integral: UAT por três contas,
backups periódicos e restauração continuam requisitos independentes.

**Cronologia da auditoria:** os registros históricos de eventos de OS e de medição usam campos textuais com formatos ISO ou SQL. A paginação agora ordena como `timestamptz` e expõe cursores UTC canônicos, inclusive entre fontes distintas. Teste real com 23 eventos verifica três páginas e rejeita acesso de outro ator.
