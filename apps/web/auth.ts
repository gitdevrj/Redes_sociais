import { env } from '@hub/config';
import { audit, prisma } from '@hub/db';
import NextAuth, { type NextAuthConfig } from 'next-auth';
import Credentials from 'next-auth/providers/credentials';
import Google from 'next-auth/providers/google';

/**
 * Login do Hub (separado do OAuth das redes sociais).
 * - Produção: Google, restrito a AUTH_ALLOWED_EMAILS.
 * - Desenvolvimento/E2E: login por e-mail sem senha, SÓ com AUTH_DEV_LOGIN=true (proibido em produção).
 * Sessão em JWT (cookie cifrado com AUTH_SECRET); o usuário é criado no banco no 1º login.
 */
export function isAllowed(email: string | null | undefined): boolean {
  return Boolean(email) && env().AUTH_ALLOWED_EMAILS.includes(email!.toLowerCase());
}

function providers(): NextAuthConfig['providers'] {
  const list: NextAuthConfig['providers'] = [];
  if (process.env.AUTH_GOOGLE_ID && process.env.AUTH_GOOGLE_SECRET) list.push(Google);
  if (env().AUTH_DEV_LOGIN) {
    list.push(
      Credentials({
        id: 'dev',
        name: 'Login de desenvolvimento',
        credentials: { email: { label: 'E-mail', type: 'email' } },
        authorize: async (c) => {
          const email = String(c?.email ?? '').toLowerCase();
          return isAllowed(email) ? { id: email, email } : null;
        },
      }),
    );
  }
  return list;
}

// Configuração preguiçosa: o ambiente é lido na 1ª requisição, não no build.
export const { handlers, auth, signIn, signOut } = NextAuth(() => ({
  providers: providers(),
  session: { strategy: 'jwt', maxAge: 7 * 24 * 3600 },
  pages: { signIn: '/login', error: '/login' },
  trustHost: true,
  callbacks: {
    async signIn({ user }) {
      return isAllowed(user.email);
    },
    async jwt({ token, user }) {
      if (user?.email) {
        const db = prisma();
        const u = await db.user.upsert({
          where: { email: user.email.toLowerCase() },
          create: { email: user.email.toLowerCase(), name: user.name ?? null, image: user.image ?? null, lastLoginAt: new Date() },
          update: { lastLoginAt: new Date(), name: user.name ?? undefined, image: user.image ?? undefined },
        });
        await audit(db, { userId: u.id, actor: `user:${u.id}`, action: 'auth.login', entity: 'User', entityId: u.id });
        token.uid = u.id;
      }
      return token;
    },
    async session({ session, token }) {
      if (token.uid) session.user.id = token.uid as string;
      return session;
    },
  },
}));
