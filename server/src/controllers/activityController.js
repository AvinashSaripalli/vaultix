const prisma = require('../config/prisma');

const { getVaultAccess, getFolderAccess } = require('../utils/permissions');

const getAllActivityLogs = async (req, res) => {
  try {
    const isAdmin = ['SUPER_ADMIN', 'ADMIN'].includes(req.user.role);
    const { departmentId } = req.query;

    let whereClause = isAdmin ? {} : { userId: req.user.id };

    if (departmentId && isAdmin) {
      const memberIds = (
        await prisma.departmentMember.findMany({
          where: { departmentId },
          select: { userId: true },
        })
      ).map((m) => m.userId);

      whereClause = { userId: { in: memberIds } };
    }

    const logs = await prisma.activityLog.findMany({
      where: whereClause,
      orderBy: {
        createdAt: 'desc',
      },
      include: {
        user: {
          select: {
            id: true,
            fullName: true,
            email: true,
            role: true,
          },
        },
      },
    });

    const filtered = isAdmin
      ? logs.filter(
          (log) =>
            !(
              (log.metadata?.personalVault || log.metadata?.vaultType === 'PERSONAL') &&
              log.userId !== req.user.id
            )
        )
      : logs;

    const passwordTargetIds = new Set();
    const folderTargetIds = new Set();
    const vaultTargetIds = new Set();
    const deptTargetIds = new Set();
    const userTargetIds = new Set();

    for (const l of filtered) {
      if (!l.targetId) continue;
      if (l.targetType === 'PasswordEntry' || l.targetId.startsWith('PWD-')) {
        passwordTargetIds.add(l.targetId);
      } else if (l.targetType === 'Folder' || l.targetId.startsWith('FLD-')) {
        folderTargetIds.add(l.targetId);
      } else if (l.targetType === 'Vault' || l.targetId.startsWith('VLT-')) {
        vaultTargetIds.add(l.targetId);
      } else if (l.targetType === 'Department' || l.targetId.startsWith('DEPT-')) {
        deptTargetIds.add(l.targetId);
      } else if (l.targetType === 'User' || l.targetId.startsWith('USR-')) {
        userTargetIds.add(l.targetId);
      }
    }

    const [items, folders, vaults, depts, targetUsers] = await Promise.all([
      passwordTargetIds.size > 0
        ? prisma.passwordEntry.findMany({
            where: { id: { in: [...passwordTargetIds] } },
            select: {
              id: true,
              type: true,
              name: true,
              vault: { select: { name: true, type: true } },
              folder: { select: { name: true } },
            },
          })
        : [],
      folderTargetIds.size > 0
        ? prisma.folder.findMany({
            where: { id: { in: [...folderTargetIds] } },
            select: { id: true, name: true },
          })
        : [],
      vaultTargetIds.size > 0
        ? prisma.vault.findMany({
            where: { id: { in: [...vaultTargetIds] } },
            select: { id: true, name: true, type: true },
          })
        : [],
      deptTargetIds.size > 0
        ? prisma.department.findMany({
            where: { id: { in: [...deptTargetIds] } },
            select: { id: true, name: true },
          })
        : [],
      userTargetIds.size > 0
        ? prisma.user.findMany({
            where: { id: { in: [...userTargetIds] } },
            select: { id: true, fullName: true, email: true },
          })
        : [],
    ]);

    const itemMap = new Map(items.map((i) => [i.id, i]));
    const folderMap = new Map(folders.map((f) => [f.id, f]));
    const vaultMap = new Map(vaults.map((v) => [v.id, v]));
    const deptMap = new Map(depts.map((d) => [d.id, d]));
    const userMap = new Map(targetUsers.map((u) => [u.id, u]));

    for (const log of filtered) {
      const meta = log.metadata || {};
      if (log.targetType === 'POLICY' || log.action === 'UPDATE_ORGANIZATION_POLICY') {
        log.metadata = {
          ...meta,
          name: meta.name || 'System Settings',
          currentName: 'System Settings',
        };
      } else if (log.action === 'EXPORT_PASSWORDS' || log.action === 'IMPORT_PASSWORDS') {
        const scopeName =
          meta.personalVault || meta.vaultType === 'PERSONAL'
            ? 'Personal Vault'
            : meta.vaultName || 'Company Vault';
        log.metadata = {
          ...meta,
          name: meta.name || scopeName,
          currentName: meta.currentName || scopeName,
        };
      } else if (log.targetId && itemMap.has(log.targetId)) {
        const item = itemMap.get(log.targetId);
        const currentName = item.name;
        const historicalName = meta.name;
        const wasRenamed = Boolean(historicalName && currentName && historicalName !== currentName);
        const resolvedVaultType = meta.vaultType || item.vault?.type;

        log.metadata = {
          ...meta,
          itemType: meta.itemType || item.type,
          vaultType: resolvedVaultType,
          personalVault: meta.personalVault ?? resolvedVaultType === 'PERSONAL',
          folderName: meta.folderName || item.folder?.name || null,
          currentName,
          ...(wasRenamed
            ? {
                wasRenamed: true,
                historicalName,
              }
            : {}),
        };
      } else if (log.targetId && folderMap.has(log.targetId)) {
        const f = folderMap.get(log.targetId);
        log.metadata = {
          ...meta,
          currentName: f.name,
          name: meta.name || f.name,
        };
      } else if (log.targetId && vaultMap.has(log.targetId)) {
        const v = vaultMap.get(log.targetId);
        log.metadata = {
          ...meta,
          currentName: v.name,
          name: meta.name || v.name,
          vaultType: meta.vaultType || v.type,
        };
      } else if (log.targetId && deptMap.has(log.targetId)) {
        const d = deptMap.get(log.targetId);
        log.metadata = {
          ...meta,
          currentName: d.name,
          name: meta.name || d.name,
        };
      } else if (log.targetId && userMap.has(log.targetId)) {
        const u = userMap.get(log.targetId);
        const uLabel = u.fullName || u.email;
        log.metadata = {
          ...meta,
          currentName: uLabel,
          name: meta.name || uLabel,
          targetUserEmail: meta.targetUserEmail || u.email,
        };
      }
    }

    res.json(filtered);
  } catch (error) {
    console.error('Get all activity logs error:', error);
    res.status(500).json({ message: 'Server error' });
  }
};

