# Biblioteca

Tela da empresa (`/admin/library`) e do técnico (`/dashboard/library`), no estilo de um drive. Redesenhada em 07/12/2026 (migração `0072`).

## O que tem

- **Pastas dentro de pastas**, cada uma com cor (8 opções, `lib/library/palette.ts`). Trilho à esquerda com a árvore, caminho (breadcrumb) em cima e as pastas desenhadas como pasta, com quem vê embaixo.
- **Enviar**: botão **Novo → Enviar arquivos** ou arrastar arquivos do computador para qualquer lugar da tela (a área toda vira destino; soltar sobre uma pasta envia para ela). Abre uma janela que pergunta a pasta, a categoria e quem vê antes de enviar; os envios sobem um por vez numa bandeja no canto (4,4 MB por arquivo, o limite de uma requisição na Vercel).
- **Cada arquivo para um técnico**: no envio, uma opção de quem vê que dá um técnico a cada arquivo, sugerido pelo nome do arquivo (`lib/library/match.ts`: primeiro nome, sobrenome para desempatar, QRA; empate ou nada = em branco, a pessoa escolhe). Feita para os holerites, vales e décimo do mês, um por técnico, num envio só.
- **Quem vê** (pasta ou arquivo): *Igual à pasta* (segue a pasta em que está; no início da biblioteca = toda a equipe), *Toda a equipe*, *Técnicos escolhidos* (vários) e *Só administradores*. Cada opção tem o seu "?".
- **Mover**: arrastar um cartão para uma pasta (no trilho, no caminho ou na grade) ou **Mover** no menu. Se mover muda quem vê o item, a janela de mover abre dizendo de quem para quem; se não muda, move na hora.
- **Categorias** com cor: botão **Categorias** (criar, mudar cor, renomear levando os arquivos, tirar deixando os arquivos sem categoria). Chips de categoria filtram a pasta aberta. Categorias já usadas pelos arquivos aparecem mesmo sem terem sido criadas (cor tirada do nome).
- **Ver como**: o admin escolhe um técnico e vê a biblioteca exatamente como ele (nada muda enquanto olha).
- **Abrir um arquivo**: prévia (imagem ou PDF) com detalhes ao lado (quem vê e de onde vem, categoria, pasta, data, tamanho) e setas para o anterior e o próximo; Baixar, Editar, Mover, Mover para a lixeira.
- **Lixeira**: pasta vai com o que tem dentro (mesmo instante); restaurar a pasta traz exatamente aquilo. Arquivo restaurado cuja pasta continua na lixeira volta para o início.
- Grade ou lista (lembrada no navegador), ordem por recentes ou nome, busca em tudo, **Recentes**. A pasta aberta fica no endereço (`?pasta=`), então o voltar do navegador funciona.
- O técnico vê a mesma tela sem as ações e sem "quem vê" (o nome dos colegas não vai para ele).

## Regras (onde moram)

- `lib/library/access.ts` (puro): `resolveAccess` (sobe pelas pastas até achar quem vê; pasta que sumiu = só administradores, nunca mais aberto), `viewFor` (o que um técnico recebe; um arquivo que ele vê dentro de uma pasta que ele não vê aparece na pasta visível mais próxima acima), `canMoveFolder` (sem ciclo), `mergeCategories`.
- `lib/library/store.ts`: banco (sempre por `organization_id`, sem `DELETE`), auditoria de mudança de quem vê, lixeira e restauração, categorias. `lib/library/route-kit.ts`: sessão, recurso `library` do plano, papel.
- API: `GET /api/library` (tudo o que a pessoa vê; `?trash=1` a lixeira, só admin), `POST /api/library/folders`, `PATCH|DELETE /api/library/folders/[id]` (`{ restore: true }` restaura), `POST|DELETE /api/library/categories`, `POST|GET|DELETE /api/documents`, `PATCH /api/documents/[id]`, `GET /api/documents/[id]/file` (confere quem vê a cada abertura).
- Banco: `library_folders`, `library_categories`, e em `library_documents` as colunas `folder_id` e `shared_with` (lista de técnicos). `technician_id` continua gravado como o primeiro da lista, para quem ainda lê a coluna antiga. Os documentos que existiam mantiveram exatamente quem os via (o técnico de cada individual virou a lista dele). Pastas e categorias entram no backup e na restauração.
- Interface: `components/library/` (`library-app.tsx` é a tela; `dialogs.tsx`, `upload.tsx`, `preview.tsx`, `access-picker.tsx`, `kit.tsx`; estilos em `library.css`, prefixo `lb-`).

## Testes

- `node scripts/test-library-access.cjs`: regras puras (quem vê, herança, pastas escondidas, ciclos, rótulos, categorias, palpite do técnico pelo nome).
- `node scripts/test-library-flow.cjs`: banco de desenvolvimento, empresas `zz-teste-biblioteca*` (só linhas, sem arquivo no Blob). Depois: `node scripts/purge-test-blobs.mjs --apply` e `node scripts/purge-test-orgs.mjs --apply`.
