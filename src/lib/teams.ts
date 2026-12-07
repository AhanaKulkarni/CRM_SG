import { dbRepo } from '@/db/repo';

export const TEAMS_EXPECTED_ACCOUNT = 'info@startappguru.com';
export const TEAMS_SCOPES = [
  'openid',
  'profile',
  'email',
  'offline_access',
  'User.Read',
  'Calendars.ReadWrite',
  'OnlineMeetings.ReadWrite',
].join(' ');

export function getTeamsEnvStatus() {
  const clientId = process.env.MS_TEAMS_CLIENT_ID || '';
  const clientSecret = process.env.MS_TEAMS_CLIENT_SECRET || '';
  const tenantId = process.env.MS_TEAMS_TENANT_ID || 'common';
  const missing: string[] = [];
  if (!clientId) missing.push('MS_TEAMS_CLIENT_ID');
  if (!clientSecret) missing.push('MS_TEAMS_CLIENT_SECRET');
  return {
    configured: missing.length === 0,
    clientId,
    clientSecret,
    tenantId,
    missing,
  };
}

export async function getTeamsIntegrationRecord() {
  const list = (await dbRepo.get('integrations')) || [];
  return list.find((i: any) => i.id === 'int-teams' || i.name === 'Microsoft Teams') || null;
}

export async function saveTeamsIntegrationRecord(patch: {
  connected: boolean;
  config: Record<string, any>;
  lastSync?: string | null;
}) {
  const existing = await getTeamsIntegrationRecord();
  if (existing) {
    return await dbRepo.update('integrations', existing.id, {
      name: 'Microsoft Teams',
      connected: patch.connected,
      config: { ...(existing.config || {}), ...patch.config },
      lastSync: patch.lastSync !== undefined ? patch.lastSync : new Date().toISOString(),
    });
  }
  return await dbRepo.insert('integrations', {
    id: 'int-teams',
    name: 'Microsoft Teams',
    connected: patch.connected,
    config: patch.config,
    lastSync: patch.lastSync || new Date().toISOString(),
  });
}

export async function refreshTeamsAccessToken(): Promise<{
  ok: boolean;
  accessToken?: string;
  error?: string;
  consentRequired?: boolean;
}> {
  const env = getTeamsEnvStatus();
  if (!env.configured) {
    return {
      ok: false,
      error: `Missing Azure Entra environment variables: ${env.missing.join(', ')}`,
    };
  }
  const rec = await getTeamsIntegrationRecord();
  const cfg = rec?.config || {};
  if (!rec?.connected || (!cfg.accessToken && !cfg.refreshToken)) {
    return {
      ok: false,
      consentRequired: true,
      error: `Microsoft 365 (${TEAMS_EXPECTED_ACCOUNT}) is not connected yet. Click "Connect Microsoft 365" to authenticate.`,
    };
  }

  const expiresAt = Number(cfg.expiresAt || 0);
  if (cfg.accessToken && Date.now() < expiresAt - 60_000) {
    return { ok: true, accessToken: cfg.accessToken };
  }

  if (!cfg.refreshToken) {
    return {
      ok: false,
      consentRequired: true,
      error: 'Microsoft OAuth session expired without refresh token. Please reconnect and grant offline_access consent.',
    };
  }

  const tokenRes = await fetch(`https://login.microsoftonline.com/${env.tenantId}/oauth2/v2.0/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: env.clientId,
      client_secret: env.clientSecret,
      grant_type: 'refresh_token',
      refresh_token: cfg.refreshToken,
      scope: TEAMS_SCOPES,
    }),
  });
  const tokenJson = await tokenRes.json().catch(() => ({}));
  if (!tokenRes.ok || !tokenJson.access_token) {
    return {
      ok: false,
      consentRequired: true,
      error: tokenJson.error_description || tokenJson.error || 'Failed to refresh Microsoft access token.',
    };
  }

  await saveTeamsIntegrationRecord({
    connected: true,
    config: {
      accessToken: tokenJson.access_token,
      refreshToken: tokenJson.refresh_token || cfg.refreshToken,
      expiresAt: Date.now() + Number(tokenJson.expires_in || 3600) * 1000,
    },
  });

  return { ok: true, accessToken: tokenJson.access_token };
}
