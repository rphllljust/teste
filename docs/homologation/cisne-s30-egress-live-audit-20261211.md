# CISNE S30 — DOC-01: auditoria de egresso real Railway HML (10/12/2026)

**Escopo:** somente ambiente `cisne-superlote28-hml / homologation` do projeto Railway `d15a6a46-bd5c-43dd-9131-c2ebeb7c4cc1`. Consulta somente-leitura de DNS e flows; nenhum componente, variável, banco, schema ou produção alterado. Janela principal: **2026-12-10T00:00:00Z a 2026-12-11T00:41:30Z** (UTC). Janela histórica: **2026-12-05T00:00:00Z a 2026-12-11T00:41:30Z**.

**Fonte e reprodução:** Railway RailQL (fonte `dns` e `flows`), ambos com `stepSeconds=0` (agregação na janela) e `direction=egress` para flows. Queries usadas:
```text
dns rollup count by service,qname
flows{direction=egress} rollup count by service,peer_kind,peer
flows{direction=egress peer_kind=internet protocol=tcp dst_port=443} rollup count by service,dst_addr
flows{direction=egress peer_kind=internet protocol=tcp service=cisne-erp-hml} rollup count by src_port
flows{direction=egress peer_kind=internet protocol=icmp} rollup count by service,dst_addr
flows{direction=egress peer_kind=internet protocol=tcp service=nextcrm-web-hml} rollup count by src_port
flows{direction=egress peer_kind=internet protocol=tcp service=nextcrm-gateway-hml} rollup count by src_port
```
As consultas retornaram sem warning na janela principal, exceto consultas de alta cardinalidade (`dst_addr`+`dst_port` para todos os flows), que foram **reformuladas** para não omitir destinos. Uma query de flow classificada como `internet` não basta para concluir que a aplicação iniciou conexão externa: respostas do servidor a clientes também entram como `egress`.

## DNS observado na janela de ~24 horas

| Origem | Destino | Consultas | Classificação |
|---|---|---:|---|
| NextCRM Web | `postgres-17-f40df156.railway.internal` | 2.642 | PostgreSQL privado |
| Sync Worker | `nextcrm-gateway-hml.railway.internal` | 1.188 | HMAC gateway privado |
| Gateway | `nextcrm-web-hml.railway.internal` | 904 | NextCRM privado |
| Inngest/Jobs | `nextcrm-web-hml.railway.internal` | 642 | NextCRM privado |
| Sync Worker | `postgres.railway.internal` | 594 | PostgreSQL privado |
| ERP | `nextcrm-gateway-hml.railway.internal` | 394 | HMAC gateway privado |
| NextCRM Web | `nextcrm-jobs-hml.railway.internal` | 266 | Inngest privado |
| ERP | `postgres.railway.internal` | 112 | PostgreSQL privado |
| ERP | `nextcrm-minio-hml-homologation.up.railway.app` | 22 | MinIO HML público, origem estrita HTTPS |
| ERP | `api.github.com` | 16 | Gate fixo de SHA/CI, `scripts/staging-ci-release-gate.mjs` |
| NextCRM Web | `nextcrm-minio-hml.railway.internal` | 4 | MinIO privado |

**11 pares origem/destino DNS; nenhum nome estranho à topologia funcional nessa janela**. Em consulta `get_logs` do ERP, DNS retornou `153.52.255.58` para MinIO público e `172.182.252.137` para `api.github.com`; isso foi correlacionado com flows TCP/443 reais. Contagem DNS não equivale a contagem de chamadas HTTP, nem por si só valida lista exaustiva de egressos.

## Flows de rede (janela principal)

