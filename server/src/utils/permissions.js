const prisma = require('../config/prisma');

const LEVEL_RANK = {
  AUTOFILL_ONLY: 0,
  READ_ONLY: 1,
  READ_WRITE: 2,
  FULL_ACCESS: 3,
  ADMINISTRATOR: 4,
};

const VAULT_LEVEL_RANK = LEVEL_RANK;
const FOLDER_LEVEL_RANK = LEVEL_RANK;

const DEPT_TO_FOLDER_MAP = {
  NOT_SET: null,
  FORBIDDEN: null,
  AUTOFILL_ONLY: 'AUTOFILL_ONLY',
  READ_ONLY: 'READ_ONLY',
  READ_WRITE: 'READ_WRITE',
  FULL_ACCESS: 'FULL_ACCESS',
  ADMINISTRATOR: 'ADMINISTRATOR',
};

const isAdminUser = async (userId) => {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { role: true },
  });

  return ['SUPER_ADMIN', 'ADMIN'].includes(user?.role);
};

const isSuperAdminUser = async (userId) => {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { role: true },
  });

  return user?.role === 'SUPER_ADMIN';
};

const getUserDepartmentIds = async (userId) => {
  const memberships = await prisma.departmentMember.findMany({
    where: { userId },
    select: { departmentId: true },
  });

  return memberships.map((membership) => membership.departmentId);
};

const getDepartmentIdsWithAncestors = async (departmentIds) => {
  if (!departmentIds.length) return [];

  const allDepartments = await prisma.department.findMany({
    select: { id: true, parentId: true },
  });

  const parentMap = new Map(allDepartments.map((d) => [d.id, d.parentId]));
  const result = new Set();

  for (const startId of departmentIds) {
    let currentId = startId;
    const guard = new Set();

    while (currentId && !guard.has(currentId)) {
      guard.add(currentId);
      result.add(currentId);
      currentId = parentMap.get(currentId) || null;
    }
  }

  return [...result];
};

const getHighestVaultLevel = (levels) =>
  levels.reduce(
    (best, level) =>
      level && (!best || VAULT_LEVEL_RANK[level] > VAULT_LEVEL_RANK[best]) ? level : best,
    null
  );

const getHighestFolderLevel = (levels) =>
  levels.reduce(
    (best, level) =>
      level && (!best || FOLDER_LEVEL_RANK[level] > FOLDER_LEVEL_RANK[best]) ? level : best,
    null
  );

const getDepartmentIdsWithDescendants = async (departmentIds) => {
  if (!departmentIds.length) return [];

  const allDepartments = await prisma.department.findMany({
    select: { id: true, parentId: true },
  });

  const childrenMap = new Map();
  for (const d of allDepartments) {
    if (!childrenMap.has(d.parentId)) childrenMap.set(d.parentId, []);
    childrenMap.get(d.parentId).push(d.id);
  }

  const result = new Set(departmentIds);
  const stack = [...departmentIds];
  while (stack.length > 0) {
    const cur = stack.pop();
    for (const childId of childrenMap.get(cur) || []) {
      if (!result.has(childId)) {
        result.add(childId);
        stack.push(childId);
      }
    }
  }

  return [...result];
};

const resolveDepartmentPermissionLevel = (grants) => {
  if (!grants || grants.length === 0) return null;
  if (grants.some((g) => g.accessLevel === 'FORBIDDEN')) return 'FORBIDDEN';
  const mapped = grants.map((g) => DEPT_TO_FOLDER_MAP[g.accessLevel]).filter(Boolean);
  return getHighestFolderLevel(mapped);
};

const getDepartmentVaultAccess = async (vaultId, userId) => {
  if (!vaultId || !userId) return null;
  const memberDeptIds = await getUserDepartmentIds(userId);
  if (!memberDeptIds.length) return null;
  const deptIds = await getDepartmentIdsWithAncestors(memberDeptIds);
  const grants = await prisma.departmentPermission.findMany({
    where: { vaultId, departmentId: { in: deptIds } },
    select: { accessLevel: true },
  });
  return resolveDepartmentPermissionLevel(grants);
};

