import { formatInTz, NETWORK_LIMITS, type ContentStatus } from '@hub/core';
import { Button, Card, StatusBadge } from '@/components/ui';
import { db, requireWorkspace } from '@/lib/server';
import { approveAction } from './actions';

export const dynamic = 'force-dynamic';

const PUB_LABEL: Record<string, string> = {
  queued: 'na fila', uploading: 'enviando', processing: 'processando', scheduled_remote: 'agendado na rede',
  published: 'publicado', failed: 'falhou', cancelled: 'cancelado',
};

export default async function Contents({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const ws = await requireWorkspace(slug);
  const items = await db().contentItem.findMany({
    where: { workspaceId: ws.workspaceId },
    include: { variants: { include: { publication: true, account: { select: { handle: true } } }, orderBy: { network: 'asc' } }, media: { include: { asset: { select: { filename: true, mime: true } } } } },
    orderBy: [{ createdAt: 'desc' }],
    take: 50,
  });
  const counts = await db().contentItem.groupBy({ by: ['status'], where: { workspaceId: ws.workspaceId }, _count: true });

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <h1 className="text-2xl font-semibold">Conteúdos</h1>
          <p className="text-sm text-slate-600">Envie fotos e vídeos pelo Telegram: eles chegam aqui prontos para aprovar.</p>
        </div>
        <div className="flex flex-wrap gap-2">
          {counts.map((c) => (
            <span key={c.status} className="flex items-center gap-1 text-sm">
              <StatusBadge status={c.status as ContentStatus} /> {c._count}
            </span>
          ))}
        </div>
      </div>

      {items.length === 0 && <Card><p className="text-slate-600">Nada por aqui ainda. Mande uma foto ou vídeo para o bot do Telegram.</p></Card>}

      <ul className="space-y-3">
        {items.map((c) => (
          <li key={c.id}>
            <Card>
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <StatusBadge status={c.status as ContentStatus} />
                    <h2 className="truncate font-medium">{c.title}</h2>
                  </div>
                  <p className="mt-1 text-xs text-slate-500">
                    {c.media.length} mídia(s) · criado {formatInTz(c.createdAt, ws.timezone)}
                    {c.plannedAt && <> · previsto {formatInTz(c.plannedAt, ws.timezone)}</>}
                  </p>
                </div>
                {['in_review', 'approved', 'error'].includes(c.status) && (
                  <form className="shrink-0" action={approveAction.bind(null, slug, c.id)}>
                    <Button type="submit">{c.status === 'error' ? 'Tentar de novo' : 'Aprovar e agendar'}</Button>
                  </form>
                )}
              </div>
              <div className="mt-3 grid gap-2 md:grid-cols-2">
                {c.variants.map((v) => (
                  <details key={v.id} className="rounded-lg border border-slate-100 bg-slate-50 p-2 text-sm">
                    <summary className="cursor-pointer">
                      <b>{NETWORK_LIMITS[v.network].label}</b> · {v.format}
                      {v.scheduledAt && <> · {formatInTz(v.scheduledAt, ws.timezone)}</>}
                      {' · '}
                      {v.account ? v.account.handle : <span className="text-amber-700">sem conta conectada</span>}
                      {v.publication && <> · <span className={v.publication.state === 'failed' ? 'text-red-700' : 'text-slate-600'}>{PUB_LABEL[v.publication.state]}</span></>}
                    </summary>
                    {v.title && <p className="mt-2 font-medium">{v.title}</p>}
                    <p className="mt-1 whitespace-pre-wrap text-slate-700">{v.caption}</p>
                    {v.publication?.lastError && <p className="mt-1 text-red-700">Erro: {v.publication.lastError}</p>}
                  </details>
                ))}
              </div>
            </Card>
          </li>
        ))}
      </ul>
    </div>
  );
}
