# VPS: worker, agente e manutenção

A VPS (Oracle, Ubuntu ARM `aarch64`, 2 núcleos, 12 GB sem swap, 45 GB de disco, host em UTC) é
**compartilhada** com o sistema original do cliente (Central Operacional, em produção) e com outro
sistema em `/opt/prumo`. Tudo o que o NextRotta põe lá tem nome, porta, rota e selo próprios.

## O que roda lá

| Container | Dono | Porta (só 127.0.0.1) | Rota no Caddy |
|---|---|---|---|
| `porto-worker` (+ `porto-worker-<sha7>` parado) | **Produção** — nunca parar, reiniciar, remover ou recriar | 8090 | `/porto-worker/*` |
| `evolution-api`, `evolution-postgres`, `evolution-redis` | **Compartilhado** (WhatsApp de todos) | 8080 | resto do site |
| `nextrotta-worker` | NextRotta | 8091 | `/nextrotta-worker/*` |
| `nextrotta-vps-agent` | NextRotta | 8092 | `/nextrotta-vps-agent/*` |

Todo container e imagem do NextRotta leva o label `com.nextrotta.owner=nextrotta`. O agente classifica
cada container por esse label/nome (`ownerOf` em `vps-agent/server.mjs`) e só deixa o dono agir no
que é do NextRotta. A produção é só leitura. O compartilhado só reinicia com confirmação explícita,
porque derruba o WhatsApp de todos por alguns segundos.

## Agente da VPS (`vps-agent/`)

Node puro, sem dependências. Fala com o Docker pelo socket e lê `/proc` e o disco do host por um bind
mount somente leitura. **O socket do Docker equivale a root**, por isso o agente não executa comando
arbitrário: só a lista fechada abaixo, com segredo próprio (`VPS_AGENT_SECRET`, comparado com
`timingSafeEqual`).

| Método | Rota | O que faz |
|---|---|---|
| GET | `/health` | vivo |
| GET | `/host` | CPU (uso, núcleos, load), RAM, disco, rede, uptime, SO |
| GET | `/containers` | nome, dono, estado, imagem, reinícios, política, portas, tamanho, CPU, RAM, limite, tamanho do log |
| GET | `/containers/:nome/logs?tail=200` | últimas linhas (só leitura, qualquer dono) |
| GET | `/images` | tags, tamanho, idade, quem usa, dono |
| GET | `/disk` | `docker system df`, pastas conhecidas e o log da limpeza antiga |
| POST | `/cleanup?dryRun=1` | prévia: o que sairia e quanto libera |
| POST | `/cleanup` | executa e devolve o que removeu |
| POST | `/containers/:nome/restart` | só NextRotta; compartilhado com `?confirm=evolution`; produção e desconhecidos: 403 |

### Regras da limpeza (as mesmas do `vps-cleanup.sh` que ela substitui, mais as do NextRotta)

1. Containers `porto-worker-<sha7>` parados: fica só o mais novo (é o "voltar atrás" da produção).
2. Imagens `porto-worker:*` que nenhum container usa e com mais de 1 dia, **exceto**
   `porto-worker:prev-20260831` (base de agosto) e imagens recém-criadas (deploy em andamento).
3. Imagens `nextrotta-worker:*` e `nextrotta-vps-agent:*`: ficam a em uso e a anterior; as mais velhas saem.
4. Imagens sem tag que nenhum container usa; cache de build com mais de 72h.
5. Logs acima de 200 MB de `porto-worker`, `evolution-*` e dos containers do NextRotta são zerados.
6. Pacotes baixados pelo apt (o mesmo que `apt-get clean`). O journal já é limitado a 200 MB pelo
   `/etc/systemd/journald.conf.d/size.conf`.

Nunca toca volumes, `/opt`, containers rodando ou o que é de outros sistemas.

