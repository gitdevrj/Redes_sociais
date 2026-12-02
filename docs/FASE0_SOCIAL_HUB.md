# Social Hub — Fase 0: Descoberta e Plano

**Data:** 02/12/2026 · **Status:** aprovado ("vamos fazer o que tem que ser feito") · Fase 1 implementada.

Este documento cobre o que o prompt da Fase 0 pede: pesquisa das APIs, arquitetura, modelo de dados, estrutura de pastas, interface `SocialProvider`, riscos e as perguntas que dependem de você.

---

## 0. Ponto de partida: o repositório já tem o AutoPost

O repositório já tem o **AutoPost** (Python, ~2.900 linhas, com testes), que funciona assim:

- **Entrada:** pasta `inbox/` e **bot do Telegram**. Um álbum vira carrossel, e o bot aceita arquivos de até 2 GB com o Local Bot API Server.
- **Análise:** FFmpeg, PySceneDetect, Whisper local e Claude Vision.
- **Geração:** legenda, hashtags e marcações por rede.
- **Aprovação:** fila de aprovação, com painel FastAPI e botões no Telegram.
- **Configuração:** `brand.yaml` traz tom de voz, palavras proibidas e pilares. `mentions.yaml` traz as marcações autorizadas, com LGPD.
- **Ainda não tem:** publicação real, multi-tenant e calendário.

Você confirmou que **quer continuar enviando fotos e vídeos pelo Telegram**. Por isso a proposta é **não jogar o AutoPost fora**. Ele vira o **serviço de mídia** do Social Hub:

| Parte | Tecnologia | Papel |
|---|---|---|
| `apps/web` | Next.js (App Router) + TS estrito | Painel, calendário, aprovação, OAuth das redes, API interna |
| `apps/worker` | Node + BullMQ | Publicação, agendamento, métricas, comentários, cota |
| `services/media` | **Python (AutoPost refatorado)** | Bot do Telegram, Whisper, FFmpeg, cortes, reenquadramento |

**Por que manter Python na mídia:** Whisper, PySceneDetect e o tratamento de vídeo são nativos em Python, e esse código já está pronto e testado. Reescrever em TypeScript custaria semanas sem ganho.

**Como as duas partes conversam:** o serviço Python não acessa o banco. Ele (1) sobe a mídia para o R2 e (2) chama a API interna do Hub (`POST /api/internal/ingest`, com token de serviço). Assim, o núcleo e o modelo de dados ficam em um lugar só.

> Alternativa (pergunta Q1): reescrever tudo em TypeScript, com o bot do Telegram em grammY e a transcrição via API paga. Fica mais simples de operar, porém mais caro e mais lento de entregar.

---

## 1. Pesquisa das APIs (consulta em 02/12/2026)

Legenda: ✅ confirmado na doc oficial · ⚠️ ponto de atenção / divergência · ❌ não é possível via API

### 1.1 YouTube — Data API v3 + Analytics API

| Item | Situação |
|---|---|
| Tipo de conta | Qualquer canal do YouTube. O usuário autoriza via OAuth do Google. |
| Escopos | `youtube.upload` (envio). `youtube.force-ssl` (metadados, comentários, legendas, playlists). `yt-analytics.readonly` (Analytics). Para receita, que não está no escopo: `yt-analytics-monetary.readonly`. |
| Cota | ✅ **`videos.insert` tem balde próprio: 100 chamadas/dia, 1 unidade cada.** `search.list` também tem balde próprio de 100/dia. **Todo o resto divide 10.000 unidades/dia.** A cota zera à meia-noite no horário do Pacífico. |
| Custos relevantes | `thumbnails.set` 50 · `captions.insert` **400** · `playlistItems.insert` 50 · `videos.update` 50 · `comments.insert` 50 · `commentThreads.list` 1 · `videos.list` 1 |
| Agendamento | ✅ Nativo: `status.privacyStatus=private` + `status.publishAt`. Só vale para vídeo que **nunca foi publicado**. |
| Limites de metadados | ✅ Título: 100 caracteres. Descrição: **5.000 bytes** (não caracteres; acento ocupa 2 bytes). Tags: 500 caracteres no total. `<` e `>` são proibidos. |
| Upload | ✅ Resumable, até 256 GB. |
| Shorts | ⚠️ **Não existe campo "Short" na API.** O YouTube classifica sozinho: vídeo vertical ou quadrado de até 3 min. Não dá para forçar. |
| ⚠️ **App não verificado** | O prompt supõe que vídeos de projetos não auditados ficam travados como privados. **A documentação atual de `videos.insert` e do recurso `videos` diz o oposto:** *"Videos uploaded from unverified API projects are not restricted to private viewing mode."* Fontes de terceiros ainda citam a regra antiga (projetos criados após 28/07/2020). **Decisão:** tratar como risco e validar na Fase 2 com um envio real em canal de teste. Se travar, abrir o formulário de **Audit and Quota Extension**. |
| ⚠️ **Verificação do OAuth do Google** (separada da auditoria do YouTube) | Com a tela de consentimento em modo **"Testing"**, o *refresh token* **expira em 7 dias**, e o canal precisaria ser reconectado toda semana. Para uso próprio: publicar a tela em "In production" sem verificar. Aparece o aviso "app não verificado", você clica em continuar, e o limite é de 100 usuários. **Para atender clientes:** verificação do Google com domínio próprio, política de privacidade e vídeo demonstrando os escopos, e em seguida a auditoria do YouTube API Services. |
| ❌ Não é possível | Publicar Community posts. Fazer upload de Shorts com música da biblioteca do YouTube. Definir o "remix". Ler métricas em tempo real (o Analytics tem atraso de ~24 a 72 h). |