const getDepartmentFolderAccess = async (folderId, userId) => {
  if (!folderId || !userId) return null;
  const memberDeptIds = await getUserDepartmentIds(userId);
  if (!memberDeptIds.length) return null;
  const deptIds = await getDepartmentIdsWithAncestors(memberDeptIds);
  const grants = await prisma.departmentPermission.findMany({
    where: { folderId, departmentId: { in: deptIds } },
    select: { accessLevel: true },
  });
  return resolveDepartmentPermissionLevel(grants);
};

const getFolderAccess = async (folderId, userId) => {
  if (!folderId || !userId) return null;

  const folder = await prisma.folder.findUnique({
    where: { id: folderId },
    include: {
      permissions: true,
      vault: true,
    },
  });

  if (!folder) return null;

  if (folder.vault.type === 'PERSONAL') {
    return folder.vault.ownerId === userId ? 'ADMINISTRATOR' : null;
  }

  const superAdmin = await isSuperAdminUser(userId);
  if (superAdmin) return 'ADMINISTRATOR';

  const permission = folder.permissions.find((item) => item.userId === userId);
  if (permission?.accessLevel === 'FORBIDDEN') return null;

  const blockedIds = Array.isArray(folder.blockedUserIds) ? folder.blockedUserIds : [];
  if (blockedIds.includes(userId) && !permission) {
    return null;
  }

  const deptAccess = await getDepartmentFolderAccess(folderId, userId);
  if (deptAccess === 'FORBIDDEN' && !permission) return null;

  const effectiveDept = deptAccess && deptAccess !== 'FORBIDDEN' ? deptAccess : null;
  return getHighestFolderLevel([permission?.accessLevel || null, effectiveDept]);
};

const getVaultAccess = async (vaultId, userId) => {
  if (!vaultId || !userId) return null;
  const vault = await prisma.vault.findUnique({
    where: { id: vaultId },
    include: {
      permissions: true,
    },
  });

  if (!vault) return null;

  if (vault.type === 'PERSONAL') {
    return vault.ownerId === userId ? 'ADMINISTRATOR' : null;
  }

  const superAdmin = await isSuperAdminUser(userId);
  if (superAdmin) return 'ADMINISTRATOR';

  const permission = vault.permissions.find((item) => item.userId === userId);
  if (permission?.accessLevel === 'FORBIDDEN') return null;

  const deptAccess = await getDepartmentVaultAccess(vaultId, userId);
  if (deptAccess === 'FORBIDDEN' && !permission) return null;

  const effectiveDept = deptAccess && deptAccess !== 'FORBIDDEN' ? deptAccess : null;
  return getHighestVaultLevel([permission?.accessLevel || null, effectiveDept]);
};