**Modo somente leitura** (`VPS_AGENT_READ_ONLY=1` no `agent.env`): tudo pode ser lido, inclusive a
prévia da limpeza, mas a limpeza e o reinício respondem 403. Para sair dele: tirar a linha do
`agent.env`, trocar os volumes `/var/lib/docker/containers` e `/var/cache/apt/archives` de `:ro` para
leitura e escrita e recriar o container. As regras foram testadas
contra um Docker simulado (prévia, execução, permissões de restart).

## Worker do NextRotta

`worker/` (fila do Porto, WhatsApp, cobrança, métricas da VPS e limpeza automática). Detalhes da fila
em `docs/integracao-porto-seguro.md` → "Fila do worker". Variáveis: as do `.env.example` (banco,
`PORTO_CREDENTIALS_KEY`, `PORTO_WORKER_SECRET`, `PORTO_WORKER_PORT=8091`, `EVOLUTION_API_URL/KEY`,
`BLOB_READ_WRITE_TOKEN` (os backups diários das empresas, `docs/backups.md`), `VPS_AGENT_URL` = a URL pública (`https://evolution-whatsapp.duckdns.org/nextrotta-vps-agent`; dentro do container, `127.0.0.1` não é o host), `VPS_AGENT_SECRET`, `WORKER_ID`).

A cada 5 minutos o worker grava `vps_metrics`/`vps_container_metrics` e alerta o dono (WhatsApp da
plataforma, `platform_alerts`) quando:
- o disco passa de 80% (aviso) ou 90% (crítico);
- a RAM disponível cai abaixo de 1 GB;
- um container do NextRotta para;
- o agente não responde.

Às 04:30 roda a limpeza, se o dono ligou a limpeza automática (`platform_settings.vps.autoCleanup`,
desligada por padrão).

Se a VPS inteira cai, ninguém lá dentro consegue avisar (o WhatsApp também está nela): o painel do dono
mostra o worker offline (o app pergunta ao `/health` dele, sem consultar o banco) e as empresas veem "Módulo(s) em manutenção".

## Estado da implantação

> **15/12/2026 — worker sem o falso "mudou de tela" e com a senha recusada que persiste.** `nextrotta-worker:20261215-1`
> (commit `77f8bf7`) no lugar do `20261126-1`, recriado com as mesmas opções (`--memory=3g --shm-size=512m`, `nextrotta-net`,
> `--env-file /opt/nextrotta/worker.env`, rotação de log). Código enviado por `git archive HEAD lib worker`; o anterior ficou em
> `/opt/nextrotta/app.bak-20261215` e o container anterior parado como `nextrotta-worker-prev` (volta atrás: `docker stop
> nextrotta-worker && docker rename nextrotta-worker nextrotta-worker-new && docker rename nextrotta-worker-prev nextrotta-worker &&
> docker update --restart=unless-stopped nextrotta-worker && docker start nextrotta-worker`). As 6 execuções de horas da Mgverissimo
> de 13 e 14/12 marcadas pela regra antiga tiveram `layout_suspect` desligado (só esse campo e a frase "A página do laudo pode ter mudado").

> **26/11/2026 — worker com as paradas parciais do Porto na escala.** `nextrotta-worker:20261126-1` no lugar do `20261121-1` (que continua na VPS para voltar atrás; o `20261118-1` saiu), recriado às 00h00 (Brasília) com o worker ocioso (último job às 02:14 UTC) e as mesmas opções de sempre (`--memory=3g --shm-size=512m`, `nextrotta-net`, `worker.env` sem mudança). Código anterior em `/opt/nextrotta/app.bak-20261126`; log do build em `build-20261126.log`. Código enviado com `git archive HEAD lib worker` (só o que está commitado) + `scp`. Conferido: a imagem tem `porto_breaks` em `run-schedule-job.js` e `schedule-write-service.js`, o container sobe, o servidor HTTP responde 401 sem segredo pelo proxy e o `porto-worker` da produção segue em 401. Voltar atrás: `docker stop nextrotta-worker && docker rm nextrotta-worker && docker run -d --name nextrotta-worker --restart unless-stopped --label com.nextrotta.owner=nextrotta --memory=3g --shm-size=512m --network nextrotta-net --log-opt max-size=20m --log-opt max-file=5 --env-file /opt/nextrotta/worker.env nextrotta-worker:20261121-1` (a coluna `schedule.porto_breaks` fica, sem uso). Pendente: conferir na primeira escala importada depois do deploy que `porto_breaks` foi gravado.