**Na prática, a cota limita isto** (só com o balde geral de 10 mil):
1 vídeo completo = insert (balde próprio) + thumbnail 50 + playlist 50 + legenda .srt 400 + 1 update 50 ≈ **550 unidades**. Ou seja, cerca de 18 vídeos/dia por projeto Google. Sobra bastante para uso próprio. O contador de cota fica no banco, por projeto Google, com uma fila que segura os jobs quando o saldo não cobre o custo.

### 1.2 Instagram — Instagram API with Facebook Login

| Item | Situação |
|---|---|
| Conta | Profissional (Business ou Creator) **vinculada a uma Página do Facebook**. Se a Página exigir *Page Publishing Authorization*, nada publica até ela ser concluída. |
| Escopos | `instagram_basic`, `instagram_content_publish`, `pages_read_engagement`, `pages_show_list`, `instagram_manage_comments`, `instagram_manage_insights` |
| Tipos | ✅ Imagem, vídeo, **Reels**, **carrossel (até 20 itens)** e **Stories** (`media_type=STORIES`). |
| Limite | ⚠️ A doc traz **100** e **50** posts/24 h na mesma página. **Decisão:** consultar `GET /<IG_ID>/content_publishing_limit` antes de cada publicação. |
| Agendamento | ❌ **Não existe agendamento nativo.** O Hub publica no horário, pela própria fila. O contêiner **expira em 24 h**, então ele é criado perto do horário de publicar, nunca dias antes. |
| Mídia | Imagem **só em JPEG**, por **URL pública** (a Meta baixa o arquivo). Usaremos URL assinada do R2 com validade curta. Vídeo usa upload resumable. |
| Revisão do app | Para **suas próprias contas**, as pessoas com papel no app (admin, dev, tester) usam o **Standard Access** sem App Review. **Para contas de clientes**, é preciso **Advanced Access**, o que exige App Review e **Business Verification** da empresa. |
| ❌ Não é possível | Shopping tags. Filtros. Stickers, enquetes e links em Stories. Música da biblioteca no feed (a Audio API só vale para Reels). Editar a legenda de Reels depois de publicado. Ler DMs sem permissão extra. |

### 1.3 Facebook Pages

| Item | Situação |
|---|---|
| Conta | Página do Facebook. O usuário precisa poder executar as tarefas `CREATE_CONTENT`, `MANAGE` e `MODERATE` nela. |
| Escopos | `pages_manage_posts`, `pages_read_engagement`, `pages_manage_engagement`, `pages_read_user_engagement`, `publish_video`, `read_insights` |
| Agendamento | ✅ Nativo: `published=false` + `scheduled_publish_time`, **entre 10 min e 30 dias** à frente. |
| Revisão | Igual ao Instagram: o mesmo app Meta e o mesmo login. |
| ❌ Não é possível | Postar em **perfil pessoal** do Facebook (a API só publica em Páginas). Postar em grupos (a API foi descontinuada). |

**Decisão:** usar **a nossa fila** também no Facebook, e não o agendamento nativo. Assim existe um único caminho de execução, e reagendar não exige apagar e recriar o post na Meta. O YouTube é a exceção: lá o agendamento nativo compensa, porque o processamento do vídeo é demorado.

### 1.4 LinkedIn

