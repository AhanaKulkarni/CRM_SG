import { NextResponse } from 'next/server';
import { getSessionUser } from '@/lib/auth';
import { dbRepo } from '@/db/repo';

function parseReminderIstTimestamp(due?: string, time?: string): number | null {
  if (!due) return null;
  const hhmm = /^\d{2}:\d{2}/.test(time || '') ? time!.slice(0, 5) : '09:00';
  const isoIst = `${due.slice(0, 10)}T${hhmm}:00+05:30`;
  const ts = new Date(isoIst).getTime();
  return Number.isNaN(ts) ? null : ts;
}

async function processDueReminders(req?: Request) {
  try {
    const isCron = Boolean(req?.headers.get('x-vercel-cron'));
    const session = isCron ? null : await getSessionUser();
    if (!isCron && !session) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const [reminders, users, notifications] = await Promise.all([
      dbRepo.get('reminders'),
      dbRepo.get('authorisedUsers'),
      dbRepo.get('notifications'),
    ]);

    const now = Date.now();
    const thirtyMinsMs = 30 * 60 * 1000;

    const dueReminders = (reminders || []).filter((r: any) => {
      if (r.done) return false;
      const ts = parseReminderIstTimestamp(r.due, r.time);
      if (ts === null) return false;
      return ts - now <= thirtyMinsMs;
    });

    // Persist deduplicated in-app notifications server-side even when callers are logged out
    let inAppCreated = 0;
    for (const r of dueReminders.slice(0, 100)) {
      const notifId = `notif-rem-${r.id}`;
      const exists = (notifications || []).some((n: any) => n.id === notifId);
      if (!exists) {
        const isOverdue = (parseReminderIstTimestamp(r.due, r.time) || now) < now;
        await dbRepo.insert('notifications', {
          id: notifId,
          title: isOverdue ? `Overdue follow-up: ${r.title}` : `Upcoming follow-up: ${r.title}`,
          body: `${r.related ? `${r.related} · ` : ''}Owner: ${r.owner || 'Unassigned'} · Due ${r.due} ${r.time || '11:00'} IST`,
          type: 'followup_reminder',
          read: false,
          time: new Date().toISOString(),
        }).catch(() => {});
        inAppCreated++;
      }
    }

    const resendKey = process.env.RESEND_API_KEY;
    const fromEmail = process.env.REMINDER_FROM_EMAIL || 'AetherX CRM <onboarding@resend.dev>';

    if (!resendKey) {
      return NextResponse.json({
        success: true,
        emailStatus: 'Not Configured',
        dueCount: dueReminders.length,
        sent: 0,
        failed: 0,
        results: dueReminders.map((r: any) => ({
          id: r.id,
          title: r.title,
          emailStatus: 'Not Configured',
        })),
        message: 'Email provider (RESEND_API_KEY) is not configured. In-app reminders remain active.',
      });
    }

    let sent = 0;
    let failed = 0;
    const results: Array<{ id: string; title: string; emailStatus: 'Sent' | 'Failed'; error?: string }> = [];

    for (const r of dueReminders) {
      if (r.emailStatus === 'Sent') {
        results.push({ id: r.id, title: r.title, emailStatus: 'Sent' });
        continue;
      }

      const ownerUser = (users || []).find(
        (u: any) => u.name === r.owner || u.email?.toLowerCase() === String(r.owner || '').toLowerCase()
      );
      const toEmail = ownerUser?.email;

      if (!toEmail || !toEmail.includes('@')) {
        failed++;
        results.push({ id: r.id, title: r.title, emailStatus: 'Failed', error: 'No valid recipient email for owner' });
        continue;
      }

      try {
        const res = await fetch('https://api.resend.com/emails', {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${resendKey}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            from: fromEmail,
            to: [toEmail],
            subject: `Follow-up Reminder: ${r.title}`,
            text: `Reminder due ${r.due} at ${r.time || '11:00'} IST.\n\nTitle: ${r.title}\nOwner: ${r.owner || 'Unassigned'}`,
          }),
        });

        if (!res.ok) {
          const errText = await res.text().catch(() => `HTTP ${res.status}`);
          failed++;
          results.push({ id: r.id, title: r.title, emailStatus: 'Failed', error: errText.slice(0, 120) });
        } else {
          sent++;
          results.push({ id: r.id, title: r.title, emailStatus: 'Sent' });
        }
      } catch (err: any) {
        failed++;
        results.push({ id: r.id, title: r.title, emailStatus: 'Failed', error: err?.message || 'Network error' });
      }
    }

    return NextResponse.json({
      success: true,
      emailStatus: failed > 0 && sent === 0 ? 'Failed' : sent > 0 ? 'Sent' : 'Not Configured',
      dueCount: dueReminders.length,
      inAppCreated,
      sent,
      failed,
      results,
    });
  } catch (error: any) {
    return NextResponse.json({ error: error?.message || 'Failed to process reminder notifications' }, { status: 500 });
  }
}

export async function GET(req: Request) {
  return processDueReminders(req);
}

export async function POST(req: Request) {
  return processDueReminders(req);
}