> **21/11/2026 — Garimpo removido da VPS (pedido do dono, a VPS estava suja).** Eram o `garimpo-importer` (um job sem porta, sem volume e sem rota no Caddy, que já falhava em loop por erro de consulta ao banco dele) e o `garimpo-importer-old` (parado), as duas imagens `garimpo-importer:*` (349 MB cada) e `/opt/garimpo-importer` (3,7 MB: três cópias do código e o `garimpo-importer.env`). Nada além disso do Garimpo existia (nenhum volume, rede, cron, serviço ou rota). Feito com `docker stop/rm/rmi` direcionados e `rm -rf` só dessa pasta; os demais containers (`nextrotta-*`, `porto-*`, `essencialcentro-*`) seguiram de pé. O banco externo do Garimpo não foi tocado.

**21/11/2026 — `porto-evolution-*` removido (pedido do dono: era do projeto antigo).** Era um segundo Evolution sem uso: `porto-evolution-api`, `-postgres` e `-redis`, os 3 volumes `porto-evolution_*` e `/opt/porto-evolution`; a única instância ("Lucas") estava presa em "connecting" desde 14/10, sem rota no Caddy, e o `porto-worker` usa o Evolution do `essencialcentro` (`evolution-whatsapp.duckdns.org`). Ficaram o `porto-worker` (ligado ao `essencialcentro`: mesma rede pública, o Caddy dele roteia `/porto-worker/`) e todo o `essencialcentro-*`, por serem da produção. Disco igual (~23 GB; as imagens `evolution-api`, `postgres` e `redis` são compartilhadas).
>
> **21/11/2026 — worker com o backup da plataforma inteira e o Livechat com arquivos/digitando/leitura.** `nextrotta-worker:20261121-1` no lugar do `20261118-1` (que continua na VPS para voltar atrás), recriado às 16h02 (Brasília) com o worker ocioso e as mesmas opções (`--memory=3g --shm-size=512m`, `nextrotta-net`, `worker.env` sem mudança: já tinha `PORTO_CREDENTIALS_KEY`, de onde vem a chave do backup, e `BLOB_READ_WRITE_TOKEN`). Código anterior em `/opt/nextrotta/app.bak-20261121`; log do build em `build-20261121.log`. As imagens `20261109-1`, `20261105-1` e `20261014-1` saíram (ficam a em uso e a anterior). Conferido: sobe, o servidor HTTP escuta, `platformBackupBlocker()` dentro do container devolve `null` e `--run=backups` registrou `platform_backup` e `platform_backup_cleanup` em `worker_runs` com sucesso. Voltar atrás: `docker stop nextrotta-worker && docker rm nextrotta-worker && docker run -d --name nextrotta-worker --restart unless-stopped --label com.nextrotta.owner=nextrotta --memory=3g --shm-size=512m --network nextrotta-net --log-opt max-size=20m --log-opt max-file=5 --env-file /opt/nextrotta/worker.env nextrotta-worker:20261118-1`. No mesmo dia o webhook da instância `nextrotta-suporte` foi atualizado pelo botão **Atualizar recebimento** (eventos `MESSAGES_UPSERT`, `MESSAGES_UPDATE`, `PRESENCE_UPDATE`, `CONNECTION_UPDATE`, conferido no Evolution).
>
> **18/11/2026 — worker com a consulta de multas (PRF, Detran-MS e Detran-SP).** `nextrotta-worker:20261118-1` no lugar do `20261109-1` (que continua na VPS para voltar atrás), recriado às 23h53 (Brasília) com o worker ocioso e as mesmas opções de sempre. O worker anterior não tinha a consulta de multas (é de antes de 16/11) e o `worker.env` não tinha o token: **`worker.env` ganhou `INFOSIMPLES_TOKEN`, `INFOSIMPLES_SP_CPF` e `INFOSIMPLES_SP_SENHA`** (o login do gov.br da plataforma; valores só nesse arquivo, 600; cópia anterior em `worker.env.bak-fines-20261118`). Código anterior em `/opt/nextrotta/app.old-20261118` (e `app.bak-20261118`). Conferido: sobe, o servidor HTTP responde 401 sem segredo pelo proxy e, dentro do container, o provedor vê o token e o login (SP → `detran-sp`+`prf`). Daqui em diante o job diário da frota consulta as multas das empresas com o recurso `fines_lookup`: cada carro só é consultado de novo na semana seguinte (a semana começa no domingo). Voltar atrás: `docker stop nextrotta-worker && docker rm nextrotta-worker && docker run -d --name nextrotta-worker --restart unless-stopped --label com.nextrotta.owner=nextrotta --memory=3g --shm-size=512m --network nextrotta-net --log-opt max-size=20m --log-opt max-file=5 --env-file /opt/nextrotta/worker.env nextrotta-worker:20261109-1`.
>
> **07/11/2026 — worker com a caixa de alertas da equipe e as tentativas de login do Porto.** `nextrotta-worker:20261107-1` no lugar do `20261105-1`. O container antigo **não** fica parado (o monitor da VPS avisa o dono de todo container `nextrotta-*` parado): foi removido, e a imagem `nextrotta-worker:20261105-1` continua na VPS. Voltar atrás: `docker stop nextrotta-worker && docker rm nextrotta-worker && docker run -d --name nextrotta-worker --restart unless-stopped --label com.nextrotta.owner=nextrotta --memory=3g --shm-size=512m --network nextrotta-net --log-opt max-size=20m --log-opt max-file=5 --env-file /opt/nextrotta/worker.env nextrotta-worker:20261105-1`. Código anterior em `/opt/nextrotta/app.bak-20261107`. Mesmas opções (`--memory=3g --shm-size=512m`, `nextrotta-net`, sem porta publicada, `worker.env` sem mudança). Feito com o worker ocioso (13h24 em Brasília). Conferido: sobe, o servidor HTTP responde 401 sem segredo pelo proxy e a varredura da plataforma rodou às 16:30 (UTC) sem achados nem erro. Traz a retentativa de login recusado (15, 20 e 30 min) e a varredura que alimenta Notificações (`docs/notificacoes.md`).
>
> **09/11/2026 — robô do Porto sem navegador (corrigido).** A imagem `nextrotta-worker:20261107-1` foi montada com
> `playwright-core` 1.64.1 (o `npm install` ignorava o lockfile) e o navegador veio de `npx playwright install`, que baixa
> outra versão: o código procurava `chromium_headless_shell-1248` e só existia o `-1254`. Todas as importações do Porto
> falharam de 07/11 20:20 até a correção. Correção imediata no container que está no ar:
> `docker exec nextrotta-worker npx playwright-core install chromium` (vale até o container ser recriado). Correção
> definitiva no `worker/Dockerfile`: `npm ci` com o lockfile, `playwright-core` fixado em 1.64.1, `npx playwright-core
> install` (sempre o navegador da versão instalada) e um teste de abertura do navegador que derruba o build se as versões
> divergirem. **Imagem nova no ar às 10h15 (Brasília):** `nextrotta-worker:20261109-1` (mesmo código de 07/11, só o
> Dockerfile corrigido; só o navegador 1248, abre sem erro). Container recriado com as mesmas opções de sempre; o
> container antigo e a imagem `20261107-1` foram removidos. Código anterior da VPS em `/opt/nextrotta/app.bak-20261109`.
>
> **05/11/2026 — worker atualizado com os backups.** `nextrotta-worker:20261105-1` (código atual: backups diários às 00:00,
> backup antes do bloqueio, recuperação do Porto etc.) no lugar do `20261014-1`, com `BLOB_READ_WRITE_TOKEN` no
> `/opt/nextrotta/worker.env` (cópia do env anterior em `worker.env.bak-20261105`; código anterior em
> `/opt/nextrotta/app.bak-20261105`). Mesmas opções de antes (`--memory=3g --shm-size=512m`, `nextrotta-net`, sem porta
> publicada). O container anterior ficou parado como `nextrotta-worker-old` (volta atrás: `docker stop nextrotta-worker &&
> docker rename nextrotta-worker nextrotta-worker-new && docker rename nextrotta-worker-old nextrotta-worker && docker
> update --restart=unless-stopped nextrotta-worker && docker start nextrotta-worker`). Conferido: sobe, grava o sinal de vida,
> vê o token e **fez um backup de verdade no armazenamento a partir do container**. Código novo na VPS: `tar` de `lib/` e
> `worker/` para `/opt/nextrotta/app` (limpando as duas pastas antes) e `docker build -f worker/Dockerfile`.
>
> **03/11/2026 — worker, agente e proxy próprios, tudo só `nextrotta-*`.** Rede Docker `nextrotta-net`.
> - `nextrotta-vps-agent:20261014-1`: só leitura (`VPS_AGENT_READ_ONLY=1`), sem porta publicada, segredos em
>   `/opt/nextrotta/agent.env`. Sem a limpeza ativa ainda.
> - `nextrotta-worker:20261014-1` (imagem antiga, **sem** os backups diários) na `nextrotta-net`, com
>   `VPS_AGENT_URL=http://nextrotta-vps-agent:8092` + `VPS_AGENT_SECRET` no `worker.env`; as métricas da VPS
>   voltaram a ser gravadas (a cada 5 min). Container anterior parado como `nextrotta-worker-old`; cópia do env
>   em `worker.env.bak-20261103`.
> - `nextrotta-proxy:20261103-1` (Caddy + plugin DuckDNS, `/opt/nextrotta/proxy/`): publica **só a 8443**
>   (as 80/443 são do Caddy de outro projeto, que não se mexe), certificado Let's Encrypt por DNS-01 no
>   `nextrotta-infra.duckdns.org` (token do DuckDNS em `proxy.env`, 600). Rotas: `/nextrotta-worker/*` → 8091 e
>   `/nextrotta-vps-agent/*` → 8092; o resto dá 404. Sem segredo, 401; com ele, 200 (testado de fora).
> - Na Vercel: `PORTO_WORKER_URL=https://nextrotta-infra.duckdns.org:8443/nextrotta-worker`,
>   `VPS_AGENT_URL=https://nextrotta-infra.duckdns.org:8443/nextrotta-vps-agent`, `PORTO_WORKER_SECRET` e
>   `VPS_AGENT_SECRET` (os mesmos dos arquivos `.env` da VPS).
> - Falta: Evolution próprio. (O redeploy do worker com os backups e o token foi feito em 05/11.)

