# CLAUDE.md — Social Hub

Plataforma própria de gestão de redes sociais com IA (multi-tenant). Dono: CFO/consultor/dev, mantém sozinho.
Plano completo, pesquisa das APIs e ER: `docs/FASE0_SOCIAL_HUB.md`. Limites confirmados das APIs: `docs/APIS.md`.

## Estado das fases

| Fase | Status |
|---|---|
| 0 — Descoberta e plano | ✅ |
| 1 — Fundação (monorepo, banco, filas, auth, workspaces, cripto, auditoria, Docker, CI, Telegram → Hub) | ✅ |
| 2 — YouTube completo | próxima |
| 3 — Instagram + Facebook | |
| 4 — Calendário, aprovação, biblioteca de mídia | |
| 5 — Analytics, comentários com IA, relatórios | |
| 6 — LinkedIn, TikTok, Threads, repurposing | |

## Comandos

```bash
docker compose up -d postgres redis s3     # infraestrutura local
pnpm install                               # também gera o Prisma Client (postinstall)
pnpm db:deploy && pnpm db:seed             # migrations + workspaces iniciais (SEED_OWNER_EMAIL)
pnpm dev                                   # web (3000) + worker
pnpm typecheck && pnpm test                # tudo; testes de integração usam DATABASE_URL_TEST
pnpm e2e                                   # Playwright (sobe web na 3100 + worker, DRY_RUN)
pnpm db:migrate --name <nome>              # nova migration (dev)
cd services/media && pytest                # serviço Python
```

O `.env` fica **na raiz** e é lido por web (`next.config.ts`), worker (`--env-file-if-exists`), Prisma (`prisma.config.ts`) e seed.

## Arquitetura (resumo)

- `apps/web` — Next.js 16 App Router. UI + Server Actions + Route Handlers. **Nunca chama rede social.**
- `apps/worker` — BullMQ. Publicação (`publish.ts`), reconciliação a cada minuto, purga de logs (LGPD).
- `services/media` — Python (AutoPost): bot do Telegram, Whisper, FFmpeg, geração. Fala com o Hub só pela
  API interna (`/api/internal/{uploads,ingest,approve}`, Bearer `INTERNAL_API_TOKEN`). Não acessa o banco.
- `packages/core` — regras puras: redes/limites, status, papéis, validação, cota, fuso. Sem I/O.
- `packages/providers` — interface `SocialProvider`, erros tipados, `MockProvider`, `ProviderRegistry`.
- `packages/db` — Prisma 7 (`prisma-client` gerado em `src/generated/`, adapter `pg`), helpers de workspace,
  credenciais cifradas, cota atômica, auditoria, seed.
- `packages/crypto` (AES-256-GCM), `packages/queue` (filas/payloads Zod), `packages/storage` (S3/R2),
  `packages/ai` (prompts versionados em `prompts/*.md`), `packages/config` (env com Zod).

## Convenções

- TypeScript estrito (`noUncheckedIndexedAccess`). Pacotes internos exportam `src/index.ts` direto (sem build).
- Entrada externa sempre validada com Zod. Contratos da API interna: `apps/web/lib/services/schemas.ts`
  ↔ `services/media/src/hub_client.py` — **mudou um, mude o outro**.
- Todo acesso a dado de negócio passa por `resolveWorkspace()` / `requireWorkspace()` (membro + permissão).
- Regra de negócio fica em `packages/core` (pura) ou `apps/web/lib/services` (com banco) — nunca em componente.
- Erros de provider são **tipados** (`RetryableError`, `AuthError`, `QuotaExceededError`, `ProviderValidationError`);
  o worker decide pelo tipo, nunca por texto.
- Toda ação relevante gera `AuditLog` (`audit()`); nunca grave token/segredo em `diff`.
- UI e mensagens em pt-BR; datas exibidas no fuso do workspace (`formatInTz`).
- Prompts de IA só em `packages/ai/prompts/*.md` com `id` + `version`; incremente a versão ao mudar o texto.
- Testes: Vitest (unidade + integração com Postgres real via `DATABASE_URL_TEST`), Playwright (E2E), pytest.
  APIs externas sempre com mock. **Nunca publicar em conta real em teste.**
- Commits pequenos por fase, mensagem em português descrevendo o porquê.

## Decisões de arquitetura (ADR curtas)

1. **Python fica só na mídia** (Whisper/FFmpeg/Telegram já prontos); resto em TS. Fronteira = API interna.
2. **Banco é a fonte da verdade; Redis só transporta.** `Publication.runAt/state` + reconciler (1 min) recuperam
   jobs perdidos. jobId determinístico (`pub-<id>-r<revisão>`) evita duplicar job.
3. **Idempotência de publicação:** `idempotencyKey = pub:<variantId>:r<revisão>`; `findExisting` antes de publicar.
   Republicar após falha = nova revisão.
4. **Agendamento:** fila própria para todas as redes; exceção YouTube (upload já, `publishAt` nativo).
5. **Tokens:** AES-256-GCM com AAD = id da conta, chave versionada em `TOKEN_ENC_KEYS` (rotação sem downtime).
6. **Cota YouTube:** por projeto Google (`ApiProject`), dia no fuso do Pacífico, reserva atômica por UPDATE
   condicional; sem saldo → job volta para a fila no próximo reset.
7. **DRY_RUN=true por padrão:** `ProviderRegistry` devolve `MockProvider` para tudo. Contas "de teste" só existem em DRY_RUN.
8. **Login:** Auth.js v5 (JWT), Google + allowlist de e-mails. `AUTH_DEV_LOGIN` só fora de produção (o app recusa subir).
9. **S3 local = SeaweedFS** (a imagem oficial do MinIO saiu do Docker Hub). Produção = Cloudflare R2.
   O cliente S3 roda com `requestChecksumCalculation: 'WHEN_REQUIRED'`, senão URL assinada quebra PUT simples.
10. **Rate limit** em memória (1 instância). Se escalar o web, trocar por Redis mantendo a interface.
11. **Prisma 7.10 estável** (não a 8 RC); TypeScript 5.9 (não o 7 nativo) por compatibilidade do ecossistema.

## Armadilhas conhecidas

- BullMQ 6 tem `ioredis` como peer opcional: precisa estar nas dependências de quem cria Queue/Worker.
- `prisma migrate dev` no Prisma 7 não roda `generate`; rode `pnpm db:generate` depois.
- Next 16 + Auth.js: a config do NextAuth é preguiçosa (função) para o build não exigir variáveis de ambiente.
- Instagram não tem agendamento nativo e o contêiner expira em 24 h: criar o contêiner perto da hora (Fase 3).
- YouTube: descrição tem limite em **bytes** (5000), não caracteres; `<` e `>` proibidos.
- Google OAuth em modo "Testing" expira o refresh token em 7 dias: publicar o app em "In production" (Fase 2).
- LinkedIn: a versão da API (`Linkedin-Version`) é desativada em ~1 ano; manter em variável de ambiente.

## Pendências registradas

- Página de status mostra a cota do balde `default`; mostrar também `uploads` (Fase 2).
- Regenerar no Telegram não atualiza o conteúdo já entregue ao Hub (ingestão idempotente por `sourceRef`).
- Painel FastAPI do AutoPost continua existindo; aposentar quando a aprovação no Hub cobrir tudo (Fase 4).
- RLS no Postgres quando houver clientes; Business Verification Meta / verificação OAuth Google se for atender clientes.