const getFolderDepartmentMembers = async (folderId) => {
  if (!folderId) return [];
  try {
    const folder = await prisma.folder.findUnique({
      where: { id: folderId },
      select: {
        blockedUserIds: true,
        permissions: { select: { userId: true, accessLevel: true } },
        departmentPermissions: {
          include: {
            department: { select: { id: true, name: true } },
          },
        },
      },
    });

    if (!folder || !folder.departmentPermissions?.length) return [];

    const activeGrants = folder.departmentPermissions.filter(
      (dp) => dp.accessLevel && dp.accessLevel !== 'NOT_SET'
    );
    if (!activeGrants.length) return [];

    const allDepartments = await prisma.department.findMany({
      select: { id: true, parentId: true, name: true },
    });
    const childrenMap = new Map();
    for (const d of allDepartments) {
      if (!childrenMap.has(d.parentId)) childrenMap.set(d.parentId, []);
      childrenMap.get(d.parentId).push(d.id);
    }

    const getDescendants = (rootId) => {
      const ids = new Set([rootId]);
      const stack = [rootId];
      while (stack.length) {
        const cur = stack.pop();
        for (const childId of childrenMap.get(cur) || []) {
          if (!ids.has(childId)) {
            ids.add(childId);
            stack.push(childId);
          }
        }
      }
      return ids;
    };

    const expandedGrants = activeGrants.map((dp) => ({
      grant: dp,
      deptIds: getDescendants(dp.departmentId),
    }));

    const allDeptIds = new Set();
    for (const item of expandedGrants) {
      for (const did of item.deptIds) allDeptIds.add(did);
    }

    const memberships = await prisma.departmentMember.findMany({
      where: {
        departmentId: { in: [...allDeptIds] },
        user: { isActive: true },
      },
      include: {
        user: {
          select: { id: true, fullName: true, email: true, role: true },
        },
      },
    });

    const userMap = new Map();
    for (const m of memberships) {
      if (!m.user?.id) continue;
      let state = userMap.get(m.user.id);
      if (!state) {
        state = {
          user: m.user,
          forbidden: false,
          bestLevel: null,
          bestDept: null,
        };
        userMap.set(m.user.id, state);
      }

      for (const { grant, deptIds } of expandedGrants) {
        if (!deptIds.has(m.departmentId)) continue;
        if (grant.accessLevel === 'FORBIDDEN') {
          state.forbidden = true;
          continue;
        }
        const mapped = DEPT_TO_FOLDER_MAP[grant.accessLevel];
        if (!mapped) continue;
        if (
          !state.bestLevel ||
          FOLDER_LEVEL_RANK[mapped] > FOLDER_LEVEL_RANK[state.bestLevel]
        ) {
          state.bestLevel = mapped;
          state.bestDept = grant.department || { id: grant.departmentId, name: 'Department' };
        }
      }
    }

    const blockedSet = new Set(Array.isArray(folder.blockedUserIds) ? folder.blockedUserIds : []);
    const directPermMap = new Map(
      (folder.permissions || []).map((p) => [p.userId, p.accessLevel])
    );

    const members = [];
    for (const [uid, state] of userMap.entries()) {
      const directLevel = directPermMap.get(uid);
      if (directLevel === 'FORBIDDEN') continue;
      if (state.forbidden && !directLevel) continue;
      if (blockedSet.has(uid) && !directLevel) continue;
      if (!state.bestLevel) continue;

      members.push({
        userId: uid,
        user: state.user,
        accessLevel: state.bestLevel,
        department: state.bestDept,
        departmentId: state.bestDept?.id || null,
        departmentName: state.bestDept?.name || 'Department',
        viaDepartment: true,
      });
    }

    return members;
  } catch (error) {
    console.error('Get folder department members error:', error);
    return [];
  }
};

const getFolderAuthorizedUserIds = async (folderId) => {
  if (!folderId) return [];
  try {
    const folder = await prisma.folder.findUnique({
      where: { id: folderId },
      select: {
        vault: { select: { type: true, ownerId: true } },
        permissions: { select: { userId: true, accessLevel: true } },
        blockedUserIds: true,
      },
    });

    if (!folder) return [];

    if (folder.vault.type === 'PERSONAL') {
      const superAdmins = await prisma.user.findMany({
        where: { role: 'SUPER_ADMIN', isActive: true },
        select: { id: true },
      });
      const userIds = new Set([folder.vault.ownerId]);
      for (const sa of superAdmins) {
        userIds.add(sa.id);
      }
      return [...userIds];
    }

    const userIds = new Set();

    for (const perm of folder.permissions) {
      if (perm.userId && perm.accessLevel !== 'FORBIDDEN') userIds.add(perm.userId);
    }

    const deptMembers = await getFolderDepartmentMembers(folderId);
    for (const dm of deptMembers) {
      if (dm.userId) userIds.add(dm.userId);
    }

    const superAdmins = await prisma.user.findMany({
      where: { role: 'SUPER_ADMIN', isActive: true },
      select: { id: true },
    });

    for (const superAdmin of superAdmins) {
      userIds.add(superAdmin.id);
    }

    return [...userIds];
  } catch (error) {
    console.error('Get folder authorized user ids error:', error);
    return [];
  }
};

