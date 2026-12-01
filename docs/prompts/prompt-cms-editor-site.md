# Prompt: editor visual do site (CMS) do NextRotta

> Para outra IA que vai construir um editor visual de site igual (neste projeto ou em outro). Leia os arquivos indicados antes de escrever código: eles são a referência, este texto só explica como as peças se encaixam.

---

## O que você vai construir

Um editor visual do site de marketing, no painel do dono da plataforma (`/plataforma/site`). Visual em três colunas:

- **Esquerda:** "Estrutura da página": o cabeçalho (compartilhado por todo o site) e a lista de seções da página (Capa principal, Benefícios, Assistente de IA, Funcionalidades, Como funciona, Atualizações, Segurança, Planos e preços, Depoimentos…). Cada seção tem um olho (ocultar), alça de arrastar, subir/descer e arquivar. Na barra de ícones: seções, adicionar componente, tema (cores/fontes/formas), histórico de versões, lixeira (seções arquivadas) e configurações globais.
- **Centro (canvas):** o site **de verdade**, renderizado pelos mesmos componentes do site público, dentro de um iframe com largura real (1280 px no desktop, 390 px no celular) e zoom. Clicar numa seção a seleciona (contorno azul + etiqueta com o nome e um "+" para inserir seção depois dela). Seções também podem ser arrastadas no canvas.
- **Direita (propriedades):** o que está selecionado: nome na árvore, conteúdo (título, texto, botão, itens da lista), cores da seção, alinhamento, espaçamento, largura; botões Duplicar, Ocultar e Arquivar.
- **Barra do topo:** voltar, estado ("Salvo" / alterações não salvas), seletor de página (Página inicial, Planos, Contato, Sob medida, Novidades, Termos, Privacidade), desktop/celular, desfazer/refazer, Prévia, Salvar rascunho e Publicar.

Regras de produto que valem para o editor:

- **Rascunho e publicado são separados.** Salvar rascunho não muda o site público. Publicar grava o documento inteiro.
- **Nunca excluir de verdade:** seção sai pelo "arquivar" (vai para a lixeira, restaurável) ou "ocultar". Restaurar uma versão antiga só a carrega no editor como rascunho; nada é publicado sozinho.
- **Nunca inventar conteúdo** (depoimentos, números de clientes, dados de empresa). Campo vazio não aparece no site.

---

## Arquivos para ler (nesta ordem)

Raiz do projeto: `C:\Users\iluuc\Documents\sistema-operacional`

### 1. Visão geral e contrato
- `C:\Users\iluuc\Documents\sistema-operacional\components\platform\cms\README.md` — resumo do editor, contrato da API e como verificar. **Comece por aqui.**

### 2. Modelo de dados (o "documento" do site)
- `C:\Users\iluuc\Documents\sistema-operacional\lib\site\content.ts` — tipos compartilhados (`SiteContent`, `SiteItem`, `SectionType`, `ThemeSection`, `SiteTheme`, `SiteDesign`, `SiteDocument`, `SiteVersion`) e os **valores padrão** do site (`siteContent`), usados quando nada foi publicado.
- `C:\Users\iluuc\Documents\sistema-operacional\components\site\theme.ts` — o lado "design" do documento: `DEFAULT_THEME`, `SECTION_CATALOG` (todas as seções e componentes que podem ser inseridos), `createSection`, `designFor` (converte conteúdo antigo sem `design` na lista padrão de seções), `normalizeDocument`, `CONTENT_BINDINGS`/`LIST_BINDINGS` + `contentForSection` (como os campos de uma seção sobrescrevem os textos globais), `themeStyle` (tema → variáveis CSS `--site-*`), `safeLink`/`validImage`.
- `C:\Users\iluuc\Documents\sistema-operacional\db\migrations\0007_platform_sections.sql` — procure `CREATE TABLE site_content`: **uma linha só** (`id BOOLEAN PRIMARY KEY DEFAULT TRUE CHECK (id)`), com `draft JSONB`, `published JSONB`, `draft_updated_at`, `published_at`, `published_by`.

