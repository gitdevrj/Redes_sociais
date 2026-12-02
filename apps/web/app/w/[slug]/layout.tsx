import { env } from '@hub/config';
import { listWorkspacesForUser } from '@hub/db';
import Link from 'next/link';
import { signOut } from '@/auth';
import { db, requireWorkspace } from '@/lib/server';

export default async function WorkspaceLayout({ children, params }: { children: React.ReactNode; params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const ws = await requireWorkspace(slug);
  const all = await listWorkspacesForUser(db(), ws.userId);
  return (
    <div className="min-h-screen">
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-4 px-4 py-3">
          <span className="font-semibold text-brand">Social Hub</span>
          <nav className="flex gap-1 text-sm">
            {all.map((m) => (
              <Link key={m.workspace.id} href={`/w/${m.workspace.slug}`} className={m.workspace.slug === slug ? 'rounded bg-slate-100 px-2 py-1 font-medium' : 'px-2 py-1 text-slate-600 hover:text-slate-900'}>
                {m.workspace.name}
              </Link>
            ))}
          </nav>
          <nav className="ml-auto flex items-center gap-3 text-sm">
            <Link href={`/w/${slug}`} className="hover:underline">Conteúdos</Link>
            <Link href={`/w/${slug}/integracoes`} className="hover:underline">Integrações</Link>
            <form action={async () => { 'use server'; await signOut({ redirectTo: '/login' }); }}>
              <button className="text-slate-500 hover:text-slate-900">Sair</button>
            </form>
          </nav>
        </div>
        {env().DRY_RUN && (
          <div className="bg-amber-50 px-4 py-1 text-center text-xs text-amber-800">
            Modo simulação (DRY_RUN): nada é publicado em contas reais.
          </div>
        )}
      </header>
      <main className="mx-auto max-w-6xl px-4 py-6">{children}</main>
    </div>
  );
}
