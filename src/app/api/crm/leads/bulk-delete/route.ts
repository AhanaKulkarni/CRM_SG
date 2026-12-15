import { NextResponse } from 'next/server';
import { getSessionUser } from '@/lib/auth';
import { dbRepo } from '@/db/repo';
import { prisma, isPostgresConfigured } from '@/lib/prisma';

export async function POST(request: Request) {
  const user = await getSessionUser();
  if (!user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  if (user.role !== 'Admin' && user.role !== 'Developer') {
    return NextResponse.json(
      { error: 'Forbidden: Only Admin or Developer can bulk delete or restore leads.' },
      { status: 403 }
    );
  }

  try {
    const body = await request.json();
    const rawIds = Array.isArray(body?.leadIds) ? body.leadIds : [];
    const leadIds: string[] = Array.from(
      new Set(rawIds.map((id: any) => String(id || '').trim()).filter(Boolean))
    );
    const mode: 'soft' | 'restore' | 'permanent' =
      body?.mode === 'restore' || body?.mode === 'permanent' ? body.mode : 'soft';

    if (leadIds.length === 0) {
      return NextResponse.json({ error: 'No lead IDs provided.' }, { status: 400 });
    }

    const nowIso = new Date().toISOString();
    let processed = 0;

    if (isPostgresConfigured()) {
      const CHUNK = 500;
      for (let i = 0; i < leadIds.length; i += CHUNK) {
        const chunk = leadIds.slice(i, i + CHUNK);
        if (mode === 'soft') {
          const res = await prisma.lead.updateMany({
            where: {
              id: { in: chunk },
              OR: [{ deletedAt: null }, { deletedAt: '' }],
            },
            data: {
              deletedAt: nowIso,
              deletedBy: user.name,
            },
          });
          processed += res.count;
        } else if (mode === 'restore') {
          const res = await prisma.lead.updateMany({
            where: {
              id: { in: chunk },
              deletedAt: { not: '' },
              NOT: { deletedAt: null },
            },
            data: {
              deletedAt: '',
              deletedBy: '',
            },
          });
          processed += res.count;
        } else {
          // Permanent deletion ONLY removes leads already in Trash; calls, recordings & notes stay intact.
          const res = await prisma.lead.deleteMany({
            where: {
              id: { in: chunk },
              deletedAt: { not: '' },
              NOT: { deletedAt: null },
            },
          });
          processed += res.count;
        }
      }
    } else {
      for (const id of leadIds) {
        const existing = await dbRepo.find('leads', (l: any) => l.id === id);
        if (!existing) continue;
        if (mode === 'soft') {
          if (!existing.deletedAt) {
            await dbRepo.update('leads', id, { deletedAt: nowIso, deletedBy: user.name });
            processed++;
          }
        } else if (mode === 'restore') {
          if (existing.deletedAt) {
            await dbRepo.update('leads', id, { deletedAt: '', deletedBy: '' });
            processed++;
          }
        } else if (existing.deletedAt) {
          const ok = await dbRepo.delete('leads', id);
          if (ok) processed++;
        }
      }
    }

    const actionLabel =
      mode === 'restore'
        ? 'restored leads from Trash'
        : mode === 'permanent'
          ? 'permanently deleted leads from Trash'
          : 'moved leads to Trash';

    await dbRepo.insert('activityLogs', {
      who: user.name,
      what: actionLabel,
      target: `${processed} lead(s)`,
      type: 'leads',
      time: nowIso,
    });

    return NextResponse.json({
      success: true,
      mode,
      requested: leadIds.length,
      processed,
      skipped: Math.max(0, leadIds.length - processed),
    });
  } catch (err: any) {
    return NextResponse.json(
      { error: err?.message || 'Bulk lead delete operation failed' },
      { status: err?.statusCode || 500 }
    );
  }
}
