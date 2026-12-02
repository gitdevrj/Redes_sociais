import { parse } from 'yaml';
import type { Db } from './client';
import type { Prisma } from './generated/prisma/client';

type BrandYaml = {
  nome?: string;
  segmento?: string;
  fuso_horario?: string;
  publico_alvo?: string;
  pilares?: string[];
  temas?: Record<string, unknown>;
  tom_de_voz?: { descricao?: string; faca?: string[]; evite?: string[] };
  palavras_proibidas?: string[];
  cta_padrao?: string;
  cta_alternativos?: string[];
  hashtags_marca?: string[];
  publicidade?: unknown;
  visual?: unknown;
};

type MentionsYaml = {
  perfis?: { id: string; nome: string; handles?: Record<string, string>; palavras_chave?: string[]; consentimento_imagem?: boolean; consentimento_registrado_em?: string }[];
};

export function brandFromYaml(text: string) {
  const b = (parse(text) ?? {}) as BrandYaml;
  const voice = [b.tom_de_voz?.descricao, ...(b.tom_de_voz?.faca ?? []).map((x) => `Faça: ${x}`), ...(b.tom_de_voz?.evite ?? []).map((x) => `Evite: ${x}`)]
    .filter(Boolean)
    .join('\n');
  return {
    displayName: b.nome ?? 'Minha marca',
    segment: b.segmento ?? '',
    timezone: b.fuso_horario ?? 'America/Sao_Paulo',
    audience: (b.publico_alvo ?? '').trim(),
    pillars: b.pilares ?? [],
    forbiddenWords: b.palavras_proibidas ?? [],
    voice,
    extra: {
      temas: b.temas ?? {},
      cta_padrao: b.cta_padrao ?? '',
      cta_alternativos: b.cta_alternativos ?? [],
      hashtags_marca: b.hashtags_marca ?? [],
      publicidade: b.publicidade ?? {},
      visual: b.visual ?? {},
    } as Prisma.InputJsonValue,
  };
}

export function mentionsFromYaml(text: string) {
  const m = (parse(text) ?? {}) as MentionsYaml;
  return (m.perfis ?? []).map((p) => ({
    name: p.nome,
    handles: Object.fromEntries(Object.entries(p.handles ?? {}).filter(([, v]) => v)),
    keywords: p.palavras_chave ?? [],
    consent: Boolean(p.consentimento_imagem),
    consentAt: p.consentimento_registrado_em ? new Date(p.consentimento_registrado_em) : null,
  }));
}

export type SeedInput = {
  ownerEmail: string;
  workspaces: { name: string; slug: string; brandYaml?: string; mentionsYaml?: string }[];
  telegramChatIds?: bigint[];
};

/** Seed idempotente: pode rodar várias vezes sem duplicar. */
export async function seed(db: Db, input: SeedInput) {
  const owner = await db.user.upsert({ where: { email: input.ownerEmail.toLowerCase() }, create: { email: input.ownerEmail.toLowerCase() }, update: {} });
  const created: string[] = [];
  for (const w of input.workspaces) {
    const brand = w.brandYaml ? brandFromYaml(w.brandYaml) : null;
    const ws = await db.workspace.upsert({
      where: { slug: w.slug },
      create: { name: w.name, slug: w.slug, timezone: brand?.timezone ?? 'America/Sao_Paulo' },
      update: {},
    });
    await db.membership.upsert({
      where: { userId_workspaceId: { userId: owner.id, workspaceId: ws.id } },
      create: { userId: owner.id, workspaceId: ws.id, role: 'owner' },
      update: {},
    });
    const { timezone: _tz, ...brandData } = brand ?? brandFromYaml(`nome: "${w.name}"`);
    void _tz;
    await db.brandProfile.upsert({ where: { workspaceId: ws.id }, create: { workspaceId: ws.id, ...brandData }, update: {} });
    if (w.mentionsYaml && (await db.authorizedMention.count({ where: { workspaceId: ws.id } })) === 0) {
      await db.authorizedMention.createMany({ data: mentionsFromYaml(w.mentionsYaml).map((m) => ({ ...m, workspaceId: ws.id })) });
    }
    created.push(ws.slug);
  }
  const first = await db.workspace.findUnique({ where: { slug: input.workspaces[0]!.slug } });
  for (const chatId of input.telegramChatIds ?? []) {
    await db.telegramChat.upsert({ where: { chatId }, create: { chatId, workspaceId: first!.id, label: 'padrão' }, update: {} });
  }
  return { ownerId: owner.id, workspaces: created };
}
