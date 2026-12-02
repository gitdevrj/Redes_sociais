import { describe, expect, it } from 'vitest';
import {
  assertCan, assertTransition, can, checkQuota, findForbidden, idempotencyKey, nextQuotaReset,
  quotaDay, TransitionError, validateVariant, zonedToUtc, ForbiddenError,
} from '../src/index';

describe('status do conteúdo', () => {
  it('segue o fluxo de aprovação', () => {
    expect(() => assertTransition('draft', 'in_review')).not.toThrow();
    expect(() => assertTransition('in_review', 'approved')).not.toThrow();
    expect(() => assertTransition('approved', 'scheduled')).not.toThrow();
  });
  it('não pula a aprovação nem edita publicado', () => {
    expect(() => assertTransition('draft', 'scheduled')).toThrow(TransitionError);
    expect(() => assertTransition('published', 'draft')).toThrow(/Publicado → Rascunho/);
  });
});

describe('papéis', () => {
  it('autor cria mas não aprova', () => {
    expect(can('author', 'content.create')).toBe(true);
    expect(can('author', 'content.approve')).toBe(false);
    expect(() => assertCan('reviewer', 'content.approve')).toThrow(ForbiddenError);
  });
  it('só o dono gerencia o workspace', () => {
    expect(can('owner', 'workspace.manage')).toBe(true);
    expect(can('admin', 'workspace.manage')).toBe(false);
  });
});

describe('validação por rede', () => {
  it('YouTube mede a descrição em bytes e exige título', () => {
    const caption = 'ç'.repeat(2600); // 2600 caracteres, 5200 bytes
    const issues = validateVariant({ network: 'youtube', format: 'video', caption, mediaCount: 1 });
    expect(issues.map((i) => i.code)).toEqual(expect.arrayContaining(['caption_too_long', 'title_required']));
  });
  it('YouTube recusa < e >', () => {
    const issues = validateVariant({ network: 'youtube', format: 'video', title: 'A <b>', caption: 'ok', mediaCount: 1 });
    expect(issues.some((i) => i.code === 'forbidden_char')).toBe(true);
  });
  it('Instagram limita hashtags e itens de carrossel', () => {
    const caption = Array.from({ length: 31 }, (_, i) => `#tag${i}`).join(' ');
    const codes = validateVariant({ network: 'instagram', format: 'carousel', caption, mediaCount: 21 }).map((i) => i.code);
    expect(codes).toEqual(expect.arrayContaining(['too_many_hashtags', 'carousel_max']));
  });
  it('Instagram não aceita formato de documento', () => {
    const codes = validateVariant({ network: 'instagram', format: 'document', caption: 'x', mediaCount: 1 }).map((i) => i.code);
    expect(codes).toContain('format_unsupported');
  });
  it('variante válida passa limpa', () => {
    expect(validateVariant({ network: 'instagram', format: 'reel', caption: 'Fluxo de caixa #financas', mediaCount: 1 })).toEqual([]);
  });
  it('palavras proibidas ignoram acento e caixa, mas respeitam palavra inteira', () => {
    expect(findForbidden('Isso é GARANTIDO, lucro fácil!', ['garantido', 'lucro facil'])).toEqual(['garantido', 'lucro facil']);
    expect(findForbidden('garantidos não', ['garantido'])).toEqual([]);
  });
});

describe('cota do YouTube', () => {
  it('o dia da cota segue o horário do Pacífico', () => {
    // 02/12 às 05:00 UTC ainda é 01/12 no Pacífico
    expect(quotaDay(new Date('2026-12-02T05:00:00Z'))).toBe('2026-12-01');
  });
  it('próximo reset é meia-noite do Pacífico', () => {
    const r = nextQuotaReset(new Date('2026-12-02T05:00:00Z'));
    expect(r.toISOString()).toBe('2026-12-02T08:00:00.000Z'); // PST = UTC-8
  });
  it('barra quando passa do limite e alerta perto dele', () => {
    expect(checkQuota(9_500, 400, 10_000)).toMatchObject({ ok: true, alert: true });
    const r = checkQuota(9_700, 400, 10_000);
    expect(r.ok).toBe(false);
  });
});

describe('fuso horário', () => {
  it('converte horário de Brasília para UTC', () => {
    expect(zonedToUtc('2026-12-10T09:00', 'America/Sao_Paulo').toISOString()).toBe('2026-12-10T12:00:00.000Z');
  });
});

it('chave de idempotência é estável', () => {
  expect(idempotencyKey('abc', 1)).toBe(idempotencyKey('abc', 1));
  expect(idempotencyKey('abc', 1)).not.toBe(idempotencyKey('abc', 2));
});