| Item | Situação |
|---|---|
| Perfil pessoal | ✅ Produto self-serve *Share on LinkedIn* + *Sign In with OpenID Connect*. Escopo `w_member_social`, **sem revisão**. Sai rápido. |
| Página da empresa | ⚠️ Exige o **Community Management API**: **app novo, exclusivo** (sem nenhum outro produto), empresa verificada, aprovação de um super admin da Página e revisão do LinkedIn. O tier *Standard* exige ainda política de privacidade e vídeo de demonstração. Leva semanas. Escopo: `w_organization_social`. |
| Versão | Cabeçalho `Linkedin-Version: AAAAMM` + `X-Restli-Protocol-Version: 2.0.0`. A versão 202601 será desativada em 15/01/2027. As versões têm vida de ~1 ano, então o número fica em variável de ambiente e há um alerta de desativação. |
| Conteúdo | Texto, imagem, multi-imagem, vídeo, **documento (PDF "carrossel")**, artigo e enquete. Mídia exige upload prévio (Images, Videos e Documents API). |
| Métricas | ⚠️ `r_member_social` (métricas do **perfil pessoal**) é **restrita** e só sai para parceiros aprovados. Métricas de **Página** vêm com o Community Management. |
| ❌ Não é possível | Agendamento nativo. Métricas do perfil pessoal sem aprovação. Carrossel de imagens nativo orgânico (só existe em anúncio; no orgânico, o "carrossel" é PDF). |

### 1.5 TikTok — Content Posting API

| Item | Situação |
|---|---|
| Escopos | `video.publish` (Direct Post) e/ou `video.upload` (manda para a caixa de rascunhos do app, e o usuário finaliza lá). `user.info.basic`. |
| Revisão | App Review para os escopos **+ auditoria separada** da Content Posting API. |
| ⚠️ Sem auditoria | ✅ *"All content posted by unaudited clients will be restricted to private viewing mode"*. Além disso: **máx. 5 usuários postando a cada 24 h** e a conta precisa estar **privada** na hora do post. Os posts não viram públicos depois da auditoria. |
| Obrigatório | Chamar `creator_info/query` antes de cada post. A UI precisa seguir as diretrizes do TikTok: o usuário escolhe a privacidade, aparecem os avisos de conteúdo comercial e a prévia. |
| Mídia | Vídeo por `FILE_UPLOAD` ou `PULL_FROM_URL` (o domínio precisa ser verificado). Também aceita fotos (carrossel de imagens). |
| ❌ Não é possível | Agendamento nativo. Métricas detalhadas (só a Display API básica). Música do catálogo do TikTok. |

**Recomendação:** no início, usar o modo **`video.upload` (rascunho)**. Ele dispensa a auditoria para funcionar bem: o vídeo chega ao seu app e você publica com 1 toque. O Direct Post fica para depois da auditoria.

### 1.6 X e Threads (avaliação de custo)

| Rede | Situação | Recomendação |
|---|---|---|
| **X** | API **paga por uso**, sem plano gratuito para postar. Valores de terceiros, a confirmar no Developer Console: ~US$ 0,015 por post e **~US$ 0,20 por post com link**. Os planos antigos foram migrados em 2026. | **Adiar.** Implementar só se o X for relevante para o seu público. O custo é baixo no volume pessoal, mas exige cartão e créditos pré-pagos. |
| **Threads** | API gratuita da Meta, no mesmo ecossistema do app. Publica texto, imagem, vídeo e carrossel e traz métricas. Não confirmei os limites atuais nesta pesquisa. | **Viável e barato.** Encaixar na Fase 6, junto com o LinkedIn. |

### 1.7 Claude (IA)

- O SDK `@anthropic-ai/sdk` traz saída estruturada (JSON validado com Zod) e prompt caching para o contexto da marca.
- Os prompts ficam versionados em `packages/ai/prompts/*.md`, com front-matter (id, versão, modelo e schema de saída), e cada geração registra a versão do prompt usada.
- Modelo padrão: **Sonnet** para legendas, títulos e classificação de comentários; **Opus** só para roteiros longos e repurposing (configurável). Haverá um registro de custo por chamada (tokens), para você acompanhar o gasto por workspace.

---

## 2. Arquitetura

```mermaid
flowchart LR
  subgraph Entrada
    TG[Telegram bot<br/>fotos/vídeos + briefing]
    WEB[Painel Next.js<br/>upload direto R2]
  end
  subgraph Hub["Social Hub (TypeScript)"]
    API[Next.js App Router<br/>UI + Route Handlers + Auth.js]
    W[Worker Node<br/>BullMQ]
  end
  MS[services/media<br/>Python: Whisper, FFmpeg,<br/>cortes, reenquadramento]
  PG[(PostgreSQL)]
  RD[(Redis)]
  R2[(Cloudflare R2)]
  AI[Claude API]
  NET[YouTube · Meta · LinkedIn · TikTok]

  TG --> MS
  MS -- mídia --> R2
  MS -- POST /api/internal/ingest --> API
  WEB -- URL assinada --> R2
  API --> PG
  API -- enfileira --> RD
  W -- consome --> RD
  W --> PG
  W --> AI
  W --> NET
  W -- jobs de mídia --> RD
  RD -- fila media --> MS
```

