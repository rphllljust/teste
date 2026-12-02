# Homologação individual e isolamento de permissões — CISNE ERP Tier 1

Esta evidência complementa, e NÃO substitui, as transações ponta a ponta em banco de dados descartável.

A job manual `CISNE Tier1 — personal multi-role HML UAT` é obrigatória antes do aceite funcional. Não armazene credenciais no repositório, variáveis públicas ou logs: configurar somente GitHub Actions Secrets `CISNE_HML_TENANT_ID`, `CISNE_HML_OWNER_A_LOGIN`, `CISNE_HML_OWNER_A_PASSPHRASE`, `CISNE_HML_OWNER_B_LOGIN`, `CISNE_HML_OWNER_B_PASSPHRASE`, `CISNE_HML_EMPLOYEE_LOGIN` e `CISNE_HML_EMPLOYEE_PASSPHRASE`.

O teste bloqueia: modo `shared`, ausência de uma das três contas pessoais, identidades coincidentes, controlador sem papel `owner`, empregado sem papel `operator`, acesso do empregado ao GO executivo, empregado sem caixa de trabalho acessível ou exposição de valores confidenciais. O resultado não revela identificadores ou senhas.

A validação pública de Chromium é apenas smoke de navegação e ACL anônima. O check automático que passa sem segredo é `PARTIAL_PUBLIC_ONLY_OR_NO_DATABASE_FIXTURE`, nunca GO. A verificação do processo comercial→OS→compras→execução→medição→fatura→razão→banco exige operação com dados fictícios isolados e aceite humano explícito.

Nenhum modo pessoal será ativado automaticamente no Railway sem provisionamento prévio das contas e autorização operacional. Produção não muda nesta leva.