> **05/11/2026 (noite) — manager, domínio e worker recriado.** Rotas novas no `nextrotta-proxy` (Caddyfile, cópia
> `Caddyfile.bak-manager-20261105`): `/manager*` e `/assets/*` → `nextrotta-evolution-api:8080`, que publicam a interface web do
> Evolution em `https://nextrotta-infra.duckdns.org:8443/manager/` (no login: "Server URL" = `https://nextrotta-infra.duckdns.org:8443/nextrotta-evolution`
> e a chave global de `/opt/nextrotta/evolution/evolution.env`). `ROOT_DOMAIN` do `worker.env` corrigido para `nextrotta.app` (era
> `nextrotta.com.br`; cópia `worker.env.bak-rootdomain-20261105`). **Um container lê o `--env-file` só ao ser criado**, então o worker foi
> recriado, não reiniciado: `docker stop -t 30 nextrotta-worker && docker rename … nextrotta-worker-prev`, depois `docker run -d --name
> nextrotta-worker --restart unless-stopped --memory=3g --shm-size=512m --network nextrotta-net --env-file /opt/nextrotta/worker.env
> --log-driver json-file --log-opt max-size=20m --log-opt max-file=5 nextrotta-worker:<imagem>` (só quando o log mostrar o worker ocioso;
> a manutenção das :00 e :30 grava métricas e não conta). Os containers parados `nextrotta-worker-old` e `-prev` foram removidos; a
> imagem `20261105-1` continua. A instância `nextrotta-suporte` está conectada ao número oficial e com o webhook em
> `https://nextrotta.app/api/webhooks/evolution`.
>
> **05/11/2026 — Evolution do NextRotta.** `nextrotta-evolution-api` (evoapicloud/evolution-api v2.3.7, `--memory` 1g),
> `nextrotta-evolution-postgres` (postgres:16-alpine, 512m) e `nextrotta-evolution-redis` (redis:7-alpine, 256m), em
> `/opt/nextrotta/evolution/` (`docker-compose.yml` e `evolution.env`, 600; projeto `nextrotta-evolution`; volumes
> `nextrotta-evolution_nextrotta_evolution_{pg,redis,instances}`). O banco e o cache só na rede `nextrotta-evolution-net`; a API
> também na `nextrotta-net`, sem porta publicada. Rota no `nextrotta-proxy`: `/nextrotta-evolution/*` →
> `nextrotta-evolution-api:8080` (Caddyfile com cópia `Caddyfile.bak-20261105`; o arquivo é montado por bind, então se edita com
> `cat >`, não com `sed -i`). Chave global gerada na hora, só no `evolution.env`; não guarda mensagens, contatos nem chats
> (`DATABASE_SAVE_DATA_*=false`, só a instância). `worker.env` ganhou `EVOLUTION_API_URL=http://nextrotta-evolution-api:8080` e a
> chave (cópia `worker.env.bak-evolution-20261105`); o worker **não** foi reiniciado (vale no próximo restart). **Atenção:** o
> `evolution-whatsapp.duckdns.org` do `.env` do dono é o Evolution do `essencialcentro`, não do NextRotta.
> Voltar atrás do Evolution: `cd /opt/nextrotta/evolution && docker compose down` (os volumes ficam; `down -v` apaga) e restaurar o Caddyfile.
>
> **14/10/2026 — VPS compartilhada atual (164.163.11.159, Ubuntu 24.04, 8 vCPU, 8 GB, 55 GB).** A
> VPS da BlackHosting (143.20.50.58) caiu e **não deve mais ser usada**; o texto abaixo sobre ela é
> histórico. A atual é compartilhada com outros projetos do dono (`garimpo-importer` e `porto-evolution-*` — removidos em 21/11/2026 —,
> `porto-worker`, `essencialcentro-*` — o Caddy em 80/443 é de outro projeto, **não alterar**). Acesso: `ssh vps`
> (root, só por chave). Regras: tudo do NextRotta em `/opt/nextrotta/`, contêineres/imagens com prefixo
> `nextrotta-`, `--memory`, `--restart unless-stopped`, rotação de log, segredos em `*.env` com `chmod 600`;
> nada de `docker system prune`, firewall, portas publicadas ou proxy sem autorização do dono.
> - Código em `/opt/nextrotta/app` (`lib/`, `worker/`, `vps-agent/`; sem git na VPS — envio por `tar`).
> - Worker: `nextrotta-worker:20261014-1`, `WORKER_ID=vps-nova`, `--memory=3g --shm-size=512m`, **sem porta
>   publicada**; segredos em `/opt/nextrotta/worker.env` (DATABASE_URL, PORTO_CREDENTIALS_KEY,
>   PORTO_WORKER_SECRET, PORTO_WORKER_PORT, ASAAS_API_KEY, ASAAS_ENVIRONMENT, DEEPSEEK_API_KEY,
>   ROOT_DOMAIN, WORKER_ID). Roda os jobs agendados pelo banco; o app (Vercel) ainda **não** o alcança.
> - Imagem `nextrotta-vps-agent:20261014-1` construída, **não executada** (precisa do socket do Docker e
>   do `/` em leitura — só com autorização do dono nesta VPS compartilhada). Sem agente, as métricas da
>   VPS ficam desligadas.
> - WhatsApp desligado no worker (sem `EVOLUTION_API_URL/KEY`): o Evolution do NextRotta ainda será definido
>   (não usar o `essencialcentro-evolution` da produção).
> - Falta: caminho público para `PORTO_WORKER_URL`/`VPS_AGENT_URL` (domínio + proxy próprio, autorizado
>   pelo dono) e Evolution próprio.
>
> **07/10/2026 — VPS anterior (BlackHosting, 143.20.50.58, Brasil — caiu).** A conta da Oracle foi encerrada pela
> Oracle em 06/10 (elegibilidade do plano gratuito) e a VPS de lá deixou de existir. A nova: KVM, 8 vCPU,
> 7,6 GB de RAM + 4 GB de swap, disco de 30 GB (o plano diz 100 GB — chamado a abrir), Ubuntu 24.04.
> - SSH só por chave (`ssh-key-2026-07-20`), login por senha desligado (`/etc/ssh/sshd_config.d/00-hardening.conf`).
> - Firewall `ufw`: 22, 80, 443. Fuso America/Sao_Paulo. Journal limitado a 200 MB.
> - Docker 29.8 + Caddy 2.11 (`/etc/caddy/Caddyfile` com as mesmas rotas da Oracle).
> - WhatsApp: `/opt/evolution/docker-compose.yml` (Evolution v2.3.7 + Postgres 15 + Redis 7), chave global
>   **nova** em `/opt/evolution/.env` (600). Instâncias e QR Codes precisam ser refeitos.
> - Agente do NextRotta (`nextrotta-vps-agent:20261007-1`), somente leitura.
> - `evolution-whatsapp.duckdns.org` já aponta para o IP novo (certificado HTTPS emitido pelo Caddy).
> - Worker do NextRotta (`nextrotta-worker:20261007-3`, `WORKER_ID=vps-blackhosting`, `--memory=3g
>   --shm-size=512m`), segredos em `/opt/nextrotta/worker.env` (600). Conferido: `/health` 401 sem
>   segredo e 200 com ele (pelo Caddy), sinal de vida a cada minuto e `vps_metrics` gravando. Usa o
>   banco do NextRotta, Asaas em sandbox e `ROOT_DOMAIN=nextrotta.app`. Sem worker da produção nesta VPS.
> - Sem limpeza do sistema antigo aqui (`vps-cleanup.timer` não existe na VPS nova): a limpeza do painel
>   é a única; a imagem do worker ocupa ~3,6 GB (disco em 49%).
> - Falta: worker da produção (com autorização do dono), `EVOLUTION_API_KEY` nova na Vercel da produção
>   e reler os QR Codes das instâncias.
>
> O histórico abaixo é da VPS da Oracle.