**Princípios**

1. **O servidor web nunca chama rede social.** Toda chamada externa roda no worker, com retry, backoff, idempotência e log de cada tentativa (`PublishAttempt`).
2. **Idempotência:** cada publicação tem `idempotencyKey = publicationId + tentativa lógica`. Antes de publicar de novo, o worker consulta a rede (pelo `externalId` salvo, ou por busca) para não duplicar o post em caso de timeout.
3. **Agendamento:** um job BullMQ com `delay` até o horário. Um *reconciler* roda a cada minuto e recupera o que estiver vencido e não executado, caso o Redis seja perdido. O banco é a fonte da verdade; o Redis é só o transporte.
4. **Tokens OAuth:** criptografados com AES-256-GCM, com a chave (`TOKEN_ENC_KEY`) fora do banco e preparados para rotação de chave (`keyVersion`). Um job de refresh renova antes de expirar e marca a conta como `needs_reauth` quando falha.
5. **Upload grande:** o navegador envia direto ao R2 via **multipart com URL assinada**, com barra de progresso. Depois, o worker faz *stream* do R2 para o YouTube em upload resumable de 8 MB por chunk. Ele salva a **URI da sessão de upload** e o último byte confirmado, e retoma de onde parou após uma falha.
6. **Comunicação Python ↔ Node:** BullMQ tem cliente Python oficial (`bullmq` no PyPI). A fila `media` é consumida pelo serviço Python. O resultado volta pela API interna.
7. **Multi-tenant:** toda tabela de negócio tem `workspaceId`. O acesso passa por um *helper* `withWorkspace(ctx)` que injeta o filtro. **Row-Level Security no Postgres** fica como camada extra quando houver clientes (pergunta Q7).

### Stack: o que mantenho e o que contesto

| Sugestão do prompt | Posição |
|---|---|
| Next.js App Router + TS estrito | ✅ Mantenho. |
| Tailwind + shadcn/ui | ✅ Mantenho. Para o calendário: **FullCalendar** (MIT nas visões mês/semana, com arrastar e soltar). |
| Prisma **ou** Drizzle | **Prisma.** Para quem mantém o projeto sozinho, as migrations e o Studio valem mais que a leveza do Drizzle, e o Prisma atual já não depende do engine em Rust. |
| BullMQ + Redis | ✅ Mantenho, com o worker em processo separado. Bull Board protegido no painel serve para rastrear os jobs. |
| R2 ou S3 | **Cloudflare R2:** sem custo de saída, e isso importa porque a Meta e o YouTube baixam e reenviam vídeo. |
| Auth.js | ✅ Mantenho. Login com Google + **lista de e-mails autorizados** no início. O OAuth das redes fica em módulo separado (`packages/providers`), com tabela própria. |
| Vitest + Playwright | ✅ Mantenho. Os mocks das APIs usam **MSW**, e há gravações (fixtures) das respostas reais. `pytest` continua para o serviço Python. |
| Docker Compose + CI | ✅ Mantenho. Deploy recomendado: **VPS** (Hetzner ou similar, ~€8–15/mês) em vez de Railway/Fly, porque vídeo grande, worker longo e Whisper em CPU ficam caros em PaaS cobrado por uso. Pergunta Q4. |
| (novo) Relatórios | PDF com `@react-pdf/renderer`, Excel com `exceljs`. |
| (novo) Observabilidade | Logs com `pino` (JSON) e Sentry opcional. Página `/status` com os dados de cada conta conectada: token, cota e último erro. |

---

## 3. Modelo de dados (ER)

