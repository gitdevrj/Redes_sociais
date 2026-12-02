# Social Hub

Plataforma própria para **planejar, criar com IA, aprovar, agendar, publicar e medir** conteúdo em várias redes sociais, com vários workspaces (marcas). Você manda fotos e vídeos pelo **Telegram**, a IA prepara os textos de cada rede, você aprova e o Hub publica no horário.

> **Segurança:** `DRY_RUN=true` por padrão. Nada é publicado em conta real até você desligar isso de propósito.

| Fase | Entrega | Status |
|---|---|---|
| 0 | Pesquisa das APIs, arquitetura, plano ([docs/FASE0_SOCIAL_HUB.md](docs/FASE0_SOCIAL_HUB.md)) | ✅ |
| 1 | Fundação: painel, login, workspaces, banco, fila, worker, criptografia, auditoria, Docker, CI, Telegram → Hub | ✅ |
| 2 | YouTube completo (conectar canal, upload resumable, agendamento, metadados com IA, cota) | 🔜 |
| 3 | Instagram + Facebook | |
| 4 | Calendário editorial, fluxo de aprovação, biblioteca de mídia | |
| 5 | Analytics, comentários com IA, relatórios PDF/Excel | |
| 6 | LinkedIn, TikTok, Threads, repurposing com IA | |

## Como funciona hoje (Fase 1)

```
Telegram (foto/vídeo + briefing)
   → serviço de mídia (Python: análise, transcrição, legendas por rede)
   → Social Hub: conteúdo "Em aprovação"
   → você aprova (painel ou botão no Telegram)
   → fila → worker publica no horário (simulado até a Fase 2/3)
```

## Rodar localmente

Pré-requisitos: Node 22, pnpm 10 (`corepack enable`), Docker, Python 3.12 (só para o serviço de mídia).

```bash
cp .env.example .env          # preencha: TOKEN_ENC_KEYS, INTERNAL_API_TOKEN, AUTH_SECRET, AUTH_ALLOWED_EMAILS
docker compose up -d postgres redis s3
pnpm install
pnpm db:deploy
SEED_OWNER_EMAIL=seu@email.com pnpm db:seed
pnpm dev                      # painel em http://localhost:3000 + worker
```

Gerar os segredos:

```bash
echo "TOKEN_ENC_KEYS=1:$(openssl rand -base64 32)"
echo "INTERNAL_API_TOKEN=$(openssl rand -hex 32)"
echo "AUTH_SECRET=$(openssl rand -base64 32)"
```

**Login:** em desenvolvimento, use `AUTH_DEV_LOGIN=true` e entre com um e-mail de `AUTH_ALLOWED_EMAILS`. Em produção, configure o Google (`AUTH_GOOGLE_ID`/`AUTH_GOOGLE_SECRET`).

**Testar o fluxo sem redes reais:** em *Integrações*, clique em "+ Instagram (teste)". Depois mande uma foto pelo Telegram (ou rode o serviço de mídia com a pasta `inbox/`), aprove em *Conteúdos* e veja o status mudar para "Publicado" (simulado).

### Telegram → Hub

Configure o bot como descrito em [services/media/README.md](services/media/README.md) e preencha no `.env` da raiz `HUB_URL`, `INTERNAL_API_TOKEN` e `TELEGRAM_*`. O seed já mapeia os IDs em `TELEGRAM_ALLOWED_USER_IDS` para o seu workspace pessoal. Com isso:

- cada mídia enviada vira um conteúdo **Em aprovação** no Hub;
- o botão **Aprovar** no Telegram agenda a publicação em todas as redes conectadas.

### Tudo em Docker

```bash
docker compose up -d --build
```

Sobem postgres, redis, s3 (SeaweedFS), migrate, web, worker, media-bot e media-watcher.

## Testes

```bash
pnpm typecheck
pnpm test                     # unidade + integração (precisa de DATABASE_URL_TEST)
pnpm e2e                      # Playwright: login → conectar conta de teste → aprovar → publicado
cd services/media && pytest
```

## Estrutura

```
apps/web          Next.js (painel, login, API interna)
apps/worker       BullMQ (publicação, reconciliação, retenção de logs)
packages/core     regras de negócio puras (limites por rede, status, papéis, cota)
packages/providers interface SocialProvider + MockProvider
packages/db       Prisma (schema, migrations, seed, helpers)
packages/crypto   AES-256-GCM dos tokens
packages/queue    filas e payloads
packages/storage  S3 / Cloudflare R2
packages/ai       prompts versionados
services/media    AutoPost (Python): Telegram, Whisper, FFmpeg, geração de legendas
docs/             plano da Fase 0 e limites das APIs
```

Convenções, comandos e decisões de arquitetura: [CLAUDE.md](CLAUDE.md).