- **06/10/2026 — passo 2 feito:** `nextrotta-vps-agent:20261006-1` rodando em **modo somente leitura**,
  com todos os volumes montados `:ro` (exceto o socket do Docker). Código em `/opt/nextrotta/app/vps-agent`
  e segredo em `/opt/nextrotta/agent.env` (600). Leituras conferidas na VPS; restart e limpeza
  respondem 403. A prévia da limpeza ficou vazia, como a última execução do script antigo (13:27, disco
  31% → 31%). Produção (`porto-worker`, 401 no `/health`) e `evolution-*` seguiram de pé.
- **06/10/2026 — passo 3 feito:** rotas `/nextrotta-worker/*` (8091) e `/nextrotta-vps-agent/*` (8092)
  acrescentadas ao Caddy (cópia anterior em `/etc/caddy/Caddyfile.bak-20261006`), validado e
  recarregado. Conferido: produção 401 no `/health`, Evolution 200, agente 401 sem segredo e ok com
  ele (também de fora da VPS), `/nextrotta-worker` 502 até o worker subir.
- Faltam: worker (passo 4), limpeza ativa (5), gastos (7).

## Implantação (cada passo com confirmação do dono)

Acesso: `ssh -i <chave> ubuntu@163.176.250.63` (usuário com `sudo`). Antes e depois de cada passo:
`docker ps` (os containers da produção e do WhatsApp continuam de pé) e
`curl -s -o /dev/null -w '%{http_code}' https://evolution-whatsapp.duckdns.org/porto-worker/health`
(deve dar **401**: o worker da produção responde e exige o segredo dele).

