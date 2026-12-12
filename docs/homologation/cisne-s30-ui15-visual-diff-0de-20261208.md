# CISNE S30 — Regressão visual preliminar HML (UI-15)

**Fonte anterior:** [CI 48142292496](https://github.com/rphllljust/teste/actions/runs/48142292496) / [capturas 16205712124](https://github.com/rphllljust/teste/actions/runs/48142292496/artifacts/16205712124), runtime `4ee12a94b7fff549c2c6121558ebf4ac91736f4d`.

**Fonte publicada:** [CI 48168944130](https://github.com/rphllljust/teste/actions/runs/48168944130) / [capturas 16222170832](https://github.com/rphllljust/teste/actions/runs/48168944130/artifacts/16222170832), runtime `0de967c2c3e86305675245ef4df991aedcd1bff7`.

**Ensaio:** nove capturas Playwright reais (CRM e Vendas, Contratos, Ordens de serviço; 1440×900, 1024×768 e 768×1024); estado de carregamento vetado e cabeçalho real do módulo exigido. Execução publicada **PASS no ato de captura**, não em aprovação pixel-a-pixel.

Comparação própria de pixels RGB: diferença quando algum canal varia mais de 10 unidades (0–255). *O limiar não é critério de aprovação contratual; é um diagnóstico de alterações visuais*. Os arquivos são páginas inteiras; diferenças podem ser originadas por dados HML criados durante testes.

| Viewport | Módulo | Área alterada (>10 RGB) | Observação |
|---|---|---:|---|
| 1440×900 | CRM e Vendas | 0,00% | Captura idêntica |
| 1440×900 | Contratos | 6,45% | Conteúdo variou |
| 1440×900 | Ordens de serviço | 16,97% | Conteúdo variou |
| 1024×768 | CRM e Vendas | 0,03% | Diferença marginal |
| 1024×768 | Contratos | N/A | Altura total passou de 803px para 768px; requer inspeção |
| 1024×768 | Ordens de serviço | 15,90% | Conteúdo variou |
| 768×1024 | CRM e Vendas | 0,00% | Captura idêntica |
| 768×1024 | Contratos | 0,00% | Captura idêntica |
| 768×1024 | Ordens de serviço | 17,26% | Conteúdo variou |

**Região superior** (0–120px, mesma largura das capturas): diferença 0–1,023%. **Coluna lateral** (x=0–230px, y=120–600px): diferença 0–0,221%. Essas medições corroboram que a estrutura do shell empresarial permaneceu praticamente inalterada; **não comprovam** que as alterações de conteúdo são aceitáveis.

**Pendência de aceite:** design owner precisa aprovar a baseline canônica por módulo e viewport; posteriormente deve haver comparação repetível contra essa baseline com máscaras apenas para dados comprovadamente dinâmicos, inspeção de acessibilidade, altura/scroll, contraste e eventuais alterações. O novo workflow de 6 frentes inclui captura, mas **UI-15 permanece NOT TESTED** no critério original "nenhuma diferença visual não aprovada". Não converter sucesso de captura em aprovação de aparência.

Nenhuma alteração CSS/frontend, schema, autenticação ou regra transacional foi executada para produzir esses números.
