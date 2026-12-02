/** Utilidades de fuso: o padrão do produto é America/Sao_Paulo, configurável por workspace. */
export const DEFAULT_TZ = 'America/Sao_Paulo';

export function isValidTimeZone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

export function formatInTz(d: Date, tz: string = DEFAULT_TZ, locale = 'pt-BR'): string {
  return new Intl.DateTimeFormat(locale, { timeZone: tz, dateStyle: 'short', timeStyle: 'short' }).format(d);
}

/** Converte "AAAA-MM-DDTHH:mm" interpretado no fuso `tz` para um Date UTC. */
export function zonedToUtc(local: string, tz: string = DEFAULT_TZ): Date {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(local);
  if (!m) throw new Error('data/hora local inválida (use AAAA-MM-DDTHH:mm)');
  const [y, mo, d, h, mi] = m.slice(1).map(Number) as [number, number, number, number, number];
  const guess = Date.UTC(y, mo - 1, d, h, mi);
  // offset do fuso naquele instante
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
  }).formatToParts(new Date(guess));
  const get = (t: string) => Number(parts.find((p) => p.type === t)?.value);
  const asIfUtc = Date.UTC(get('year'), get('month') - 1, get('day'), get('hour'), get('minute'));
  return new Date(guess - (asIfUtc - guess));
}
