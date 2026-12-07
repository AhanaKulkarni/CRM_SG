import { PrismaClient } from '@prisma/client';

const globalForPrisma = globalThis as unknown as {
  prisma?: PrismaClient;
};

function buildRuntimeDatabaseUrl(): string | undefined {
  const raw = (process.env.DATABASE_URL || '').trim();
  if (!raw) return undefined;
  try {
    const u = new URL(raw);
    if ((u.port === '6543' || u.hostname.includes('pooler.supabase.com')) && !u.searchParams.has('pgbouncer')) {
      u.searchParams.set('pgbouncer', 'true');
    }
    if (!u.searchParams.has('connection_limit')) {
      u.searchParams.set('connection_limit', '5');
    }
    if (!u.searchParams.has('pool_timeout')) {
      u.searchParams.set('pool_timeout', '20');
    }
    if (!u.searchParams.has('connect_timeout')) {
      u.searchParams.set('connect_timeout', '15');
    }
    return u.toString();
  } catch {
    if (raw.includes('pgbouncer=true')) return raw;
    return `${raw}${raw.includes('?') ? '&' : '?'}pgbouncer=true`;
  }
}

const runtimeDatabaseUrl = buildRuntimeDatabaseUrl();

export const prisma =
  globalForPrisma.prisma ??
  new PrismaClient({
    ...(runtimeDatabaseUrl ? { datasources: { db: { url: runtimeDatabaseUrl } } } : {}),
    log: process.env.NODE_ENV === 'development' ? ['error', 'warn'] : ['error'],
  });

globalForPrisma.prisma = prisma;

export function isPostgresConfigured(): boolean {
  return Boolean((process.env.DATABASE_URL || '').trim());
}
