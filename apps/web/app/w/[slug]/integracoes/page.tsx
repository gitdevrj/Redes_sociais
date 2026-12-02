import { env } from '@hub/config';
import { formatInTz, NETWORK_LIMITS, NETWORKS, quotaDay } from '@hub/core';
import { Button, Card } from '@/components/ui';
import { db, requireWorkspace } from '@/lib/server';
import { connectMockAction, disconnectAction } from '../actions';

export const dynamic = 'force-dynamic';

const STATUS_TEXT = { active: 'Ativa', needs_reauth: 'Reconectar', revoked: 'Desconectada' } as const;

/** Página de status das integrações: token, cota e último erro de cada conta. */
export default async function Integrations({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const ws = await requireWorkspace(slug);
  const accounts = await db().socialAccount.findMany({
    where: { workspaceId: ws.workspaceId },
    include: { credential: { select: { expiresAt: true, scopes: true } }, apiProject: { include: { ledger: { where: { day: quotaDay() } } } } },
    orderBy: [{ network: 'asc' }, { handle: 'asc' }],
  });
  const dryRun = env().DRY_RUN;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold">Integrações</h1>
        <p className="text-sm text-slate-600">Status do token, cota de API e último erro de cada conta.</p>
      </div>

      <div className="grid gap-3 md:grid-cols-2">
        {accounts.map((a) => {
          const used = a.apiProject?.ledger.find((l) => l.bucket === 'default')?.unitsUsed ?? 0;
          return (
            <Card key={a.id}>
              <div className="flex items-start justify-between gap-2">
                <div>
                  <p className="font-medium">{NETWORK_LIMITS[a.network].label} · {a.handle}</p>
                  <p className="text-sm text-slate-600">{a.displayName}</p>
                </div>
                <span className={a.status === 'active' ? 'text-sm text-emerald-700' : 'text-sm text-red-700'}>{STATUS_TEXT[a.status]}</span>
              </div>
              <dl className="mt-3 grid grid-cols-2 gap-1 text-sm">
                <dt className="text-slate-500">Token expira</dt>
                <dd>{a.credential?.expiresAt ? formatInTz(a.credential.expiresAt, ws.timezone) : '—'}</dd>
                {a.apiProject && (
                  <>
                    <dt className="text-slate-500">Cota hoje</dt>
                    <dd>{used} / {a.apiProject.dailyQuota}</dd>
                  </>
                )}
                <dt className="text-slate-500">Último erro</dt>
                <dd className="text-red-700">{a.lastError ? `${a.lastError} (${formatInTz(a.lastErrorAt!, ws.timezone)})` : '—'}</dd>
              </dl>
              {a.status !== 'revoked' && (
                <form className="mt-3" action={disconnectAction.bind(null, slug, a.id)}>
                  <Button variant="danger" type="submit">Desconectar</Button>
                </form>
              )}
            </Card>
          );
        })}
        {accounts.length === 0 && <Card><p className="text-slate-600">Nenhuma conta conectada.</p></Card>}
      </div>

      <Card>
        <h2 className="font-medium">Conectar rede</h2>
        <p className="mt-1 text-sm text-slate-600">
          A conexão real (OAuth) chega por fases: YouTube na Fase 2, Instagram e Facebook na Fase 3, LinkedIn/TikTok/Threads na Fase 6.
        </p>
        {dryRun && (
          <div className="mt-3 flex flex-wrap gap-2">
            {NETWORKS.map((n) => (
              <form key={n} action={connectMockAction.bind(null, slug, n)}>
                <Button variant="ghost" type="submit">+ {NETWORK_LIMITS[n].label} (teste)</Button>
              </form>
            ))}
          </div>
        )}
      </Card>
    </div>
  );
}
