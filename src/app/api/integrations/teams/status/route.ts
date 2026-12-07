import { NextResponse } from 'next/server';
import { getSessionUser } from '@/lib/auth';
import { dbRepo } from '@/db/repo';
import { getTeamsEnvStatus, getTeamsIntegrationRecord, TEAMS_EXPECTED_ACCOUNT } from '@/lib/teams';

export const dynamic = 'force-dynamic';

export async function GET() {
  const user = await getSessionUser();
  if (!user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const env = getTeamsEnvStatus();
  const rec = await getTeamsIntegrationRecord();
  const cfg = rec?.config || {};
  const events = (await dbRepo.get('calendarEvents')) || [];
  const teamsMeetings = events
    .filter((e: any) => e.type === 'Teams Meeting' || String(e.location || '').includes('teams.microsoft.com'))
    .sort((a: any, b: any) => `${b.date} ${b.time}`.localeCompare(`${a.date} ${a.time}`));

  return NextResponse.json({
    expectedAccount: TEAMS_EXPECTED_ACCOUNT,
    configured: env.configured,
    missingEnv: env.missing,
    tenantId: env.tenantId,
    connected: Boolean(rec?.connected && cfg.accountEmail),
    accountEmail: cfg.accountEmail || '',
    accountName: cfg.accountName || '',
    grantedScopes: cfg.scope || '',
    lastSync: rec?.lastSync || null,
    statusLabel: !env.configured
      ? 'Credentials Pending'
      : rec?.connected && cfg.accountEmail
      ? 'Connected'
      : 'Client Consent Pending',
    meetings: teamsMeetings,
  });
}
