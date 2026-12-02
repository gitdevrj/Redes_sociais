import { readFileSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { parse } from 'yaml';
import { z } from 'zod';

/**
 * Prompts versionados em arquivos (packages/ai/prompts/*.md), nunca espalhados pelo código.
 * Formato: front-matter YAML (id, version, model, description) + corpo com {{variaveis}}.
 * Cada geração grava promptId + version em AiGeneration, para rastrear qual texto gerou o quê.
 */
const frontSchema = z.object({
  id: z.string().regex(/^[a-z0-9.\-]+$/),
  version: z.number().int().positive(),
  model: z.enum(['default', 'strong']).default('default'),
  description: z.string().default(''),
});

export type PromptTemplate = z.infer<typeof frontSchema> & { body: string; variables: string[] };

export const PROMPTS_DIR = resolve(import.meta.dirname, '../prompts');

export function parsePrompt(text: string): PromptTemplate {
  const m = /^---\n([\s\S]*?)\n---\n([\s\S]*)$/.exec(text);
  if (!m) throw new Error('prompt sem front-matter');
  const front = frontSchema.parse(parse(m[1]!));
  const body = m[2]!.trim();
  const variables = [...new Set([...body.matchAll(/\{\{(\w+)\}\}/g)].map((x) => x[1]!))];
  return { ...front, body, variables };
}

export function loadPrompts(dir = PROMPTS_DIR): Map<string, PromptTemplate> {
  const out = new Map<string, PromptTemplate>();
  for (const f of readdirSync(dir).filter((f) => f.endsWith('.md'))) {
    const p = parsePrompt(readFileSync(join(dir, f), 'utf8'));
    if (out.has(p.id)) throw new Error(`prompt duplicado: ${p.id}`);
    out.set(p.id, p);
  }
  return out;
}

export function render(p: PromptTemplate, vars: Record<string, string>): string {
  const missing = p.variables.filter((v) => !(v in vars));
  if (missing.length) throw new Error(`variáveis ausentes no prompt ${p.id}: ${missing.join(', ')}`);
  return p.body.replace(/\{\{(\w+)\}\}/g, (_, k: string) => vars[k]!);
}

/** "default" = modelo econômico (legendas, classificação); "strong" = roteiros longos e repurposing. */
export function resolveModel(kind: PromptTemplate['model'], env: Record<string, string | undefined> = process.env): string {
  return kind === 'strong' ? (env.CLAUDE_MODEL_STRONG ?? 'claude-opus-5-5') : (env.CLAUDE_MODEL ?? 'claude-sonnet-5-5');
}