const requireFolderAccess = (allowedLevels = []) => {
  return async (req, res, next) => {
    try {
      const body = req.body || {};

      let folderId =
        req.params?.folderId ||
        req.params?.id ||
        body.folderId ||
        body.id ||
        req.passwordEntry?.folderId;

      if (!folderId && req.params?.id) {
        const password = await prisma.passwordEntry.findUnique({
          where: { id: req.params.id },
          select: { folderId: true },
        });

        if (password) {
          folderId = password.folderId;
        }
      }

      if (!folderId) {
        return res.status(400).json({ message: 'Folder id is required' });
      }

      const access = await getFolderAccess(folderId, req.user.id);

      if (!access || !allowedLevels.includes(access)) {
        return res.status(403).json({ message: 'Access denied' });
      }

      req.folderAccess = access;
      req.folderId = folderId;

      next();
    } catch (error) {
      console.error('Folder permission error:', error);
      res.status(500).json({ message: 'Server error' });
    }
  };
};

const getPasswordShareAccess = async (passwordId, userId) => {
  if (!passwordId || !userId) return null;

  const share = await prisma.passwordShare.findUnique({
    where: {
      passwordId_sharedWithId: {
        passwordId,
        sharedWithId: userId,
      },
    },
    select: { accessLevel: true },
  });

  if (!share?.accessLevel || share.accessLevel === 'FORBIDDEN') return null;
  return share.accessLevel;
};

const getPasswordItemAccess = async (password, userId) => {
  if (!password || !userId) return null;

  const levels = [];
  let isForbiddenOnFolder = false;

  if (password.folderId) {
    const [folderAccess, folderPerm, folderRow, deptAccess] = await Promise.all([
      getFolderAccess(password.folderId, userId),
      prisma.folderPermission.findUnique({
        where: {
          folderId_userId: {
            folderId: password.folderId,
            userId,
          },
        },
        select: { accessLevel: true },
      }),
      prisma.folder.findUnique({
        where: { id: password.folderId },
        select: { blockedUserIds: true },
      }),
      getDepartmentFolderAccess(password.folderId, userId),
    ]);

    if (folderAccess === 'ADMINISTRATOR') return 'ADMINISTRATOR';

    const blockedIds = Array.isArray(folderRow?.blockedUserIds)
      ? folderRow.blockedUserIds
      : [];
    const hasPositiveDirect =
      folderPerm?.accessLevel && folderPerm.accessLevel !== 'FORBIDDEN';
    if (
      folderPerm?.accessLevel === 'FORBIDDEN' ||
      (!hasPositiveDirect && (blockedIds.includes(userId) || deptAccess === 'FORBIDDEN'))
    ) {
      isForbiddenOnFolder = true;
    }

    if (folderAccess) levels.push(folderAccess);
  }

  if (!isForbiddenOnFolder && password.vaultId) {
    const vaultAccess = await getVaultAccess(password.vaultId, userId);
    if (vaultAccess) levels.push(vaultAccess);
  }

  if (!isForbiddenOnFolder && password.id) {
    const shareAccess = await getPasswordShareAccess(password.id, userId);
    if (shareAccess) levels.push(shareAccess);
  }

  return getHighestFolderLevel(levels);
};

const getVaultType = async (vaultId) => {
  try {
    if (!vaultId) return null;
    const vault = await prisma.vault.findUnique({
      where: { id: vaultId },
      select: { type: true },
    });
    return vault?.type || null;
  } catch {
    return null;
  }
};

module.exports = {
  LEVEL_RANK,
  isAdminUser,
  isSuperAdminUser,
  getUserDepartmentIds,
  getDepartmentIdsWithAncestors,
  getDepartmentIdsWithDescendants,
  getDepartmentVaultAccess,
  getDepartmentFolderAccess,
  getVaultAccess,
  getVaultType,
  getFolderAccess,
  getPasswordShareAccess,
  getPasswordItemAccess,
  getFolderAuthorizedUserIds,
  getFolderDepartmentMembers,
  requireFolderAccess,
  DEPT_TO_FOLDER_MAP,
};