```mermaid
erDiagram
  User ||--o{ Membership : tem
  Workspace ||--o{ Membership : tem
  Workspace ||--|| BrandProfile : "tom de voz"
  Workspace ||--o{ SocialAccount : conecta
  Workspace ||--o{ MediaAsset : guarda
  Workspace ||--o{ MediaFolder : organiza
  Workspace ||--o{ ContentItem : planeja
  Workspace ||--o{ AuditLog : registra
  Workspace ||--o{ AuthorizedMention : autoriza
  SocialAccount ||--|| OAuthCredential : "token cifrado"
  SocialAccount }o--|| ApiProject : "consome cota"
  ApiProject ||--o{ QuotaLedger : "uso diário"
  ContentItem ||--o{ ContentVariant : "por rede"
  ContentItem ||--o{ ContentMedia : usa
  MediaAsset ||--o{ ContentMedia : "é usada"
  ContentItem ||--o{ ApprovalStep : "fluxo"
  ContentVariant ||--o| Publication : gera
  Publication ||--o{ PublishAttempt : "tentativas"
  Publication ||--o{ MetricSnapshot : métricas
  SocialAccount ||--o{ Comment : recebe
  Comment ||--o{ ReplySuggestion : "IA sugere"
  ContentItem ||--o{ AiGeneration : "histórico IA"
  Workspace ||--o{ DescriptionTemplate : "YouTube"

  User { uuid id string email string name }
  Membership { uuid userId uuid workspaceId enum role "owner|admin|author|reviewer|approver|viewer" }
  Workspace { uuid id string name string slug string timezone "America/Sao_Paulo" string locale }
  BrandProfile { text voice text audience string[] forbiddenWords string[] pillars json hashtagSets }
  SocialAccount { uuid id enum network string externalId string handle enum status "active|needs_reauth|revoked" timestamptz lastErrorAt text lastError }
  OAuthCredential { bytea accessTokenEnc bytea refreshTokenEnc int keyVersion timestamptz expiresAt string[] scopes }
  ApiProject { uuid id enum network string label int dailyQuota }
  QuotaLedger { uuid apiProjectId date dayPT string bucket int unitsUsed }
  MediaAsset { uuid id string r2Key string mime bigint bytes int width int height float durationS string sha256 json analysis string[] tags enum source "web|telegram|derived" }
  ContentItem { uuid id string title text baseText enum status "idea|draft|in_review|approved|scheduled|published|error" timestamptz plannedAt uuid authorId }
  ContentVariant { uuid id enum network uuid socialAccountId enum format "post|carousel|reel|story|short|video|document" text caption json networkFields timestamptz scheduledAt }
  Publication { uuid id string idempotencyKey enum state "queued|uploading|processing|scheduled_remote|published|failed|cancelled" string externalId string url int uploadedBytes string resumeUri }
  PublishAttempt { uuid id int attempt timestamptz at int httpStatus text error int durationMs }
  MetricSnapshot { uuid publicationId date day json metrics }
  Comment { uuid id string externalId text body string author enum category "duvida|elogio|critica|spam|outro" enum state "new|suggested|approved|replied|ignored" }
  ReplySuggestion { uuid id text body uuid approvedBy timestamptz approvedAt }
  ApprovalStep { uuid id enum stage "review|approve" uuid userId enum decision text note }
  AiGeneration { uuid id string promptId string promptVersion string model int inputTokens int outputTokens json output }
  AuditLog { uuid id uuid userId string action string entity uuid entityId json diff timestamptz at string ip }
  AuthorizedMention { string handle enum network string[] keywords bool consent timestamptz consentAt }
  DescriptionTemplate { uuid id uuid socialAccountId text body }
```

Notas:

- **`ContentItem` → `ContentVariant`** implementa a "adaptação por rede": o conteúdo-base gera uma variante por rede, e cada variante tem seu próprio limite e formato.
- **`networkFields` (JSON validado por Zod, por rede)** guarda o que é específico de cada uma, por exemplo `madeForKids`, `categoryId`, `playlistId`, `thumbnailAssetId`, `captionsAssetId` no YouTube e `collaborators`, `audioId`, `shareToFeed` no Instagram. Assim o núcleo não muda quando entra uma rede nova.
- **`QuotaLedger`** é por **projeto Google** (`ApiProject`), não por canal, porque a cota do YouTube é do projeto.
- **LGPD:** apagar um workspace remove os registros em cascata e um job apaga os objetos do R2. `AuditLog` e `PublishAttempt` seguem uma retenção configurável (padrão: 12 meses). Os autores de comentários são guardados só com handle e ID externo.

---

## 4. Estrutura de pastas (monorepo pnpm + Turborepo)

