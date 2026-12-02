/** Notificação de falhas. Usa o mesmo bot do Telegram do serviço de mídia, se configurado. */
export interface Notifier {
  send(text: string): Promise<void>;
}

export class TelegramNotifier implements Notifier {
  constructor(private token: string, private chatId: string, private apiBase = 'https://api.telegram.org') {}

  async send(text: string): Promise<void> {
    const r = await fetch(`${this.apiBase}/bot${this.token}/sendMessage`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ chat_id: this.chatId, text, parse_mode: 'HTML', disable_web_page_preview: true }),
    });
    if (!r.ok) throw new Error(`Telegram respondeu ${r.status}`);
  }
}

export class LogNotifier implements Notifier {
  constructor(private log: (msg: string) => void) {}
  async send(text: string) {
    this.log(text);
  }
}

export function notifierFromEnv(env: Record<string, string | undefined>, log: (m: string) => void): Notifier {
  if (env.TELEGRAM_BOT_TOKEN && env.TELEGRAM_NOTIFY_CHAT_ID) {
    return new TelegramNotifier(env.TELEGRAM_BOT_TOKEN, env.TELEGRAM_NOTIFY_CHAT_ID, env.TELEGRAM_API_BASE || undefined);
  }
  return new LogNotifier(log);
}

export function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}