- **TCP/443 iniciado por ERP para destinos de Internet:** 19 amostras de flow para `153.52.255.58` (MinIO HML, resolução DNS confirmada), duas para `172.182.252.137` (`api.github.com`, DNS confirmado) e uma para `140.82.112.6` (IP publicamente associado ao GitHub, mas sem resolução DNS correlacionada na mesma janela; **não promover como comprovadamente autorizado apenas por associação**). O flow para `140.82.112.6` pertence ao deployment anterior `645df02c-3a07-44b1-8d5f-eb1ba0b577ff`, às 2026-12-10T19:53:42Z; o deployment ERP mais recente é `5ab25710-feae-4565-af59-ee59f90c44c9`.
- **NextCRM Web e Gateway:** nenhum flow TCP de Internet na agregação de TCP/443; os numerosos flows `peer_kind=internet` com `src_port=3000` ou `8080` e `dst_port` efêmero são tráfego de **resposta a conexões de entrada**, não prova de conexão de saída iniciada pela aplicação.
- **ICMP público contínuo não classificado:** os serviços NextCRM Gateway e NextCRM Web geraram flows para **`1.1.1.1`, `8.8.8.8`, `66.33.22.11`**, de forma regular. Foram observadas **2.947 amostras por IP do Gateway** e **2.421 por IP do NextCRM Web** (cada um dos três IPs). A associação a monitoramento/diagnóstico da plataforma é plausível, mas **não está provada** pelo stream, Caddyfile ou logs de aplicação. Os três destinos não aparecem no DNS porque ICMP por IP não exige resolução.
- ICMP **não equivale** a tráfego HTTP nem prova exfiltração, mas continua sendo tráfego de saída a ser classificado ou comprovadamente excluído do critério de allowlist. Nenhum processo foi alterado durante a investigação.

## Histórico de seis dias, para comparação

O levantamento DNS mais longo também encontrou `checkpoint.prisma.io` (NextCRM Web, último evento em **08/12 18:06 UTC**), `dl.min.io` (MinIO, último evento em **08/12 18:05 UTC**) e `inn.gs` (Jobs, último evento em **06/12 16:45 UTC**). Esses nomes **não apareceram no intervalo principal**, mas constam no histórico: não apagar nem extrapolar a ausência de DNS para ausência permanente de saída. Variáveis `CHECKPOINT_DISABLE` no NextCRM Web e `MINIO_UPDATE` no MinIO existem (valores **ocultos** ao conector); sua mera presença não demonstra qual configuração final foi aplicada.

No histórico, os flows TCP/443 de NextCRM Web e MinIO para IPs públicos são compatíveis temporalmente com as consultas Prisma e MinIO, mas **não houve correlação DNS-resposta-deployment completa para cada IP**. Não atestar destino exato sem essa prova.

## Testes de código e de serviço já concluídos

