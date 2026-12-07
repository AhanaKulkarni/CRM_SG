import { NextResponse } from 'next/server';
import crypto from 'crypto';
import { getSessionUser } from '@/lib/auth';
import { getPublicRequestUrl } from '@/lib/plivoWebhook';
import { getTeamsEnvStatus, TEAMS_EXPECTED_ACCOUNT, TEAMS_SCOPES } from '@/lib/teams';

export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
  const user = await getSessionUser();
  if (!user || (user.role !== 'Admin' && user.role !== 'Developer')) {
    return NextResponse.json({ error: 'Admin or Developer access required.' }, { status: 403 });
  }

  const env = getTeamsEnvStatus();
  if (!env.configured) {
    return NextResponse.json(
      {
        error: `Azure App Registration credentials missing: ${env.missing.join(', ')}`,
        missingEnv: env.missing,
      },
      { status: 400 }
    );
  }

  const pub = new URL(getPublicRequestUrl(req));
  const redirectUri =
    process.env.MS_TEAMS_REDIRECT_URI || `${pub.protocol}//${pub.host}/api/integrations/teams/callback`;
  const state = crypto.randomBytes(16).toString('hex');

  const authUrl = new URL(`https://login.microsoftonline.com/${env.tenantId}/oauth2/v2.0/authorize`);
  authUrl.searchParams.set('client_id', env.clientId);
  authUrl.searchParams.set('response_type', 'code');
  authUrl.searchParams.set('redirect_uri', redirectUri);
  authUrl.searchParams.set('response_mode', 'query');
  authUrl.searchParams.set('scope', TEAMS_SCOPES);
  authUrl.searchParams.set('login_hint', TEAMS_EXPECTED_ACCOUNT);
  authUrl.searchParams.set('prompt', 'consent');
  authUrl.searchParams.set('state', state);

  return NextResponse.redirect(authUrl.toString());
}