### 3. Back-end (persistência)
- `C:\Users\iluuc\Documents\sistema-operacional\lib\site\store.ts` — o coração do servidor: validação com zod (`designSchema`, URLs seguras, cores hex), `withDefaults`, `getPublishedSiteContent` (site público; se o banco falhar, cai nos padrões do código), `getSiteEditorState`, `saveSiteDraft`, `publishSite`, `persist` (histórico + concorrência), auditoria.
- `C:\Users\iluuc\Documents\sistema-operacional\app\api\platform\site\route.ts` — `GET` (estado do editor), `PUT` (salvar rascunho), `POST` (publicar), todos só para o dono (`withPlatformOwner`).

### 4. Renderização compartilhada (site público = canvas do editor)
- `C:\Users\iluuc\Documents\sistema-operacional\components\site\page-renderer.tsx` — `ThemePage`: percorre `design.sections` (pula arquivadas/ocultas), aplica cor/alinhamento/espaçamento por seção e, **quando recebe `editor: CanvasControls`**, liga seleção, teclado, arrastar e soltar e a etiqueta azul com "+". `CustomSection` desenha os componentes livres (texto, imagem, banner, texto+imagem, espaçamento). Cada seção sai com `data-section-id`.
- `C:\Users\iluuc\Documents\sistema-operacional\components\site\site.tsx` — o site público: `SiteShell` (cabeçalho/rodapé), `HomeContent` (chama `ThemePage` com `BuiltinHomeSection` para as seções prontas), `Pricing`, `Faq`, `MarketingContact`, `MarketingNews`. Arquivo grande (~1,5 mil linhas): use busca, não leia inteiro.
- `C:\Users\iluuc\Documents\sistema-operacional\components\site\theme.css` — estilos do `nr-theme-*` e do modo edição (`.is-editing`, `.selected`, `.drop-target`).
- `C:\Users\iluuc\Documents\sistema-operacional\app\site\layout.tsx` — o site público lê o publicado a cada requisição (`dynamic = 'force-dynamic'`) e gera o SEO a partir dele.

### 5. O editor (front-end)
- `C:\Users\iluuc\Documents\sistema-operacional\components\platform\site-editor.tsx` — só reexporta `VisualSiteEditor` como `SiteEditor` (é o que o roteador do painel monta, `components\platform\router.tsx`).
- `C:\Users\iluuc\Documents\sistema-operacional\components\platform\cms\editor.tsx` — tela inteira: carregamento, seleção, árvore com arrastar, biblioteca de componentes, salvar/publicar, versões, recuperação local, lixeira, aviso ao sair com alterações.
- `C:\Users\iluuc\Documents\sistema-operacional\components\platform\cms\canvas.tsx` — o iframe do canvas.
- `C:\Users\iluuc\Documents\sistema-operacional\components\platform\cms\inspector.tsx` — painel da direita: `ThemeInspector` (tema global), `GlobalInspector` (cabeçalho, rodapé, contato, SEO, textos legais), `SectionInspector` (seção selecionada), `ColorField`.
- `C:\Users\iluuc\Documents\sistema-operacional\components\platform\cms\history.ts` — `useDocumentHistory`: desfazer/refazer.
- `C:\Users\iluuc\Documents\sistema-operacional\components\platform\cms\editor.css` — estilos do editor (prefixo `cms-`).

### 6. Testes
- `C:\Users\iluuc\Documents\sistema-operacional\components\platform\cms\persistence.test.mjs` — roda o `store.ts` **real**, transpilado com `typescript`, com o `sql` trocado por um banco em memória. Cobre validação, rascunho × publicado, histórico, restauração, retenção, conteúdo antigo e conflito concorrente. `node --test components/platform/cms/persistence.test.mjs`.
- `C:\Users\iluuc\Documents\sistema-operacional\components\platform\cms\validate.mjs` — teste no Chrome real via CDP (porta 9223) contra um `next dev` isolado (porta 3100), com todas as chamadas de API interceptadas e respondidas por um estado em memória. Cobre canvas, edição ao vivo, desfazer/refazer, cores, inserir, duplicar, arquivar, restaurar, arrastar, corpo enviado ao salvar e celular. Gera capturas `editor-*.png`.

### Contexto do projeto (opcional)
- `C:\Users\iluuc\Documents\sistema-operacional\CLAUDE.md` — regras gerais (exclusão lógica, auditoria, verificação com `npx tsc --noEmit`).
- `C:\Users\iluuc\Documents\sistema-operacional\docs\saas\estado-atual.md` — busque "Site de marketing sem mocks" e "Home com ilustrações animadas".

---

## Como funciona (as decisões que importam)

