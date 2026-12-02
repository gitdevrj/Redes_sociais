import { signIn } from '@/auth';

export const dynamic = 'force-dynamic';

export default async function Login({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  const { error } = await searchParams;
  const google = Boolean(process.env.AUTH_GOOGLE_ID);
  const dev = ['1', 'true'].includes((process.env.AUTH_DEV_LOGIN ?? '').toLowerCase()) && process.env.NODE_ENV !== 'production';
  return (
    <main className="flex min-h-screen items-center justify-center p-4">
      <div className="w-full max-w-sm rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
        <h1 className="text-xl font-semibold text-brand">Social Hub</h1>
        <p className="mt-1 text-sm text-slate-600">Entre para gerenciar suas redes.</p>
        {error && <p role="alert" className="mt-4 rounded bg-red-50 p-2 text-sm text-red-700">Acesso negado. Seu e-mail precisa estar na lista autorizada.</p>}
        {google && (
          <form className="mt-6" action={async () => { 'use server'; await signIn('google', { redirectTo: '/' }); }}>
            <button className="w-full rounded-lg bg-brand px-4 py-2 font-medium text-white hover:bg-brand-2">Entrar com Google</button>
          </form>
        )}
        {dev && (
          <form className="mt-6 space-y-2" action={async (fd: FormData) => { 'use server'; await signIn('dev', { email: String(fd.get('email') ?? ''), redirectTo: '/' }); }}>
            <label className="block text-sm font-medium" htmlFor="email">E-mail (login de desenvolvimento)</label>
            <input id="email" name="email" type="email" required className="w-full rounded-lg border border-slate-300 px-3 py-2" />
            <button className="w-full rounded-lg border border-slate-300 px-4 py-2 font-medium hover:bg-slate-100">Entrar</button>
          </form>
        )}
        {!google && !dev && <p className="mt-6 text-sm text-amber-700">Nenhum método de login configurado. Defina AUTH_GOOGLE_ID/AUTH_GOOGLE_SECRET.</p>}
      </div>
    </main>
  );
}