```
/
├─ apps/
│  ├─ web/                 Next.js: páginas, Route Handlers, Auth.js, UI (shadcn)
│  │  └─ app/(dashboard)/[workspace]/{calendario,conteudos,midia,comentarios,relatorios,config}
│  └─ worker/              processos BullMQ: publish, schedule-reconciler, token-refresh,
│                          metrics-sync, comments-sync, quota-reset, reports
├─ packages/
│  ├─ db/                  schema.prisma, migrations, seed, helpers withWorkspace
│  ├─ core/                regras de negócio puras (status, aprovação, adaptação por rede, limites)
│  ├─ providers/           SocialProvider + youtube/ instagram/ facebook/ linkedin/ tiktok/ mock/
│  ├─ ai/                  cliente Claude, prompts/*.md versionados, schemas Zod de saída
│  ├─ queue/               definição das filas, tipos dos payloads, idempotência
│  ├─ crypto/              AES-256-GCM, rotação de chave
│  └─ config/              env (Zod), tsconfig/eslint compartilhados
├─ services/
│  └─ media/               AutoPost refatorado (Python): Telegram, Whisper, FFmpeg, cortes
├─ e2e/                    Playwright
├─ docs/                   APIS.md, FASE0_SOCIAL_HUB.md, ADRs, verificação de apps
├─ docker-compose.yml      postgres, redis, minio (S3 local), web, worker, media
├─ CLAUDE.md
└─ .env.example
```

O código Python atual (`src/`, `config/`, `tests/`) migra para `services/media/` na Fase 1, com os testes continuando a passar. O painel FastAPI do AutoPost é aposentado assim que o painel Next.js cobrir a aprovação.

---

## 5. Interface `SocialProvider` (esboço de contrato, não é implementação)

```ts
type Network = 'youtube' | 'instagram' | 'facebook' | 'linkedin' | 'tiktok' | 'threads';

interface ProviderCapabilities {
  formats: ContentFormat[];            // 'reel' | 'carousel' | 'story' | 'short' | ...
  nativeScheduling: boolean;           // YouTube true; IG false...
  maxCaption: number; maxHashtags?: number; maxCarouselItems?: number;
  imageMime: string[]; videoMaxBytes: number;
  comments: boolean; metrics: MetricKey[];
}

interface SocialProvider {
  readonly network: Network;
  readonly capabilities: ProviderCapabilities;

  // OAuth
  getAuthUrl(params: { state: string; redirectUri: string }): string;
  connect(params: { code: string; redirectUri: string }): Promise<ConnectedAccount[]>; // 1 login pode trazer várias Páginas/canais
  refreshToken(cred: DecryptedCredential): Promise<DecryptedCredential>;
  revoke(cred: DecryptedCredential): Promise<void>;

  // Publicação (sempre chamada pelo worker)
  validate(variant: VariantInput): ValidationIssue[];             // limites, proporções, palavras proibidas
  publish(ctx: PublishContext, variant: VariantInput): Promise<PublishResult>;
  schedule?(ctx: PublishContext, variant: VariantInput, at: Date): Promise<PublishResult>; // só se nativeScheduling
  getPublicationStatus(ctx: ProviderContext, externalId: string): Promise<RemoteStatus>;
  findExisting?(ctx: ProviderContext, key: IdempotencyHint): Promise<string | null>; // anti-duplicidade

  // Leitura
  getMetrics(ctx: ProviderContext, q: { externalIds: string[]; from: Date; to: Date }): Promise<MetricRow[]>;
  listComments(ctx: ProviderContext, q: { since?: Date; cursor?: string }): Promise<Page<RemoteComment>>;
  reply(ctx: ProviderContext, commentId: string, text: string): Promise<{ externalId: string }>;
}

interface PublishContext extends ProviderContext {
  idempotencyKey: string;
  media: (id: string) => Promise<ReadableStream & { size: number; mime: string; signedUrl(): Promise<string> }>;
  reportProgress(p: { uploadedBytes: number; totalBytes: number }): Promise<void>;
  saveCheckpoint(c: { resumeUri?: string; uploadedBytes?: number; containerId?: string }): Promise<void>;
  quota: { reserve(bucket: string, units: number): Promise<void> };  // lança QuotaExceeded → job reagendado
}
```

- **Erros tipados:** `RetryableError` (5xx, rate limit), `AuthError` (marca a conta como `needs_reauth`, sem retry), `QuotaExceededError` (reagenda para depois do reset), `ValidationError` (sem retry, notifica). O worker decide o que fazer **pelo tipo do erro**, não por string.
- Um `MockProvider` com o mesmo contrato é usado nos testes, no E2E e quando `DRY_RUN=true`. **Nunca publica em conta real em teste** (seção 8.6 do prompt).

---

## 6. Plano de fases (revisado)