1. **Código na VPS:** `/opt/nextrotta/app` (contexto de build com `lib/`, `worker/`, `vps-agent/`),
   segredos em `/opt/nextrotta/worker.env` e `/opt/nextrotta/agent.env` (`chmod 600`). Nunca usar as
   pastas `/opt/porto-worker*`.
2. **Agente** (só leitura primeiro: o painel ainda não chama a limpeza):
   ```sh
   cd /opt/nextrotta/app/vps-agent
   docker build -t nextrotta-vps-agent:<versão> .
   docker run -d --name nextrotta-vps-agent --restart unless-stopped \
     --label com.nextrotta.owner=nextrotta --memory=256m \
     --log-opt max-size=20m --log-opt max-file=5 \
     -p 127.0.0.1:8092:8092 --env-file /opt/nextrotta/agent.env \
     -v /var/run/docker.sock:/var/run/docker.sock \
     -v /:/host:ro \
     -v /var/lib/docker/containers:/var/lib/docker/containers \
     -v /var/cache/apt/archives:/var/cache/apt/archives \
     nextrotta-vps-agent:<versão>
   ```
3. **Caddy:** só **acrescentar**, dentro do site `evolution-whatsapp.duckdns.org` e antes do
   `reverse_proxy` geral:
   ```
   handle_path /nextrotta-worker/* {
     reverse_proxy 127.0.0.1:8091
   }
   handle_path /nextrotta-vps-agent/* {
     reverse_proxy 127.0.0.1:8092
   }
   ```
   `sudo caddy validate --config /etc/caddy/Caddyfile` e só então `sudo systemctl reload caddy`. Nunca
   remover ou alterar as rotas existentes.
