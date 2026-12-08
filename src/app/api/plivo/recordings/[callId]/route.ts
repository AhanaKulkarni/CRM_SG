import { NextResponse } from 'next/server';
import { getSessionUser } from '@/lib/auth';
import { dbRepo } from '@/db/repo';
import { fetchPlivoRecordingsForCall, fetchPlivoRecordingStream } from '@/lib/plivo';
import { getAuthorizedPlivoCallerId } from '@/lib/rbac';

export const dynamic = 'force-dynamic';

export async function GET(
  req: Request,
  { params }: { params: { callId: string } }
) {
  const user = await getSessionUser();
  if (!user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const calls = (await dbRepo.get('callLogs')) || [];
  const call = calls.find(
    (c: any) => c.id === params.callId || c.providerCallId === params.callId
  );

  if (!call) {
    return NextResponse.json({ error: 'Call record not found' }, { status: 404 });
  }

  // Enforce RBAC: Admin & Developer access all; Callers access only their own or assigned DID's recordings
  const isPrivileged = user.role === 'Admin' || user.role === 'Developer';
  const auth = getAuthorizedPlivoCallerId(user);
  const myDidDigits = auth.authorized ? String(auth.callerId).replace(/\D/g, '').slice(-10) : '';
  const isOwner =
    call.employeeId === user.id ||
    call.agent === user.name ||
    (myDidDigits && String(call.callerId || '').replace(/\D/g, '').slice(-10) === myDidDigits);

  if (!isPrivileged && !isOwner) {
    return NextResponse.json({ error: 'Forbidden: recording access restricted' }, { status: 403 });
  }

  let rawUrl = call.providerRecordingUrl;
  if (!rawUrl) {
    const synced =
      (await fetchPlivoRecordingsForCall(call.providerCallId)) ||
      (call.bLegCallUuid ? await fetchPlivoRecordingsForCall(call.bLegCallUuid) : null);
    if (synced?.recordingUrl) {
      rawUrl = synced.recordingUrl;
      await dbRepo.update('callLogs', call.id, {
        providerRecordingUrl: synced.recordingUrl,
        recordingUrl: `/api/plivo/recordings/${call.id}`,
        recordingDuration: synced.recordingDuration || call.recordingDuration || 0,
        recordingStatus: 'Available',
      });
    }
  }
  if (!rawUrl) {
    return NextResponse.json({ error: 'Recording not available yet' }, { status: 404 });
  }

  try {
    const rangeHeader = req.headers.get('range');
    let upstream = await fetchPlivoRecordingStream(rawUrl, rangeHeader);

    // If stored Plivo URL expired or moved (403/404/410), refresh fresh URL from Plivo API once
    if (!upstream.ok && [403, 404, 410].includes(upstream.status)) {
      const refreshed =
        (await fetchPlivoRecordingsForCall(call.providerCallId)) ||
        (call.bLegCallUuid ? await fetchPlivoRecordingsForCall(call.bLegCallUuid) : null);
      if (refreshed?.recordingUrl) {
        rawUrl = refreshed.recordingUrl;
        await dbRepo.update('callLogs', call.id, {
          providerRecordingUrl: rawUrl,
          recordingUrl: `/api/plivo/recordings/${call.id}`,
          recordingStatus: 'Available',
        });
        upstream = await fetchPlivoRecordingStream(rawUrl, rangeHeader);
      }
    }

    if (!upstream.ok || !upstream.body) {
      await dbRepo.update('callLogs', call.id, { recordingStatus: 'Failed' }).catch(() => {});
      return NextResponse.json({ error: 'Unable to retrieve recording stream' }, { status: 502 });
    }

    const urlObj = new URL(req.url);
    const isDownload = urlObj.searchParams.get('download') === '1';
    const contentType = upstream.headers.get('content-type') || 'audio/mpeg';
    const contentLength = upstream.headers.get('content-length');
    const contentRange = upstream.headers.get('content-range');
    const ext = contentType.includes('wav') ? 'wav' : 'mp3';

    const headers: Record<string, string> = {
      'Content-Type': contentType,
      'Accept-Ranges': upstream.headers.get('accept-ranges') || 'bytes',
      'Cache-Control': 'private, no-store',
    };
    if (contentLength) headers['Content-Length'] = contentLength;
    if (contentRange) headers['Content-Range'] = contentRange;
    if (isDownload) {
      headers['Content-Disposition'] = `attachment; filename="call_${call.providerCallId || call.id}.${ext}"`;
    }

    return new NextResponse(upstream.body, {
      status: upstream.status === 206 ? 206 : 200,
      headers,
    });
  } catch (err: any) {
    return NextResponse.json(
      { error: err?.message || 'Error streaming private recording' },
      { status: 500 }
    );
  }
}
