const prisma = require('../config/prisma');

const LEVEL_RANK = {
  READ_ONLY: 0,
  READ_WRITE: 1,
  FULL_ACCESS: 2,
  ADMINISTRATOR: 3,
};

const VAULT_LEVEL_RANK = LEVEL_RANK;
const FOLDER_LEVEL_RANK = LEVEL_RANK;

const DEPT_TO_FOLDER_MAP = {
  NOT_SET: null,
  FORBIDDEN: null,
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

const getDepartmentVaultAccess = async () => null;

const getDepartmentFolderAccess = async () => null;

const getFolderAccess = async (folderId, userId) => {
  if (!folderId) return null;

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

  if (permission) {
    if (permission.accessLevel === 'FORBIDDEN') return null;
    return permission.accessLevel;
  }

  return null;
};

const getVaultAccess = async (vaultId, userId) => {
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

  return permission && permission.accessLevel !== 'FORBIDDEN' ? permission.accessLevel : null;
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

const getFolderDepartmentMembers = async () => {
  return [];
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
    const [folderAccess, folderPerm, folderRow] = await Promise.all([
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
    ]);

    if (folderAccess === 'ADMINISTRATOR') return 'ADMINISTRATOR';

    const blockedIds = Array.isArray(folderRow?.blockedUserIds)
      ? folderRow.blockedUserIds
      : [];
    if (folderPerm?.accessLevel === 'FORBIDDEN' || blockedIds.includes(userId)) {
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