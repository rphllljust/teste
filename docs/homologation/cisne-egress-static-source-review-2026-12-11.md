# HML DOC-01 — revisão manual da alteração no inventário estático de chamadas

**Resultado:** revisão estática concluída; **DOC-01 de ambiente permanece NÃO HOMOLOGADO** sem evidência runtime de políticas e destinos externos.

**Corte anterior:** c9791d7 (snapshot estático com 273 arquivos, 168 callsites, 143 `new URL()`).  
**SHA HML publicado:** `40df1ee62eeaad3cdb2ff6e3263b32c15ad0a122`.  
**Run GitHub HML que falhou:** [48849412756](https://github.com/rphllljust/teste/actions/runs/48849412756), job 150210505230.  
**Artefato imutável de evidência:** `cisne-s30-egress-source-inventory`, ID 16556988177, `evidence.json`.

## Diff manual revisado

A comparação `c9791d7...40df1ee62` revelou somente **um** candidato adicional de rede nas origens escaneadas, com esta linha:

```js
const styles=readFileSync(new URL('../../../app/globals.css',import.meta.url),'utf8');
```

Origem: `lib/integrations/nextcrm/native-crm-ui.test.mjs`. O endereço é **file:// relativo ao módulo**, usado para ler uma folha de estilos local num teste de contrato; nenhuma requisição HTTP(S), WebSocket ou S3 é executada nessa linha.

O inventário `test/cisne-s30-egress-policy-audit.mjs` conta `new URL()` propositalmente como candidato, inclusive operações locais de parsing. O teste **deve continuar sensível** a qualquer nova linha: não removemos `new URL` do scanner, não ignoramos a pasta do teste e não enfraquecemos nenhuma guarda.

O artefato do runner para `40df1ee62` mostrou 273 arquivos, 169 calls, contagens `fetch=23,send=5,urlConstruction=144,other=0`, **11/11** guardas de origem/redirecionamento aprovadas e digest sha256 `f9133ea3872281631d096c9fb2f91151379e874f0acb456d2977f2f4cd28deb1`.

## Ajuste no candidato consolidado

Na branch de integração a partir de `cbacec8e` há somente dois novos itens do manifesto de migrações no topo de `scripts/migrate-postgres.mjs` (`0059` e `0060`). Seus três usos de `new URL()` para leitura local de SQL passam das linhas **122,128,134** para **124,130,136**, sem alteração do conteúdo das três linhas. O script inclui números de linha no digest para detectar qualquer alteração de chamada.

A recomputação do SHA-256 por `JSON.stringify({assertions,calls})` no artefato original reproduziu exatamente seu digest; após deslocar somente as três linhas comprovadas `+2` a previsão para a árvore candidata é:

```
files: 273
candidates: 169
operations: { fetch: 23, send: 5, urlConstruction: 144, other: 0 }
guards: 11/11
digest: 7376483f826a7b6c2e40d269f5a11274db7ba39ccf358d070e68e235bf293fea
```

**Prova definitiva pendente:** executar o scanner no SHA novo da integração; ele deve continuar abortando se os valores ou o digest divergirem. Uma eventual divergência posterior exige nova revisão, não substituição mecânica do hash.

## O que não foi validado

- Captura de conexões egress reais do ERP/NextCRM em Railway HML.
- Políticas runtime allowlist com falhas negativas de domínio/IP/redirect.
- Evidência de que todos os endpoints realmente disponíveis foram varridos.
- Resultados dos testes assinados HML de documentos e sync, hoje reprovados.

Esta revisão mantém a lógica **fail-closed** e não altera NextCRM, configurações de rede, credenciais, backend transacional, interface ou produção.