const getVaultActivityLogs = async (req, res) => {
  try {
    const vaultId = req.params.vaultId;
    const folderId = req.query.folderId;

    const isAdmin = ['SUPER_ADMIN', 'ADMIN'].includes(req.user.role);
    const access = await getVaultAccess(vaultId, req.user.id);

    let authorized = isAdmin || !!access;
    let allowedFolderIds = [];

    if (!authorized) {
      if (folderId) {
        const folderAccess = await getFolderAccess(folderId, req.user.id);
        if (folderAccess && folderAccess !== 'FORBIDDEN') {
          authorized = true;
          allowedFolderIds = [folderId];
        }
      } else {
        const userFolders = await prisma.folder.findMany({
          where: { vaultId, deletedAt: null },
          select: { id: true },
        });
        for (const f of userFolders) {
          const fAccess = await getFolderAccess(f.id, req.user.id);
          if (fAccess && fAccess !== 'FORBIDDEN') {
            allowedFolderIds.push(f.id);
          }
        }
        if (allowedFolderIds.length > 0) {
          authorized = true;
        }
      }
    }

    if (!authorized) {
      return res.status(403).json({ message: 'Access denied' });
    }

    let whereCondition;
    if (folderId) {
      whereCondition = {
        OR: [
          { metadata: { path: ['folderId'], equals: folderId } },
          { targetId: folderId },
        ],
      };
    } else if (allowedFolderIds.length > 0 && !isAdmin && !access) {
      whereCondition = {
        OR: [
          { targetId: { in: allowedFolderIds } },
          ...allowedFolderIds.map((id) => ({
            metadata: { path: ['folderId'], equals: id },
          })),
        ],
      };
    } else {
      whereCondition = {
        OR: [
          { metadata: { path: ['vaultId'], equals: vaultId } },
          { targetId: vaultId },
        ],
      };
    }

    const logs = await prisma.activityLog.findMany({
      where: whereCondition,
      orderBy: { createdAt: 'desc' },
      include: {
        user: {
          select: {
            id: true,
            fullName: true,
            email: true,
          },
        },
      },
    });

    res.json(logs);
  } catch (error) {
    console.error('Get vault activity logs error:', error);
    res.status(500).json({ message: 'Server error' });
  }
};

