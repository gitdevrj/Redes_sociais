import { describe, expect, it } from 'vitest';
import { loadPrompts, parsePrompt, render, resolveModel } from '../src/index';

describe('prompts versionados', () => {
  it('carrega todos os arquivos com id e versão', () => {
    const all = loadPrompts();
    expect(all.get('brand.system')?.version).toBe(1);
    expect(all.get('youtube.metadata')?.variables).toEqual(expect.arrayContaining(['briefing', 'transcript', 'format']));
  });

  it('exige todas as variáveis ao renderizar', () => {
    const p = parsePrompt('---\nid: t\nversion: 2\n---\nOlá {{nome}}');
    expect(render(p, { nome: 'Roberto' })).toBe('Olá Roberto');
    expect(() => render(p, {})).toThrow(/nome/);
  });

  it('escolhe o modelo pelo tipo', () => {
    expect(resolveModel('default', {})).toBe('claude-sonnet-5-5');
    expect(resolveModel('strong', { CLAUDE_MODEL_STRONG: 'x' })).toBe('x');
  });
});