- Scanner de origem `test/cisne-s30-egress-policy-audit.mjs`: execução [48136240471](https://github.com/rphllljust/teste/actions/runs/48136240471) **SUCCESS**; analisou 270 arquivos e 166 candidatos de operações de rede, com **11/11 assertivas estáticas** sobre origens fixas, host, esquema e redirecionamento.
- Nova campanha de aceite HML no runtime imutável: [48681767865](https://github.com/rphllljust/teste/actions/runs/48681767865), seis suítes incluindo `egress` **SUCCESS**; sucesso da suíte de egress significa **somente as 11 verificações estáticas**, não o cumprimento de DOC-01.
- Fluxo MinIO real, URL SigV4, host externo e alterações de assinatura recusados: [48126549966](https://github.com/rphllljust/teste/actions/runs/48126549966). O E2E independente de duas empresas para ERP, NextCRM e MinIO passou em [48681767846](https://github.com/rphllljust/teste/actions/runs/48681767846); é evidência funcional/ACL, não prova universal de egresso.
- Railway homologation: **9/9 serviços SUCCESS** durante a investigação; nenhuma mudança em `stagedChanges` e nenhuma promoção à produção.

## Decisão DOC-01

**AUDITORIA EXECUTADA, COM RESSALVAS — DOC-01 continua sem aceite integral (NOT TESTED na matriz formal)**. Houve testes e captura de DNS, TCP e ICMP reais; não há evidência de destino HTTP externo indevido nas rotas exercitadas do **runtime atual**. Os dados não provam 100% de todas as saídas possíveis.

**Para fechar o critério original sem diminuir o rigor:**
1. **Atribuir ICMP** de `nextcrm-web-hml` e `nextcrm-gateway-hml` aos processos ou à instrumentação da Railway. Registrar isenção formal (se infraestrutura externa ao software) ou eliminar/restringir os destinos na HML; comprovar com nova captura.
2. **Matriz por transportador e por configuração** abrangendo todos os caminhos de clientes HTTP, Prisma, MinIO/S3, Inngest, e dependências em runtime, incluindo rotas condicionais e agendadas (não apenas as 166 ocorrências heurísticas). Registrar destinos permitidos e rejeição explícita de destinos não permitidos.
3. **Prova de aplicação da política** em runtime (deny-by-default ou controles por cliente/host e redirecionamento) e testes negativos contra destinos externos inesperados, sem enviar segredos nem causar efeito transacional. Correlacionar DNS + flows + deployment exato após exercitar jornadas autorizadas e trabalhos periódicos.
4. Atualizar o status da matriz dos 60 somente depois de anexar os resultados e demonstrar a condição de **100% dos destinos na allowlist**. O acesso externo do usuário ao ERP já foi confirmado e **não é** um teste a repetir neste DOC-01.

Esta documentação **não é um PASS fictício** nem autorização para produção.


## 11/12/2026 — reforço automatizado executado

**Commit testado:** [73976dbcd284](https://github.com/rphllljust/teste/commit/73976dbcd2843e005ec2b94d1078d8631fac109a). **CI de egresso:** [GitHub Actions 48684634533](https://github.com/rphllljust/teste/actions/runs/48684634533), `completed / success`. Passaram três etapas efetivas: (a) scanner estático de callsites e origens fixas, (b) testes de contrato que executam as bibliotecas de transporte ERP→NextCRM com URLs maliciosas, (c) upload do artefato de evidências. O novo teste `test/cisne-s30-egress-runtime-contract.test.mjs` cobre host substituído, userinfo, esquema HTTP/HTTPS incorreto, porta, caminho, query, fragmento, redirecionamentos e valida que `fetch` **não foi chamado antes da rejeição**. O cenário válido confere endpoint HMAC privado e `redirect:'error'`. Execução em `NODE_ENV=production` (com `RAILWAY_ENVIRONMENT_NAME=homologation`) evita a exceção de loopback disponível somente em testes.

O scanner `test/cisne-s30-egress-policy-audit.mjs` também passou a **falhar fechado quando contagem, operações ou digest de linhas candidatas mudam**: qualquer novo ponto HTTP/S3 capturado exige nova revisão e uma captura HML. Este controle vigia **as regiões fonte cobertas pelo scanner**; não equivale a bloqueio de rede do runtime, não captura dependências binárias nem todas as rotas indiretas.

### Limitação objetiva da plataforma e análise ICMP

Uma resposta publicada na comunidade da própria Railway, [“Confirm platform-enforced outbound network restrictions”](https://station.railway.com/questions/confirm-platform-enforced-outbound-netwo-c465a53f), esclarece que **IP de saída estático, logs DNS/flows e regras de borda de entrada não constituem uma allowlist de egresso deny-by-default aplicada pela plataforma**. Portanto não se pode marcar DOC-01 como aderente a uma *firewall policy global Railway* que não foi configurada nem está disponível nesta arquitetura. Para uma garantia universal — processos filhos, DNS, IPv4, IPv6 e endpoints de metadados — é necessário mecanismo de rede externo com enforcement verificável (e desenho/teste específico), ou redefinir formalmente um requisito de aceitação restrito aos transportes da aplicação **sem fingir equivalência**.

A comunidade Railway também identifica `66.33.22.11` como endereço usado em **diagnósticos de rede da Railway**, por exemplo [relato de rota no Railway Central Station](https://station.railway.com/questions/italy-traffic-consistently-routed-throug-0e5fdc39). Isso **torna plausível** que os ICMP periódicos registrados sejam sondas da plataforma, inclusive porque o mesmo trio de IPs aparece simultaneamente em um serviço Caddy e outro NextCRM, mas **não identifica o PID/processo emissor do tráfego nos deployments deste projeto**. Os três IPs continuam classificados como *pendentes de atribuição*, sem isenção automática.

**Decisão mantida:** testes de transporte HML aprovados; DOC-01 **não aprovado** na definição de 100% de todos os destinos e processos. Não houve alteração de runtime, Railway ou produção nesta etapa.