const exportVaultAudit = async (req, res) => {
  try {
    const vaultId = req.params.vaultId;
    const folderId = req.query.folderId;
    const format = req.query.format === 'csv' ? 'csv' : 'json';

    const isAdmin = ['SUPER_ADMIN', 'ADMIN'].includes(req.user.role);
    const access = await getVaultAccess(vaultId, req.user.id);

    let authorized = isAdmin || (access && ['ADMINISTRATOR', 'FULL_ACCESS'].includes(access));
    let allowedFolderIds = [];

    if (!authorized) {
      if (folderId) {
        const folderAccess = await getFolderAccess(folderId, req.user.id);
        if (folderAccess && ['ADMINISTRATOR', 'FULL_ACCESS'].includes(folderAccess)) {
          authorized = true;
          allowedFolderIds = [folderId];
        }
      } else {
        const userFolders = await prisma.folder.findMany({
          where: { vaultId, deletedAt: null },
          select: { id: true },
        });
        for (const f of userFolders) {
          const fAccess = await getFolderAccess(f.id, req.user.id);
          if (fAccess && ['ADMINISTRATOR', 'FULL_ACCESS'].includes(fAccess)) {
            allowedFolderIds.push(f.id);
          }
        }
        if (allowedFolderIds.length > 0) {
          authorized = true;
        }
      }
    }

    if (!authorized) {
      return res.status(403).json({ message: 'Access denied. Administrator or Full Access required.' });
    }

    let whereCondition;
    if (folderId) {
      whereCondition = {
        OR: [
          { metadata: { path: ['folderId'], equals: folderId } },
          { targetId: folderId },
        ],
      };
    } else if (allowedFolderIds.length > 0 && !isAdmin && (!access || !['ADMINISTRATOR', 'FULL_ACCESS'].includes(access))) {
      whereCondition = {
        OR: [
          { targetId: { in: allowedFolderIds } },
          ...allowedFolderIds.map((id) => ({
            metadata: { path: ['folderId'], equals: id },
          })),
        ],
      };
    } else {
      whereCondition = {
        OR: [
          { metadata: { path: ['vaultId'], equals: vaultId } },
          { targetId: vaultId },
        ],
      };
    }

    const logs = await prisma.activityLog.findMany({
      where: whereCondition,
      orderBy: { createdAt: 'desc' },
      include: {
        user: {
          select: { id: true, fullName: true, email: true },
        },
      },
    });

    // Non-admins without vault-level admin: exclude other users' personal-vault noise
    const filtered = isAdmin || access === 'ADMINISTRATOR'
      ? logs
      : logs.filter((log) => log.userId === req.user.id || log.metadata?.vaultId === vaultId || log.metadata?.folderId);

    const rows = filtered.map((log) => ({
      id: log.id,
      timestamp: log.createdAt.toISOString(),
      user: log.user?.email || '',
      userName: log.user?.fullName || '',
      action: log.action,
      targetType: log.targetType || '',
      targetId: log.targetId || '',
      metadata: log.metadata ? JSON.stringify(log.metadata) : '',
    }));

    const filenamePrefix = folderId ? `folder-audit-${folderId}` : `vault-audit-${vaultId}`;

    if (format === 'csv') {
      const header = 'id,timestamp,user,userName,action,targetType,targetId,metadata\n';
      const escape = (v) => {
        const s = String(v ?? '');
        return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
      };
      const lines = rows.map((r) =>
        [r.id, r.timestamp, r.user, r.userName, r.action, r.targetType, r.targetId, r.metadata]
          .map(escape)
          .join(',')
      );
      const csv = header + lines.join('\n');

      res.setHeader('Content-Type', 'text/csv');
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="${filenamePrefix}.csv"`
      );
      return res.send(csv);
    }

    res.setHeader('Content-Type', 'application/json');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="${filenamePrefix}.json"`
    );
    res.json(rows);
  } catch (error) {
    console.error('Export vault audit error:', error);
    res.status(500).json({ message: 'Server error' });
  }
};

module.exports = {
  getAllActivityLogs,
  getVaultActivityLogs,
  exportVaultAudit,
};