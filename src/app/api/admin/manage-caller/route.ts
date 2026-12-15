import { NextResponse } from 'next/server';
import bcrypt from 'bcryptjs';
import { getSessionUser } from '@/lib/auth';
import { dbRepo } from '@/db/repo';
import { prisma, isPostgresConfigured } from '@/lib/prisma';

export async function POST(request: Request) {
  try {
    const session = await getSessionUser();
    if (!session || (session.role !== 'Admin' && session.role !== 'Developer')) {
      return NextResponse.json({ error: 'Unauthorized. Admin or Developer access required.' }, { status: 403 });
    }

    const body = await request.json();
    const {
      userId,
      employeeId,
      currentEmail,
      newName,
      newEmail,
      newPhone,
      newDesignation,
      operationalCompany,
      newPassword,
      status,
    } = body || {};

    const users = await dbRepo.get('authorisedUsers');
    const employees = await dbRepo.get('employees');

    let targetEmp =
      employees.find((e: any) => employeeId && e.id === employeeId) ||
      employees.find((e: any) => currentEmail && e.email?.toLowerCase() === String(currentEmail).trim().toLowerCase()) ||
      null;

    let targetUser =
      users.find((u: any) => userId && u.id === userId) ||
      users.find((u: any) => currentEmail && u.email?.toLowerCase() === String(currentEmail).trim().toLowerCase()) ||
      (targetEmp?.email
        ? users.find((u: any) => u.email?.toLowerCase() === String(targetEmp.email).trim().toLowerCase())
        : null) ||
      null;

    if (!targetUser && !targetEmp) {
      return NextResponse.json({ error: 'Employee or user account not found.' }, { status: 404 });
    }

    const targetRole = targetUser?.role || targetEmp?.role || 'Caller';
    const isSelf = Boolean(targetUser?.id && targetUser.id === session.id);
    if (targetRole === 'Developer' && session.role !== 'Developer') {
      return NextResponse.json({ error: 'Forbidden: Only Developer can modify Developer accounts.' }, { status: 403 });
    }
    const isSensitiveOtherAdminChange =
      targetRole === 'Admin' &&
      session.role !== 'Developer' &&
      !isSelf &&
      Boolean(newPassword || (newEmail && newEmail !== targetUser?.email) || (status && status !== targetUser?.status));
    if (isSensitiveOtherAdminChange) {
      return NextResponse.json(
        { error: 'Forbidden: Only Developer can reset passwords or change email/status for another Admin account.' },
        { status: 403 }
      );
    }

    const changes: string[] = [];
    const userPatch: Record<string, any> = {};
    const empPatch: Record<string, any> = {};

    const oldName = targetUser?.name || targetEmp?.name || '';
    const trimmedName = typeof newName === 'string' ? newName.trim() : '';
    if (trimmedName && trimmedName !== oldName) {
      userPatch.name = trimmedName;
      empPatch.name = trimmedName;
      changes.push(`name (${oldName} → ${trimmedName})`);
    }

    const oldEmail = (targetUser?.email || targetEmp?.email || '').trim().toLowerCase();
    const cleanNewEmail = typeof newEmail === 'string' ? newEmail.trim().toLowerCase() : '';
    if (cleanNewEmail && cleanNewEmail !== oldEmail) {
      const collision = users.find((u: any) => u.email?.toLowerCase() === cleanNewEmail && u.id !== targetUser?.id);
      if (collision) {
        return NextResponse.json({ error: 'Another account already uses that login email.' }, { status: 409 });
      }
      userPatch.email = cleanNewEmail;
      empPatch.email = cleanNewEmail;
      changes.push(`email (${oldEmail} → ${cleanNewEmail})`);
    }

    if (typeof newPhone === 'string' && newPhone.trim() !== (targetUser?.phone || targetEmp?.phone || '')) {
      userPatch.phone = newPhone.trim();
      empPatch.phone = newPhone.trim();
      changes.push('phone updated');
    }

    if (typeof newDesignation === 'string' && newDesignation.trim() && newDesignation.trim() !== (targetUser?.designation || targetEmp?.designation || '')) {
      userPatch.designation = newDesignation.trim();
      empPatch.designation = newDesignation.trim();
      changes.push('designation updated');
    }

    if (typeof operationalCompany === 'string' && ['', 'BrainNeti', 'StartAppGuru'].includes(operationalCompany.trim())) {
      const nextComp = operationalCompany.trim();
      if (nextComp !== (targetUser?.operationalCompany || targetEmp?.operationalCompany || '')) {
        userPatch.operationalCompany = nextComp;
        empPatch.operationalCompany = nextComp;
        changes.push(`company → ${nextComp || 'Unassigned'}`);
      }
    }

    let passwordReset = false;
    if (typeof newPassword === 'string' && newPassword.length > 0) {
      if (newPassword.length < 4) {
        return NextResponse.json({ error: 'Password must be at least 4 characters.' }, { status: 400 });
      }
      userPatch.passwordHash = bcrypt.hashSync(newPassword, 10);
      passwordReset = true;
      changes.push('password reset');
    }

    if (typeof status === 'string' && ['Active', 'Inactive', 'Suspended', 'On Leave'].includes(status)) {
      if (status !== (targetUser?.status || targetEmp?.status)) {
        userPatch.status = status;
        empPatch.status = status;
        changes.push(`status → ${status}`);
      }
    }

    if (changes.length === 0) {
      return NextResponse.json({ error: 'No changes submitted.' }, { status: 400 });
    }

    if (targetUser && Object.keys(userPatch).length > 0) {
      await dbRepo.update('authorisedUsers', targetUser.id, userPatch);
    }
    if (targetEmp && Object.keys(empPatch).length > 0) {
      await dbRepo.update('employees', targetEmp.id, empPatch);
    }

    // Keep lead owner, call agent, and session attendance display names synchronized when display name changes
    if ((userPatch.name || empPatch.name) && oldName) {
      const nextDisplayName = userPatch.name || empPatch.name;
      const leads = await dbRepo.get('leads');
      const matchingLeads = leads.filter(
        (l: any) =>
          (targetUser?.id && l.assignedCallerId === targetUser.id) ||
          (targetEmp?.id && l.assignedCallerId === targetEmp.id) ||
          l.owner === oldName
      );
      for (const lead of matchingLeads) {
        await dbRepo.update('leads', lead.id, { owner: nextDisplayName });
      }

      const calls = await dbRepo.get('callLogs');
      const matchingCalls = (calls || []).filter(
        (c: any) =>
          (targetUser?.id && c.employeeId === targetUser.id) ||
          (targetEmp?.id && c.employeeId === targetEmp.id) ||
          c.agent === oldName
      );
      for (const c of matchingCalls) {
        await dbRepo.update('callLogs', c.id, { agent: nextDisplayName });
      }

      if (isPostgresConfigured()) {
        const ids = [targetUser?.id, targetEmp?.id].filter(Boolean) as string[];
        await prisma.employeeSession
          .updateMany({
            where: {
              OR: [
                ...(ids.length > 0 ? [{ userId: { in: ids } }] : []),
                ...(oldEmail ? [{ email: oldEmail }] : []),
                { employeeName: oldName },
              ],
            },
            data: { employeeName: nextDisplayName },
          })
          .catch(() => {});
      }
    }

    // Invalidate active DB sessions on password reset or deactivation
    if ((passwordReset || (userPatch.status && userPatch.status !== 'Active')) && targetUser?.id) {
      const userSessions = await dbRepo.filter('sessions', (s: any) => s.userId === targetUser.id);
      for (const s of userSessions) {
        await dbRepo.delete('sessions', s.id);
      }
    }

    const audit = await dbRepo.insert('activityLogs', {
      who: session.name,
      what: `updated account: ${changes.join(', ')}`,
      target: cleanNewEmail || oldEmail || trimmedName || oldName,
      type: 'admin_audit',
      time: new Date().toISOString(),
    });

    return NextResponse.json({
      success: true,
      changes,
      passwordReset,
      audit,
      user: {
        id: targetUser?.id || targetEmp?.id,
        name: userPatch.name || oldName,
        email: userPatch.email || oldEmail,
        status: userPatch.status || targetUser?.status || targetEmp?.status || 'Active',
      },
    });
  } catch (error: any) {
    return NextResponse.json({ error: error.message || 'Failed to update caller account.' }, { status: 500 });
  }
}
