import { listWorkspacesForUser } from '@hub/db';
import { redirect } from 'next/navigation';
import { db, requireUser } from '@/lib/server';

export const dynamic = 'force-dynamic';

export default async function Home() {
  const user = await requireUser();
  const ws = await listWorkspacesForUser(db(), user.id);
  if (ws[0]) redirect(`/w/${ws[0].workspace.slug}`);
  return (
    <main className="mx-auto max-w-lg p-8">
      <h1 className="text-xl font-semibold">Nenhum workspace</h1>
      <p className="mt-2 text-slate-600">Rode o seed (<code>pnpm db:seed</code>) com o seu e-mail para criar os workspaces iniciais.</p>
    </main>
  );
}
