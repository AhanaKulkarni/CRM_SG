import { NextResponse } from 'next/server';
import { getSessionUser } from '@/lib/auth';
import { dbRepo } from '@/db/repo';
import { refreshTeamsAccessToken, saveTeamsIntegrationRecord } from '@/lib/teams';

export async function POST(request: Request) {
  const user = await getSessionUser();
  if (!user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const body = await request.json().catch(() => ({}));
  if (body?.action === 'disconnect') {
    if (user.role !== 'Admin' && user.role !== 'Developer') {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
    }
    await saveTeamsIntegrationRecord({
      connected: false,
      config: { accessToken: '', refreshToken: '', expiresAt: 0 },
    });
    return NextResponse.json({ success: true, disconnected: true });
  }

  const {
    leadId,
    subject,
    date,
    startTime,
    endTime,
    parentEmails = [],
    counsellorEmails = [],
    notes = '',
  } = body || {};

  if (!subject || !date || !startTime) {
    return NextResponse.json({ error: 'Subject, date, and startTime are required.' }, { status: 400 });
  }

  const tokenResult = await refreshTeamsAccessToken();
  if (!tokenResult.ok || !tokenResult.accessToken) {
    return NextResponse.json(
      {
        error: tokenResult.error,
        consentRequired: Boolean(tokenResult.consentRequired),
      },
      { status: 400 }
    );
  }

  const toEmailList = (v: any): string[] =>
    (Array.isArray(v) ? v : String(v || '').split(','))
      .map((s) => String(s || '').trim())
      .filter((s) => s.includes('@'));

  const parents = toEmailList(parentEmails);
  const counsellors = toEmailList(counsellorEmails);
  const allEmails = Array.from(new Set([...parents, ...counsellors]));

  const startIso = `${date}T${startTime.slice(0, 5)}:00`;
  let endHhMm = endTime ? endTime.slice(0, 5) : '';
  if (!endHhMm) {
    const [h, m] = startTime.slice(0, 5).split(':').map(Number);
    const total = (h * 60 + m + 30) % (24 * 60);
    endHhMm = `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`;
  }
  const endIso = `${date}T${endHhMm}:00`;

  const graphRes = await fetch('https://graph.microsoft.com/v1.0/me/events', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${tokenResult.accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      subject,
      body: {
        contentType: 'Text',
        content: notes || `Scheduled via AetherX CRM by ${user.name}.`,
      },
      start: { dateTime: startIso, timeZone: 'Asia/Kolkata' },
      end: { dateTime: endIso, timeZone: 'Asia/Kolkata' },
      attendees: allEmails.map((address) => ({
        emailAddress: { address },
        type: 'required',
      })),
      isOnlineMeeting: true,
      onlineMeetingProvider: 'teamsForBusiness',
    }),
  });

  const graphJson = await graphRes.json().catch(() => ({}));
  if (!graphRes.ok) {
    const msg = graphJson?.error?.message || `Microsoft Graph error (${graphRes.status})`;
    const isLicenseOrConsent =
      graphRes.status === 403 ||
      msg.toLowerCase().includes('license') ||
      msg.toLowerCase().includes('mailbox') ||
      msg.toLowerCase().includes('permission') ||
      msg.toLowerCase().includes('consent');
    return NextResponse.json(
      {
        error: msg,
        consentOrLicenseRequired: isLicenseOrConsent,
      },
      { status: graphRes.status >= 400 ? graphRes.status : 400 }
    );
  }

  const joinUrl = graphJson?.onlineMeeting?.joinUrl || graphJson?.webLink || '';
  const lead = leadId ? (await dbRepo.get('leads')).find((l: any) => l.id === leadId) : null;

  const calEvent = await dbRepo.insert('calendarEvents', {
    title: subject,
    date,
    time: startTime.slice(0, 5),
    type: 'Teams Meeting',
    attendees: [...allEmails, ...(lead?.name ? [`Lead:${lead.name}`] : [])],
    location: joinUrl || 'Microsoft Teams',
    notes: `${leadId ? `LeadID:${leadId} · ` : ''}GraphEvent:${graphJson.id || ''} · ${notes}`.trim(),
  });

  await dbRepo.insert('activityLogs', {
    who: user.name,
    what: `scheduled Teams meeting (${allEmails.length} invitee(s))`,
    target: lead?.name || subject,
    type: 'meeting',
    time: new Date().toISOString(),
  });

  return NextResponse.json({
    success: true,
    joinUrl,
    graphEventId: graphJson.id,
    event: calEvent,
  });
}
