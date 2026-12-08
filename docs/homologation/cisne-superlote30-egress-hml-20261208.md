# Superlote 30 — inventário de DNS e destinos de saída na Railway HML

**Data:** 08/12/2026 UTC. **Ambiente:** Railway `cisne-superlote28-hml/homologation`.
**Deployment observado:** `4ee12a94b7fff549c2c6121558ebf4ac91736f4d`, publicado nos seis serviços de aplicação.
**Janela inspecionada:** de 2026-12-08T18:41:50Z em diante; até 500 entradas DNS mais recentes por serviço, provenientes do stream DNS real da Railway.
**Método:** agrupamento por nome de domínio de consultas retornadas pelos streams DNS de cada serviço; os logs de DNS não demonstram, sozinhos, conexão estabelecida, exfiltração, ausência de rotas não exercitadas ou correção de ACL.

| Serviço | Destino DNS observado | Consultas |
|---|---|---:|
| ERP | `postgres.railway.internal` | 2 |
| ERP | `api.github.com` | 2 |
| Worker de sincronização | `nextcrm-gateway-hml.railway.internal` | 12 |
| Worker de sincronização | `postgres.railway.internal` | 6 |
| NextCRM Web | `postgres-17-f40df156.railway.internal` | 12 |
| NextCRM Web | `nextcrm-jobs-hml.railway.internal` | 14 |
| Gateway HMAC | `nextcrm-web-hml.railway.internal` | 6 |
| Inngest | `nextcrm-web-hml.railway.internal` | 8 |
| MinIO | Nenhuma consulta DNS na amostra pós-deploy | 0 |
| **Total** | **62 consultas na amostra** | **62** |

## Correspondência com configuração e controles de código

- O destino `api.github.com` do ERP tem finalidade documentada e código de origem em [`scripts/staging-ci-release-gate.mjs`](../../scripts/staging-ci-release-gate.mjs): `CISNE_GITHUB_API` fixa o repositório e a verificação de SHA e workflows do PR. Não é um destino de dados de cliente e não é fornecido pela requisição HTTP.
- A ponte ERP→NextCRM é fixa no domínio `nextcrm-gateway-hml.railway.internal:8080` pela [configuração da integração](../../lib/integrations/nextcrm/config.ts) e pelo [Caddyfile HML](../../integrations/nextcrm-hml-bridge-gateway/Caddyfile). O Caddyfile só roteia caminhos internos assinados e responde 404 a demais caminhos.
- O download MinIO usa origem pública HML, bucket e chave de objeto vinculados a allowlist no [ticket privado](../../lib/integrations/nextcrm/nextcrm-private-file-ticket.ts) e no [auditor HML](../../app/api/orders/%5Bid%5D/documents/%5BlinkId%5D/ticket-audit/route.ts). A prova [48126549966](https://github.com/rphllljust/teste/actions/runs/48126549966) rejeitou destino externo, assinatura alterada e URL com parâmetro duplicado; a expiração real foi confirmada no MinIO.
- As variáveis de ambiente `CHECKPOINT_DISABLE` (NextCRM Prisma) e `MINIO_UPDATE` (MinIO) constam no conjunto de nomes da Railway após publicação. O conector oculta os valores; a alteração HML foi aplicada no patch da versão anterior. Nesta amostra não houve consultas a `checkpoint.prisma.io` ou `dl.min.io`, que haviam sido vistas em execuções anteriores.
- Nenhuma consulta DNS observada foi originada de host dinâmico fornecido por usuário. O hostname `postgres-17-f40df156.railway.internal` é o PostgreSQL privado do NextCRM; não representa serviço público externo.

## Aceite de DOC-01

**Resultado atual: PROVA PARCIAL — DOC-01 continua NOT TESTED.** Foram identificados e justificados todos os destinos efetivamente presentes nas 62 observações e exercitados casos negativos de destino HTTP e MinIO. Ainda faltam: inspeção transversal de todos os caminhos com cliente HTTP/S3 no código versionado e dependências; testes negativos contra todas as origens configuráveis e todos os fluxos de upload/integração; cobertura temporal e de jobs futuros para excluir novos destinos de saída. Esta amostra não permite afirmar “100% dos destinos” nem elevar automaticamente o critério a PASS.

**Correção de disponibilidade:** o primeiro deploy do SHA `4ee12a94` tentou iniciar antes do fim dos gates e falhou fechado com `NO_GO:S28_RELEASE_CI_NOT_APPROVED`. Após os 9/9 gates serem SUCCESS, o mesmo build foi reexecutado na HML, registrou `CISNE_STAGING_RELEASE_GATE_APPROVED` e o ERP ficou SUCCESS. Não houve afrouxamento do gate, merge, produção, banco ou volumes modificados.