| Fase | Entrega | Observação |
|---|---|---|
| **1** | Monorepo, Docker Compose, Postgres/Prisma, Redis/BullMQ, Auth.js, workspaces e papéis, criptografia de tokens, auditoria, CI, `CLAUDE.md`, migração do AutoPost para `services/media`, ingestão do Telegram → Hub | Inclui o seed do workspace "Roberto Junior" a partir do `brand.yaml` |
| **2** | YouTube completo: conectar canal, upload resumable com retomada, agendamento `publishAt`, metadados, thumbnail, `.srt`, playlist, templates de descrição, IA (títulos, descrição, capítulos, tags, roteiro), contador de cota | Teste real **em canal de teste**, para validar a regra de app não verificado |
| **3** | Instagram + Facebook: feed, carrossel, Reels, Stories, Páginas, checagem do `publishing_limit` | Standard Access (suas contas) |
| **4** | Calendário (FullCalendar, arrastar e soltar), fluxo autor → revisor → aprovador, biblioteca de mídia | Aprovação também pelo Telegram |
| **5** | Analytics consolidado (YouTube Analytics, IG/FB Insights), comentários com IA, relatórios PDF/Excel | O **MVP fecha aqui** (critério da seção 9) |
| **6** | LinkedIn (perfil; página se aprovada), TikTok (rascunho), Threads, repurposing | X só se você decidir |

> **Ajuste proposto:** os **comentários com IA** do YouTube e da Meta entram na Fase 5 (junto com as métricas, que usam os mesmos syncs), e não espalhados pelas Fases 2 e 3. Assim, as Fases 2 e 3 ficam focadas em publicar.

---

## 7. Riscos

| # | Risco | Impacto | Mitigação |
|---|---|---|---|
| R1 | Refresh token do Google expira em 7 dias com a tela de consentimento em "Testing" | Alto: o YouTube "desconecta" toda semana | Colocar o app em "In production" desde o início. Alerta na página de status. |
| R2 | Regra de app não verificado do YouTube diverge entre a doc oficial e os relatos de terceiros | Médio | Teste real na Fase 2. Se necessário, pedir a auditoria cedo, pois ela leva semanas. |
| R3 | Meta App Review / Business Verification para atender clientes | Alto (para clientes), nulo (só para você) | Começar só com as suas contas. Iniciar a Business Verification da empresa em paralelo se clientes forem um objetivo em 2027. |
| R4 | LinkedIn Página exige o Community Management API (app exclusivo + revisão) | Médio | Pedir o acesso já, em paralelo. Na Fase 6, o perfil pessoal funciona sem revisão. |
| R5 | TikTok sem auditoria: só privado e 5 usuários/dia | Baixo | Modo rascunho (`video.upload`) primeiro. |
| R6 | Instagram exige URL pública para imagem | Baixo | URL assinada do R2 com validade de 1 h. |
| R7 | Mudança de versão das APIs (LinkedIn anual, Graph API ~2 anos) | Médio | Versão em variável de ambiente, testes de contrato com fixtures e um lembrete no `CLAUDE.md`. |
| R8 | Custo de IA fora de controle | Baixo | Registro de tokens por geração, teto mensal por workspace e Sonnet como padrão. |
| R9 | Manter duas linguagens (TS + Python) sozinho | Médio | Fronteira estreita (fila + 1 endpoint) e o Python restrito a mídia. |
| R10 | Telegram limita o download do bot a 20 MB | Baixo | O Local Bot API Server (até 2 GB) já está pronto no compose. |

---

## 8. Perguntas que dependem de você

**Q1 — AutoPost:** você aprova manter o Python como `services/media` (Telegram, Whisper, FFmpeg) e fazer o resto em TypeScript? A alternativa é reescrever tudo em TS.

**Q2 — Telegram:** você vai enviar conteúdo de **mais de uma marca** pelo mesmo bot? Se sim, a proposta é um comando `/marca <nome>` ou uma hashtag no briefing (`#empresa`) para escolher o workspace. O padrão é o seu workspace pessoal. O Telegram também deve **aprovar** posts (botões), como hoje, ou só enviar?

**Q3 — Workspaces iniciais:** quais são? Por exemplo: "Roberto Junior" (@robertojunior.up) e "[nome da empresa contábil]". Qual é o canal do YouTube, e quais são a Página do Facebook e a conta do Instagram de cada um?

**Q4 — Hospedagem:** VPS (recomendado, ~€8–15/mês, eu documento o setup) ou Railway/Fly.io? Você tem **domínio** disponível? É obrigatório para o OAuth da Meta e do Google em produção (HTTPS e política de privacidade).

**Q5 — Custos:** você aprova **Cloudflare R2** (10 GB grátis, depois ~US$ 0,015/GB/mês) e a **Claude API** com teto mensal? Qual teto? Sugestão: US$ 30/mês no início.