### 1. Um documento JSON só, com conteúdo + design
O site inteiro é **um documento** (`SiteDocument`):

- **Conteúdo** (`SiteContent`): textos soltos (`title`, `subtitle`, `aiTitle`, `whatsapp`, `email`, `seoTitle`, `terms`…) e listas (`benefits`, `steps`, `security`, `testimonials`, `faq`, cada item `{ id, title, text, image?, visible? }`).
- **Design** (`design`, opcional):
  ```ts
  design: {
    schemaVersion: 1,
    theme: { primary, background, text, muted, surface, accent, font, radius, buttonRadius },
    sections: [{ id, type, name, hidden, archived, settings }],
    header?: { ctaLabel, ctaHref },
    footer?: { tagline, signature },
  }
  ```
- `settings` de uma seção: `title`, `text`, `eyebrow`, `image`, `alt`, `buttonLabel`, `buttonHref`, `background`, `color`, `align`, `padding`, `width`, `imageFit`, `height`, `items`.

A ordem das seções no array **é** a ordem na página. Reordenar = mover no array.

### 2. Seções prontas × componentes livres
`SECTION_CATALOG` tem duas categorias:
- **Página** (`hero`, `benefits`, `ai`, `features`, `steps`, `updates`, `security`, `pricing`, `testimonials`, `faq`, `cta`): seções do produto, desenhadas por componentes próprios (`BuiltinHomeSection`). Os textos delas vêm do conteúdo global; se a seção tiver `settings.title`/`text`/`buttonLabel`/`items`, eles sobrescrevem o global **só nela** (`CONTENT_BINDINGS`, `LIST_BINDINGS`, `contentForSection`). Assim, duplicar uma seção e editar a cópia não muda a original.
- **Componentes** (`text`, `image`, `banner`, `cards`, `spacer`): blocos genéricos desenhados por `CustomSection` só a partir de `settings`.

### 3. Compatibilidade com conteúdo antigo
- `withDefaults` (servidor): conteúdo salvo **por cima** dos padrões do código, então um campo criado depois nunca sai vazio.
- `designFor` (cliente e servidor): documento sem `design` vira a lista padrão de seções com o tema padrão, sem mexer no conteúdo.
- Cliente antigo que só manda textos (sem `design`) não apaga o tema já salvo: `persist` reaproveita o `design` existente.

### 4. Mesma renderização no site e no editor
O canvas **não é uma imitação**: usa `SiteShell` + `HomeContent` + `ThemePage`, os mesmos do site público. A única diferença é a prop `editor: CanvasControls` (`selected`, `select`, `dragStart`, `drop`, `add`). Sem ela, o `ThemePage` é o site normal; com ela, ganha seleção, arrastar e a etiqueta com "+". Isso garante que o que o dono vê é o que vai ao ar.

### 5. O canvas num iframe (largura real, CSS isolado)
`canvas.tsx`:
- Cria um iframe com `srcDoc` que **copia todos os `<link rel="stylesheet">` da página do painel** e a classe do `body` (fontes), com uma `div#canvas-root`.
- No `onLoad`, pega o `#canvas-root` e renderiza o site lá dentro com `createPortal` (o React continua sendo o do editor, então o estado é compartilhado sem `postMessage`).
- Largura fixa 1280/390; o zoom é só `transform: scale()` com `transformOrigin: top left`, e o contêiner externo tem a largura × escala. Assim as media queries do site respondem à largura real, não à da coluna do meio.
- `onClickCapture` impede links de navegar e `onSubmitCapture` impede formulários de enviar. Clique no cabeçalho/rodapé seleciona `@header`/`@footer` (ids "globais" começam com `@`; também `@terms`, `@privacy`).
- Ao mudar a seleção, rola a seção (`[data-section-id]`) para a vista.

### 6. Desfazer/refazer
`useDocumentHistory` guarda cópias inteiras do documento (pilhas `previous`/`next`, até 60). `change(mutate, group)` clona, aplica e só empilha se mudou; alterações seguidas do **mesmo grupo** em menos de 900 ms (digitar num campo) viram um passo só. `acceptSaved` troca o documento pelo que o servidor devolveu só se nada mudou enquanto salvava.