4. **Worker:**
   ```sh
   cd /opt/nextrotta/app
   docker build -f worker/Dockerfile -t nextrotta-worker:<versão> .
   docker run -d --name nextrotta-worker --restart unless-stopped \
     --label com.nextrotta.owner=nextrotta --memory=4g \
     --log-opt max-size=20m --log-opt max-file=5 \
     -p 127.0.0.1:8091:8091 --env-file /opt/nextrotta/worker.env \
     nextrotta-worker:<versão>
   ```
   Na Vercel: `PORTO_WORKER_URL=https://evolution-whatsapp.duckdns.org/nextrotta-worker`,
   `VPS_AGENT_URL=https://evolution-whatsapp.duckdns.org/nextrotta-vps-agent` e os segredos.
5. **Limpeza:** no painel, gerar a prévia e comparar com o que o script antigo faria (mesmas regras;
   `/var/log/vps-cleanup.log` aparece em `GET /disk`). Conferido, ligar a limpeza automática. O timer
   antigo (`vps-cleanup.timer`) foi desligado em 06/10/2026; se a nova demorar, o dono pode religá-lo
   com `sudo systemctl enable --now vps-cleanup.timer`. Depois de ligar a nova, ele fica desligado.
6. **Restart pelo painel:** já protegido pelo agente.
7. **Gastos:** lançamento manual mensal no painel (`infra_costs`). A leitura automática pela OCI Usage
   API não foi implementada (o plano gratuito "Always Free" da Oracle pode cobrir esta VPS; confirme
   no console da Oracle).

## Capacidade

Com 2 navegadores ao mesmo tempo: uma noite normal da produção leva 15–20 min por organização do
tamanho dela (10 técnicos) e uma pesada 66–83 min.
- **10 organizações:** a fila leva ~1,5 h numa noite normal e ~6,5 h numa pesada.
- **Até onde vai:** cabem ~15–20 organizações com folga, e ~40–50 numa noite normal.
- **Onde acompanhar:** `getNightCapacity` (Operação → VPS) mostra a ocupação da janela 23:00–06:00.
- **Quando separar:** levar o SaaS para uma VPS própria ao passar de 5–10 organizações, para não
  dividir máquina com a produção.