**Q6 — Login no Hub:** pode ser login com Google restrito a uma lista de e-mails? A alternativa é link mágico por e-mail, que exige um provedor de e-mail (por exemplo, Resend, que tem plano grátis).

**Q7 — Clientes:** existe previsão de atender clientes em 2027? Isso define se eu já ligo o **RLS no Postgres** e se você deve iniciar agora a **Business Verification da Meta** e a **verificação OAuth do Google**, que demoram semanas.

**Q8 — LinkedIn:** a **Página da empresa** é necessária? Se sim, recomendo pedir o Community Management API já, porque a revisão é lenta.

**Q9 — X e Threads:** posso **descartar o X** por ora (API paga) e incluir o **Threads** (gratuito) na Fase 6?

**Q10 — Contas de teste:** você consegue criar um **canal do YouTube de teste** (outra conta Google ou um canal de marca) e uma **conta Instagram profissional de teste** ligada a uma Página de teste? Só vou publicar nelas e em mocks.

**Q11 — Dados atuais:** a fila do AutoPost (SQLite) tem posts que precisam ser migrados, ou começamos limpo? Só a configuração (`brand.yaml` e `mentions.yaml`) iria para o seed.

---

## Fontes consultadas

- YouTube: [videos.insert](https://developers.google.com/youtube/v3/docs/videos/insert) · [Quota calculator](https://developers.google.com/youtube/v3/determine_quota_cost) · [Recurso videos](https://developers.google.com/youtube/v3/docs/videos) · [Quota and Compliance Audits](https://developers.google.com/youtube/v3/guides/quota_and_compliance_audits) · [Developer Policies guide](https://developers.google.com/youtube/terms/developer-policies-guide)
- Meta: [Instagram Content Publishing](https://developers.facebook.com/documentation/instagram-platform/content-publishing) · [content_publishing_limit](https://developers.facebook.com/docs/instagram-platform/instagram-graph-api/reference/ig-user/content_publishing_limit) · [Instagram changelog](https://developers.facebook.com/documentation/instagram-platform/changelog) · [Pages API Posts](https://developers.facebook.com/docs/pages-api/posts)
- LinkedIn: [Posts API](https://learn.microsoft.com/en-us/linkedin/marketing/community-management/shares/posts-api) · [Community Management App Review](https://learn.microsoft.com/en-us/linkedin/marketing/community-management-app-review) · [Community Management overview](https://learn.microsoft.com/en-us/linkedin/marketing/community-management/community-management-overview)
- TikTok: [Content Posting API — Get started](https://developers.tiktok.com/docs/en/content-posting-api-get-started) · [Direct Post reference](https://developers.tiktok.com/docs/en/content-posting-api-reference-direct-post) · [Content Sharing Guidelines](https://developers.tiktok.com/docs/en/content-sharing-guidelines)
- X: [Pricing](https://docs.x.com/x-api/getting-started/pricing) · [Post cap / billing](https://docs.x.com/x-api/fundamentals/post-cap)

---

## 9. Decisões adotadas (02/12/2026)

Você pediu para seguir. As perguntas em aberto ficaram com os padrões recomendados abaixo, e todos podem ser mudados depois:

| # | Decisão |
|---|---|
| Q1 | Python continua como `services/media` (Telegram, Whisper, FFmpeg). O resto é em TypeScript. |
| Q2 | O Telegram **envia e aprova**. O chat vai para o workspace pessoal (mapeamento `TelegramChat`; o seed usa `TELEGRAM_ALLOWED_USER_IDS`). |
| Q3 | Dois workspaces no seed: `roberto-junior` (marca importada do `brand.yaml`) e `empresa` (nome definido por `SEED_COMPANY_NAME`). |
| Q4 | Docker Compose pronto para VPS. O domínio fica para quando as redes reais entrarem (Fase 2). |
| Q5 | R2 em produção e SeaweedFS no ambiente local. Teto de IA configurável por workspace (`aiMonthlyBudgetUsd`). |
| Q6 | Login com Google + lista de e-mails autorizados. Login sem senha só no desenvolvimento. |
| Q7 | Sem RLS por enquanto: o isolamento é feito por `resolveWorkspace`. Verificações da Meta e do Google só se houver clientes. |
| Q8 | LinkedIn: perfil pessoal primeiro, página depois. |
| Q9 | X fica fora. Threads entra na Fase 6. |
| Q10 | Tudo com `MockProvider` e `DRY_RUN=true` até haver contas de teste reais. |
| Q11 | Começamos limpos. Só a configuração (`brand.yaml` e `mentions.yaml`) foi migrada pelo seed. |
