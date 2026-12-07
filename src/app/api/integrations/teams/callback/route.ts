import { NextResponse } from 'next/server';
import { getSessionUser } from '@/lib/auth';
import { dbRepo } from '@/db/repo';
import { getPublicRequestUrl } from '@/lib/plivoWebhook';
import { getTeamsEnvStatus, saveTeamsIntegrationRecord, TEAMS_SCOPES } from '@/lib/teams';

export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
  const user = await getSessionUser();
  const url = new URL(getPublicRequestUrl(req));
  const baseOrigin = `${url.protocol}//${url.host}`;
  const backUrl = new URL(`${baseOrigin}/app/integrations`);
  backUrl.searchParams.set('tab', 'Microsoft Teams');

  const errorParam = url.searchParams.get('error');
  const errorDesc = url.searchParams.get('error_description');
  if (errorParam) {
    backUrl.searchParams.set('teamsError', errorDesc || errorParam);
    return NextResponse.redirect(backUrl.toString());
  }

  const code = url.searchParams.get('code');
  if (!code) {
    backUrl.searchParams.set('teamsError', 'Missing authorization code from Microsoft.');
    return NextResponse.redirect(backUrl.toString());
  }

  const env = getTeamsEnvStatus();
  if (!env.configured) {
    backUrl.searchParams.set('teamsError', `Missing ${env.missing.join(', ')}`);
    return NextResponse.redirect(backUrl.toString());
  }

  const redirectUri = process.env.MS_TEAMS_REDIRECT_URI || `${baseOrigin}/api/integrations/teams/callback`;
  const tokenRes = await fetch(`https://login.microsoftonline.com/${env.tenantId}/oauth2/v2.0/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: env.clientId,
      client_secret: env.clientSecret,
      code,
      redirect_uri: redirectUri,
      grant_type: 'authorization_code',
      scope: TEAMS_SCOPES,
    }),
  });
  const tokenJson = await tokenRes.json().catch(() => ({}));
  if (!tokenRes.ok || !tokenJson.access_token) {
    backUrl.searchParams.set(
      'teamsError',
      tokenJson.error_description || tokenJson.error || 'Microsoft token exchange failed.'
    );
    return NextResponse.redirect(backUrl.toString());
  }

  const meRes = await fetch('https://graph.microsoft.com/v1.0/me', {
    headers: { Authorization: `Bearer ${tokenJson.access_token}` },
  });
  const me = await meRes.json().catch(() => ({}));
  const accountEmail = me.mail || me.userPrincipalName || '';
  const accountName = me.displayName || accountEmail;

  await saveTeamsIntegrationRecord({
    connected: true,
    config: {
      accountEmail,
      accountName,
      scope: tokenJson.scope || TEAMS_SCOPES,
      accessToken: tokenJson.access_token,
      refreshToken: tokenJson.refresh_token || '',
      expiresAt: Date.now() + Number(tokenJson.expires_in || 3600) * 1000,
    },
  });

  if (user) {
    await dbRepo.insert('activityLogs', {
      who: user.name,
      what: 'connected Microsoft Teams M365 account',
      target: accountEmail || 'Microsoft 365',
      type: 'integration',
      time: new Date().toISOString(),
    });
  }

  backUrl.searchParams.set('teams', 'connected');
  return NextResponse.redirect(backUrl.toString());
}