### 7. Três camadas de "guardar"
1. **Recuperação local** (`localStorage`, chave `nextrotta-cms-recovery-v1`): 600 ms depois de cada alteração não salva, guarda `{ content, base: draftUpdatedAt }`. Ao abrir, só oferece recuperar se `base` bate com o rascunho atual do servidor (senão o rascunho mudou em outro lugar e a cópia local está velha). Apagada ao salvar.
2. **Rascunho** (`PUT /api/platform/site`): grava `draft`; o site público não muda.
3. **Publicado** (`POST /api/platform/site`): grava `draft` e `published` juntos.

Mais: `beforeunload` avisa se houver alteração não salva.

### 8. Histórico de versões sem migração
As últimas **30 versões** ficam dentro do próprio JSONB do rascunho, na chave `_cmsVersions` (`{ id, label, createdAt, kind: 'draft'|'published', content }`). É do servidor: `withDefaults` a remove ao ler, então nunca chega ao site público nem volta no documento do editor (vai à parte em `versions`). Ao publicar, se a versão publicada anterior não estiver no histórico, ela entra como "Site anterior", para o site que estava no ar continuar restaurável mesmo depois de muitos rascunhos.

### 9. Concorrência e limites no servidor
- `persist` lê a linha, monta o novo `draft` (+ histórico) e faz um `UPDATE ... WHERE draft IS NOT DISTINCT FROM <lido> AND published IS NOT DISTINCT FROM <lido>`. Se outra sessão gravou no meio, o `UPDATE` não pega linha: tenta de novo (3 vezes) e depois responde **409** com uma mensagem dizendo que as alterações continuam no editor.
- Documento maior que 500 KB é recusado.
- zod valida o `design` inteiro: cores `#rrggbb`, `font` em uma lista, raios 0–32, padding 0–160, ids de seção únicos, até 200 seções e 200 itens. Links só `https://`, caminho do site (`/...`, sem `//`), `mailto:` ou `#âncora`; imagens só `https://` ou caminho do site (bloqueia `javascript:` e afins). No cliente, `safeLink` cai em `/contato` se o link for inválido.
- Campos obrigatórios (título, subtítulo, botões, razão social, SEO), e-mail e CNPJ validados com mensagem em português.
- Cada salvamento e publicação gera **auditoria** (`site.draft_saved`, `site.published` com a lista de campos que mudaram).

### 10. Site público
`app/site/layout.tsx` lê `getPublishedSiteContent()` a cada requisição e passa ao `SiteShell` (que o coloca num contexto React lido por `useSiteContent`). Se o banco falhar, o site abre com os padrões do código em vez de quebrar.

---

## Se for reproduzir em outro projeto

1. Tabela de uma linha com `draft`/`published` JSONB (ou equivalente). Sem `DELETE`.
2. Tipos do documento + padrões no código (`content.ts`) e o lado design (`theme.ts`) com catálogo de seções, `designFor` e bindings.
3. `store.ts`: validação, `withDefaults`, salvar, publicar, histórico em `_cmsVersions`, `UPDATE` condicional com repetição, auditoria. Escreva o teste em memória (`persistence.test.mjs`) **antes** da tela.
4. Rota `GET`/`PUT`/`POST` protegida para o dono.
5. Refatore o site público para renderizar a partir de `design.sections` com um único renderizador (`ThemePage`) que aceita `editor?`. Confira que o site sem `design` continua igual ao de antes.
6. Editor: histórico, canvas em iframe + portal, árvore, inspetor, biblioteca, versões, lixeira, recuperação local.
7. Verifique no Chrome real (desktop e celular) com a API interceptada, como o `validate.mjs`, e rode o checador de tipos.

## Armadilhas

- **Não** faça o canvas com componentes "de prévia" separados: eles se afastam do site real. Reaproveite os do site.
- **Não** renderize o canvas direto na coluna do meio: as media queries olhariam a largura da janela do painel. Use o iframe com largura fixa + `scale`.
- Copie as folhas de estilo para o iframe **depois** que a página do painel carregou (o `useEffect` do `canvas.tsx`); em dev o Next injeta CSS dinamicamente.
- Metadados do servidor (histórico) nunca podem ser aceitos do corpo da requisição nem ir ao site público.
- Ao salvar, compare o que foi enviado com o documento atual antes de substituir pelo que o servidor devolveu, senão o que a pessoa digitou durante o salvamento some.
- Textos legais com versão (Termos, Privacidade, DPA) não devem ser editáveis livremente se as empresas aceitam uma versão específica: aqui eles vêm de `lib/legal` e o editor só cuida dos dados da empresa.
