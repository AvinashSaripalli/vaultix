const prisma = require('../config/prisma');
const {
  getFolderAccess,
  getPasswordItemAccess,
  isAdminUser,
  isSuperAdminUser,
  getFolderAuthorizedUserIds,
  getVaultAccess,
  getUserDepartmentIds,
  getDepartmentIdsWithAncestors,
} = require('../utils/permissions');
const generateId = require('../utils/generateId');
const createNotification = require('../utils/createNotification');
const { VALID_ITEM_TYPES, validateItemFields, validateLoginForType } = require('../utils/itemFieldSchemas');
const { sanitizeDisplayMeta } = require('../utils/displayMeta');
const { getVaultPolicy, validateAgainstPolicy } = require('../utils/vaultPolicy');
const { getEffectiveOrganizationPolicy } = require('../utils/organizationPolicy');
const { computeChangeSummary, archivePasswordRevision } = require('../utils/revisionHelper');

const isUnauthorizedPersonalVaultMutation = async (password, userId) => {
  if (!password?.vaultId) return false;
  const vaultType = await getVaultType(password.vaultId);
  if (vaultType !== 'PERSONAL') return false;
  const vaultAccess = await getVaultAccess(password.vaultId, userId);
  return vaultAccess !== 'ADMINISTRATOR';
};

const notifyCollaboratorsOnPasswordChange = async ({
  folderId,
  vaultId,
  entry,
  actorId,
  actionType,
  previousCreatedById,
}) => {
  try {
    const [actor, folder, vault, admins] = await Promise.all([
      prisma.user.findUnique({
        where: { id: actorId },
        select: { fullName: true, email: true },
      }),
      folderId
        ? prisma.folder.findUnique({
            where: { id: folderId },
            select: {
              name: true,
              blockedUserIds: true,
              permissions: {
                where: { accessLevel: { in: ['ADMINISTRATOR', 'FULL_ACCESS', 'READ_WRITE'] } },
                select: { userId: true },
              },
            },
          })
        : null,
      prisma.vault.findUnique({
        where: { id: vaultId },
        select: { name: true, type: true, ownerId: true },
      }),
      prisma.user.findMany({
        where: { role: 'SUPER_ADMIN', isActive: true },
        select: { id: true },
      }),
    ]);

    if (!vault || vault.type === 'PERSONAL') return;

    const recipientIds = new Set();
    for (const admin of admins) {
      if (admin.id) recipientIds.add(admin.id);
    }
    for (const perm of folder?.permissions || []) {
      if (perm.userId) recipientIds.add(perm.userId);
    }

    if (actionType === 'UPDATE' && previousCreatedById) {
      recipientIds.add(previousCreatedById);
    }

    // Exclude users blocked from this folder
    const blocked = Array.isArray(folder?.blockedUserIds) ? folder.blockedUserIds : [];
    for (const uid of blocked) {
      recipientIds.delete(uid);
    }

    recipientIds.delete(actorId);
    if (recipientIds.size === 0) return;

    const actorName = actor?.fullName || actor?.email || 'A team member';
    const folderLabel = folder?.name ? ` in "${folder.name}"` : '';
    const loginSuffix = entry.login ? ` (${entry.login})` : '';

    let title;
    let message;
    let activityAction;

    if (actionType === 'CREATE') {
      title = 'New Password Added';
      message = `${actorName} added a login to "${entry.name}"${loginSuffix}${folderLabel}`;
      activityAction = 'CREATE_PASSWORD';
    } else if (actionType === 'DELETE') {
      title = 'Password Moved to Trash';
      message = `${actorName} moved "${entry.name}"${loginSuffix}${folderLabel} to trash`;
      activityAction = 'DELETE_PASSWORD';
    } else if (actionType === 'RESTORE') {
      title = 'Password Restored';
      message = `${actorName} restored "${entry.name}"${loginSuffix}${folderLabel} from trash`;
      activityAction = 'UPDATE_PASSWORD';
    } else {
      title = 'Password Updated';
      message = `${actorName} updated "${entry.name}"${loginSuffix}${folderLabel}`;
      activityAction = 'UPDATE_PASSWORD';
    }

    await Promise.all(
      [...recipientIds].map((userId) =>
        createNotification({
          userId,
          title,
          message,
          type: 'SHARE_PASSWORD',
          metadata: {
            passwordId: entry.id,
            vaultId,
            folderId,
            action: activityAction,
          },
        })
      )
    );
  } catch (err) {
    console.error('Notify collaborators error:', err);
  }
};

const getVaultType = async (vaultId) => {
  try {
    const vault = await prisma.vault.findUnique({
      where: { id: vaultId },
      select: { type: true },
    });
    return vault?.type || null;
  } catch {
    return null;
  }
};

const toClientPassword = (pw, userId, canViewSecrets = true, effectiveAccess = null) => {
  const allWrappedKeys = pw.wrappedKeys || {};
  const { wrappedKeys, ...rest } = pw;
  return {
    ...rest,
    myWrappedKey: allWrappedKeys[userId] || null,
    wrappedUserIds: Object.keys(allWrappedKeys),
    canViewSecrets,
    ...(effectiveAccess ? { effectiveAccess } : {}),
  };
};

// Wrapped keys must only ever be stored for recipients that are currently
// authorized for the folder. This prevents an authorized writer from injecting
// (or overwriting) wrapped keys belonging to someone else, which would silently
// break that user's ability to decrypt the shared item.
const validateWrappedKeys = async (folderId, wrappedKeys) => {
  if (
    !wrappedKeys ||
    typeof wrappedKeys !== 'object' ||
    Array.isArray(wrappedKeys)
  ) {
    return false;
  }

  const keys = Object.keys(wrappedKeys);
  if (keys.length === 0) return false;

  const authorized = new Set(await getFolderAuthorizedUserIds(folderId));

  return keys.every(
    (uid) => authorized.has(uid) && typeof wrappedKeys[uid] === 'string' && wrappedKeys[uid].length > 0
  );
};

const createPassword = async (req, res) => {
  try {
    const {
      name,
      login,
      encryptedPassword,
      encryptedNote,
      encryptedFields,
      displayMeta,
      url,
      colorTag,
      vaultId,
      folderId,
      wrappedKeys,
      type = 'LOGIN',
      tags = [],
    } = req.body;

    const itemtype = type || 'LOGIN';

    if (!VALID_ITEM_TYPES.includes(itemtype)) {
      return res.status(400).json({ message: `Invalid item type: ${itemtype}` });
    }

    if (!name || !vaultId || !folderId) {
      return res.status(400).json({
        message: 'name, vaultId and folderId are required',
      });
    }

    const loginCheck = validateLoginForType(itemtype, login);
    if (!loginCheck.valid) {
      return res.status(400).json({ message: loginCheck.message });
    }

    if (itemtype === 'LOGIN' && !encryptedPassword) {
      return res.status(400).json({
        message: 'encryptedPassword is required for LOGIN items',
      });
    }

    if (encryptedFields && itemtype !== 'LOGIN' && itemtype !== 'SECURE_NOTE') {
      let parsedFields;
      try {
        parsedFields = typeof encryptedFields === 'string'
          ? JSON.parse(encryptedFields)
          : encryptedFields;
      } catch {
        return res.status(400).json({ message: 'encryptedFields must be valid JSON' });
      }
      const fieldCheck = validateItemFields(itemtype, parsedFields);
      if (!fieldCheck.valid) {
        return res.status(400).json({ message: fieldCheck.message });
      }
    }

    const access = await getFolderAccess(folderId, req.user.id);
    if (!access || !['ADMINISTRATOR', 'READ_WRITE', 'FULL_ACCESS'].includes(access)) {
      return res.status(403).json({ message: 'Access denied' });
    }

    // The folder must belong to the vault the caller claims — otherwise a user
    // could plant items in a vault they do not have access to.
    const folder = await prisma.folder.findUnique({
      where: { id: folderId },
      select: { vaultId: true },
    });
    if (!folder || folder.vaultId !== vaultId) {
      return res.status(400).json({ message: 'Folder does not belong to the given vault' });
    }

    const vaultTypeForGuard = await getVaultType(vaultId);

    // Company/client vault items must carry a wrapped key for the creator,
    // otherwise the AES item key would be discarded and the data lost forever.
    if (
      vaultTypeForGuard &&
      vaultTypeForGuard !== 'PERSONAL' &&
      (!wrappedKeys ||
        typeof wrappedKeys !== 'object' ||
        !wrappedKeys[req.user.id])
    ) {
      return res.status(400).json({
        message:
          'Encryption keys not ready — missing wrapped key for creator. Please re-enter your master password and retry.',
      });
    }

    // Wrapped keys may only target recipients currently authorized in the folder.
    if (wrappedKeys && Object.keys(wrappedKeys).length > 0) {
      if (!(await validateWrappedKeys(folderId, wrappedKeys))) {
        return res.status(400).json({ message: 'Wrapped keys contain unauthorized recipients' });
      }
    }

    const isWeak = req.body.isWeak ?? false;
    const isOld = req.body.isOld ?? false;
    const isAtRisk = req.body.isAtRisk ?? false;
    const isSensitive = req.body.isSensitive ?? false;
    const strengthScore = req.body.strengthScore ?? 40;

    const vaultPolicy = await getVaultPolicy(vaultId);
    if (vaultPolicy) {
      const policyCheck = validateAgainstPolicy(vaultPolicy, {
        strengthScore,
        isWeak,
        isAtRisk,
        type: itemtype,
      });
      if (!policyCheck.valid) {
        return res.status(400).json({ message: policyCheck.message });
      }
    }

    const vaultType = await getVaultType(vaultId);

    const passwordEntry = await prisma.$transaction(async (tx) => {
      const entry = await tx.passwordEntry.create({
        data: {
          id: await generateId('passwordEntry'),
          name,
          login: login || '',
          type: itemtype,
          encryptedPassword: encryptedPassword || '',
          encryptedNote,
          encryptedFields: encryptedFields || null,
          displayMeta: sanitizeDisplayMeta(itemtype, displayMeta),
          url,
          colorTag,
          vaultId,
          folderId,
          createdById: req.user.id,
          isWeak,
          isOld,
          isAtRisk,
          isSensitive,
          strengthScore,
          wrappedKeys: wrappedKeys || null,
          lastUpdatedAt: new Date(),
          tags: {
            create: tags.map((tagName) => ({
              tag: {
                connectOrCreate: {
                  where: { name: tagName },
                  create: {
                    id: generateId('tag'),
                    name: tagName,
                  },
                },
              },
            })),
          },
        },
        include: {
          tags: {
            include: { tag: true },
          },
          createdBy: {
            select: {
              id: true,
              fullName: true,
              email: true,
              encryptionSalt: true,
            },
          },
        },
      });

      await tx.activityLog.create({
        data: {
          id: await generateId('activityLog'),
          userId: req.user.id,
          action: 'CREATE_PASSWORD',
          targetType: 'PasswordEntry',
          targetId: entry.id,
          metadata: {
            name: entry.name,
            login: entry.login,
            itemType: entry.type,
            vaultId,
            folderId,
            vaultType,
          },
        },
      });

      return entry;
    });

    if (vaultType && vaultType !== 'PERSONAL') {
      notifyCollaboratorsOnPasswordChange({
        folderId,
        vaultId,
        entry: passwordEntry,
        actorId: req.user.id,
        actionType: 'CREATE',
      });
    }

    const allWrappedKeys = passwordEntry.wrappedKeys || {};
    const myWrappedKey = allWrappedKeys[req.user.id] || null;
    const { wrappedKeys: _wk, ...passwordData } = passwordEntry;

    res.status(201).json({ ...passwordData, myWrappedKey, wrappedUserIds: Object.keys(allWrappedKeys) });
  } catch (error) {
    console.error('Create password error:', error);
    res.status(500).json({ message: 'Server error' });
  }
};

const importPasswordsFromExcel = async (req, res) => {
  try {
    const { vaultId, folderId, rows } = req.body;

    if (!vaultId || !folderId) {
      return res.status(400).json({ message: 'vaultId and folderId required' });
    }

    if (!rows || !Array.isArray(rows) || rows.length === 0) {
      return res.status(400).json({ message: 'rows array is required' });
    }

    if (rows.length > 500) {
      return res.status(400).json({ message: 'Cannot import more than 500 passwords at once' });
    }

    const access = await getFolderAccess(folderId, req.user.id);
    if (!access || !['ADMINISTRATOR', 'FULL_ACCESS'].includes(access)) {
      return res.status(403).json({ message: 'Access denied. Full access or administrator permission is required to bulk import.' });
    }

    const importFolder = await prisma.folder.findUnique({
      where: { id: folderId },
      select: { vaultId: true },
    });
    if (!importFolder || importFolder.vaultId !== vaultId) {
      return res.status(400).json({ message: 'Folder does not belong to the given vault' });
    }

    const vaultTypeForGuard = await getVaultType(vaultId);

    for (const row of rows) {
      const rowType = row.type || 'LOGIN';

      if (!VALID_ITEM_TYPES.includes(rowType)) continue;

      if (!row.name) continue;
      if (rowType === 'LOGIN' && !row.encryptedPassword) continue;
      if (rowType !== 'LOGIN' && rowType !== 'SECURE_NOTE' && !row.encryptedFields) continue;

      const rowLoginCheck = validateLoginForType(rowType, row.login);
      if (!rowLoginCheck.valid) continue;

      if (row.encryptedFields && rowType !== 'LOGIN' && rowType !== 'SECURE_NOTE') {
        let parsedFields;
        try {
          parsedFields = typeof row.encryptedFields === 'string'
            ? JSON.parse(row.encryptedFields)
            : row.encryptedFields;
        } catch {
          return res.status(400).json({ message: `Row "${row.name}" has invalid encryptedFields` });
        }
        const fieldCheck = validateItemFields(rowType, parsedFields);
        if (!fieldCheck.valid) {
          return res.status(400).json({ message: `Row "${row.name}": ${fieldCheck.message}` });
        }
      }

      if (
        vaultTypeForGuard &&
        vaultTypeForGuard !== 'PERSONAL' &&
        (!row.wrappedKeys ||
          typeof row.wrappedKeys !== 'object' ||
          !row.wrappedKeys[req.user.id])
      ) {
        return res.status(400).json({
          message:
            'Encryption keys not ready — missing wrapped key for importer. Please re-enter your master password and retry.',
        });
      }

      // Same guarantee as createPassword: wrapped keys may only target
      // recipients currently authorized in the folder, never arbitrary users.
      if (row.wrappedKeys && Object.keys(row.wrappedKeys).length > 0) {
        if (!(await validateWrappedKeys(folderId, row.wrappedKeys))) {
          return res.status(400).json({ message: 'Wrapped keys contain unauthorized recipients' });
        }
      }
    }

    const createdPasswords = [];

    for (const row of rows) {
      const rowType = row.type || 'LOGIN';
      if (!VALID_ITEM_TYPES.includes(rowType)) continue;

      if (!row.name) continue;
      if (rowType === 'LOGIN' && !row.encryptedPassword) continue;
      if (rowType !== 'LOGIN' && rowType !== 'SECURE_NOTE' && !row.encryptedFields) continue;

      const created = await prisma.passwordEntry.create({
        data: {
          id: await generateId('passwordEntry'),
          name: row.name,
          login: row.login || '',
          type: rowType,
          encryptedPassword: row.encryptedPassword || '',
          encryptedNote: row.encryptedNote || '',
          encryptedFields: row.encryptedFields || null,
          displayMeta: sanitizeDisplayMeta(rowType, row.displayMeta),
          url: row.url || '',
          vaultId,
          folderId,
          createdById: req.user.id,
          lastUpdatedAt: new Date(),
          strengthScore: row.strengthScore ?? 40,
          isWeak: row.isWeak ?? false,
          isOld: row.isOld ?? false,
          isAtRisk: row.isAtRisk ?? false,
          isSensitive: row.isSensitive ?? false,
          wrappedKeys: row.wrappedKeys || null,
          tags: {
            create: Array.isArray(row.tags)
              ? row.tags.map((tagName) => ({
                  tag: {
                    connectOrCreate: {
                      where: { name: tagName },
                      create: {
                        id: generateId('tag'),
                        name: tagName,
                      },
                    },
                  },
                }))
              : [],
          },
        },
      });

      createdPasswords.push(created);
    }

    const result = createdPasswords.map((pw) => toClientPassword(pw, req.user.id));

    res.json({
      message: 'Imported successfully',
      count: result.length,
      passwords: result,
    });
  } catch (error) {
    console.error('Import error:', error);
    res.status(500).json({ message: 'Server error' });
  }
};

const getPasswordsByVault = async (req, res) => {
  try {
    const superAdmin = await isSuperAdminUser(req.user.id);
    const policy = await getEffectiveOrganizationPolicy();
    const restrictReadOnly = policy?.restrictReadOnlyToAutofill !== false;

    let passwords;
    const folderAccessMap = new Map();
    let resolvedVaultAccess = superAdmin ? 'ADMINISTRATOR' : null;

    if (superAdmin) {
      passwords = await prisma.passwordEntry.findMany({
        where: {
          vaultId: req.params.vaultId,
          deletedAt: null,
        },
        include: {
          tags: { include: { tag: true } },
          folder: true,
          createdBy: {
            select: { id: true, fullName: true, email: true, encryptionSalt: true },
          },
          shares: {
            select: {
              id: true,
              sharedWithId: true,
              accessLevel: true,
              sharedWith: {
                select: { id: true, fullName: true, email: true },
              },
            },
          },
        },
        orderBy: { createdAt: 'desc' },
      });
    } else {
      // Query candidate folders where user has direct OR department permission
      const memberDeptIds = await getUserDepartmentIds(req.user.id);
      const deptIds = await getDepartmentIdsWithAncestors(memberDeptIds);

      const candidateFolders = await prisma.folder.findMany({
        where: {
          vaultId: req.params.vaultId,
          deletedAt: null,
          OR: [
            {
              permissions: {
                some: {
                  userId: req.user.id,
                  accessLevel: { not: 'FORBIDDEN' },
                },
              },
            },
            ...(deptIds.length
              ? [
                  {
                    departmentPermissions: {
                      some: {
                        departmentId: { in: deptIds },
                        accessLevel: { notIn: ['FORBIDDEN', 'NOT_SET'] },
                      },
                    },
                  },
                ]
              : []),
          ],
        },
        select: {
          id: true,
        },
      });

      const accessibleFolderIds = [];
      for (const f of candidateFolders) {
        const effectiveFolderAccess = await getFolderAccess(f.id, req.user.id);
        if (effectiveFolderAccess) {
          accessibleFolderIds.push(f.id);
          folderAccessMap.set(f.id, effectiveFolderAccess);
        }
      }
      const folderIds = accessibleFolderIds;

      const vaultAccess = await getVaultAccess(req.params.vaultId, req.user.id);
      resolvedVaultAccess = vaultAccess;
      const hasVaultLevelAccess =
        vaultAccess &&
        ['ADMINISTRATOR', 'FULL_ACCESS', 'READ_WRITE', 'READ_ONLY'].includes(vaultAccess);

      const orConditions = [];
      if (folderIds.length > 0) {
        orConditions.push({ folderId: { in: folderIds } });
      }
      if (hasVaultLevelAccess) {
        orConditions.push({ folderId: null });
      }
      orConditions.push({ createdById: req.user.id, folderId: null });

      if (orConditions.length === 0) {
        passwords = [];
      } else {
        passwords = await prisma.passwordEntry.findMany({
          where: {
            vaultId: req.params.vaultId,
            deletedAt: null,
            OR: orConditions,
          },
          include: {
            tags: { include: { tag: true } },
            folder: true,
            createdBy: {
              select: { id: true, fullName: true, email: true, encryptionSalt: true },
            },
            shares: {
              select: {
                id: true,
                sharedWithId: true,
                accessLevel: true,
                sharedWith: {
                  select: { id: true, fullName: true, email: true },
                },
              },
            },
          },
          orderBy: { createdAt: 'desc' },
        });
      }
    }

    const userId = req.user.id;
    const result = passwords.map((pw) => {
      if (superAdmin) {
        return toClientPassword(pw, userId, true, 'ADMINISTRATOR');
      }
      const effectiveAccess = pw.folderId
        ? folderAccessMap.get(pw.folderId) || resolvedVaultAccess
        : pw.createdById === userId
          ? 'ADMINISTRATOR'
          : resolvedVaultAccess;
      const canViewSecrets = !(restrictReadOnly && effectiveAccess === 'READ_ONLY');
      return toClientPassword(pw, userId, canViewSecrets, effectiveAccess);
    });

    res.json(result);
  } catch (error) {
    console.error('Get passwords by vault error:', error);
    res.status(500).json({ message: 'Server error' });
  }
};

const getPasswordById = async (req, res) => {
  try {
    const password = await prisma.passwordEntry.findUnique({
      where: { id: req.params.id },
      include: {
        tags: { include: { tag: true } },
        folder: true,
        vault: true,
        createdBy: {
          select: { id: true, fullName: true, email: true, encryptionSalt: true },
        },
        shares: {
          select: {
            id: true,
            sharedWithId: true,
            accessLevel: true,
            sharedWith: {
              select: { id: true, fullName: true, email: true },
            },
          },
        },
      },
    });

    if (!password) {
      return res.status(404).json({ message: 'Password not found' });
    }

    if (password.deletedAt) {
      return res.status(404).json({ message: 'Password not found' });
    }

    const access = await getPasswordItemAccess(password, req.user.id);
    if (!access || !['ADMINISTRATOR', 'READ_WRITE', 'READ_ONLY', 'FULL_ACCESS'].includes(access)) {
      return res.status(403).json({ message: 'Access denied' });
    }

    const vaultType = await getVaultType(password.vaultId);

    await prisma.activityLog.create({
      data: {
        id: await generateId('activityLog'),
        userId: req.user.id,
        action: 'VIEW_PASSWORD',
        targetType: 'PasswordEntry',
        targetId: password.id,
        metadata: {
          name: password.name,
          folderId: password.folderId,
          vaultId: password.vaultId,
          vaultType,
        },
      },
    });

    const allWrappedKeys = password.wrappedKeys || {};
    const { wrappedKeys, ...passwordData } = password;
    const policy = await getEffectiveOrganizationPolicy();
    const restrictReadOnly = policy?.restrictReadOnlyToAutofill !== false;
    const canViewSecrets = !(restrictReadOnly && access === 'READ_ONLY');

    res.json({
      ...passwordData,
      myWrappedKey: allWrappedKeys[req.user.id] || null,
      wrappedUserIds: Object.keys(allWrappedKeys),
      canViewSecrets,
      effectiveAccess: access,
    });
  } catch (error) {
    console.error('Get password by id error:', error);
    res.status(500).json({ message: 'Server error' });
  }
};

const updatePassword = async (req, res) => {
  try {
    const existingPassword = await prisma.passwordEntry.findUnique({
      where: { id: req.params.id },
      include: {
        tags: true,
      },
    });

    if (!existingPassword) {
      return res.status(404).json({ message: 'Password not found' });
    }

    if (existingPassword.deletedAt) {
      return res.status(404).json({ message: 'Password not found' });
    }

    const access = await getPasswordItemAccess(existingPassword, req.user.id);

    if (
      !access ||
      !['ADMINISTRATOR', 'READ_WRITE', 'FULL_ACCESS'].includes(access)
    ) {
      return res.status(403).json({ message: 'Access denied' });
    }

    const {
      name,
      login,
      encryptedPassword,
      encryptedNote,
      encryptedFields,
      displayMeta,
      url,
      colorTag,
      folderId,
      wrappedKeys,
      type,
      tags,
    } = req.body;

    if (type !== undefined && !VALID_ITEM_TYPES.includes(type)) {
      return res.status(400).json({ message: `Invalid item type: ${type}` });
    }

    const effectiveType = type || existingPassword.type;

    if (encryptedFields !== undefined && encryptedFields && effectiveType !== 'LOGIN' && effectiveType !== 'SECURE_NOTE') {
      let parsedFields;
      try {
        parsedFields = typeof encryptedFields === 'string'
          ? JSON.parse(encryptedFields)
          : encryptedFields;
      } catch {
        return res.status(400).json({ message: 'encryptedFields must be valid JSON' });
      }
      const fieldCheck = validateItemFields(effectiveType, parsedFields);
      if (!fieldCheck.valid) {
        return res.status(400).json({ message: fieldCheck.message });
      }
    }

    // Moving an entry across vaults would let a user with write access to one
    // folder relocate the item into a vault/folder they control. Only same-vault
    // folder moves are allowed.
    if (folderId !== undefined && folderId && folderId !== existingPassword.folderId) {
      const targetFolder = await prisma.folder.findUnique({
        where: { id: folderId },
        select: { vaultId: true },
      });
      if (!targetFolder || targetFolder.vaultId !== existingPassword.vaultId) {
        return res.status(400).json({ message: 'Folder does not belong to the same vault' });
      }

      // Verify that caller has write access to the target folder (SEC-04)
      const targetAccess = await getFolderAccess(folderId, req.user.id);
      if (
        !targetAccess ||
        !['ADMINISTRATOR', 'READ_WRITE', 'FULL_ACCESS'].includes(targetAccess)
      ) {
        return res.status(403).json({
          message: 'Access denied: You do not have permission to move items into the target folder',
        });
      }
    }

    const effectiveFolderId = folderId || existingPassword.folderId;

    // Wrapped keys may only target recipients currently authorized in the
    // folder the entry will live in after this update.
    if (wrappedKeys && Object.keys(wrappedKeys).length > 0) {
      if (!(await validateWrappedKeys(effectiveFolderId, wrappedKeys))) {
        return res.status(400).json({ message: 'Wrapped keys contain unauthorized recipients' });
      }
    }

    const vaultTypeForGuard = await getVaultType(existingPassword.vaultId);

    // When the secret itself is re-encrypted, a wrapped key for the editor is
    // mandatory — otherwise every other user (and possibly the editor) would
    // permanently lose decrypt access.
    if (
      vaultTypeForGuard &&
      vaultTypeForGuard !== 'PERSONAL' &&
      encryptedPassword !== undefined &&
      (!wrappedKeys ||
        typeof wrappedKeys !== 'object' ||
        !wrappedKeys[req.user.id])
    ) {
      return res.status(400).json({
        message:
          'Encryption keys not ready — missing wrapped key for editor. Please re-enter your master password and retry.',
      });
    }

    const cleanTags = Array.isArray(tags)
      ? tags
          .map((tag) => String(tag).trim())
          .filter(Boolean)
          .filter((tag, index, arr) => {
            return (
              arr.findIndex(
                (item) => item.toLowerCase() === tag.toLowerCase()
              ) === index
            );
          })
      : undefined;

    const vaultPolicy = await getVaultPolicy(existingPassword.vaultId);
    if (vaultPolicy) {
      const policyCheck = validateAgainstPolicy(vaultPolicy, {
        strengthScore: req.body.strengthScore ?? existingPassword.strengthScore,
        isWeak: req.body.isWeak ?? existingPassword.isWeak,
        isAtRisk: req.body.isAtRisk ?? existingPassword.isAtRisk,
        type: effectiveType,
      });
      if (!policyCheck.valid) {
        return res.status(400).json({ message: policyCheck.message });
      }
    }

    const vaultType = await getVaultType(existingPassword.vaultId);
    if (await isUnauthorizedPersonalVaultMutation(existingPassword, req.user.id)) {
      return res.status(403).json({
        message: 'Only the personal vault owner can modify personal vault items',
      });
    }

    const updatedPassword = await prisma.$transaction(async (tx) => {
      // Archive current version to revision history before applying changes
      const summary = computeChangeSummary(existingPassword, req.body);
      const nextVersion = await archivePasswordRevision(tx, existingPassword, req.user.id, summary);

      const updated = await tx.passwordEntry.update({
        where: { id: req.params.id },
        data: {
          name,
          login,
          type: type || undefined,
          encryptedPassword,
          encryptedNote,
          encryptedFields: encryptedFields !== undefined ? encryptedFields || null : undefined,
          ...(displayMeta !== undefined && {
            displayMeta: sanitizeDisplayMeta(effectiveType, displayMeta),
          }),
          url,
          colorTag,
          folderId: folderId === undefined ? undefined : folderId,
          currentVersion: nextVersion,
          lastUpdatedAt: new Date(),
          strengthScore: req.body.strengthScore ?? undefined,
          isWeak: req.body.isWeak ?? undefined,
          isOld: req.body.isOld ?? undefined,
          isAtRisk: req.body.isAtRisk ?? undefined,
          isSensitive: req.body.isSensitive ?? undefined,
          ...(wrappedKeys !== undefined && { wrappedKeys }),

          ...(cleanTags !== undefined && {
            tags: {
              deleteMany: {},
              create: cleanTags.map((tagName) => ({
                tag: {
                  connectOrCreate: {
                    where: { name: tagName },
                    create: {
                      id: generateId('tag'),
                      name: tagName,
                    },
                  },
                },
              })),
            },
          }),
        },
        include: {
          tags: {
            include: {
              tag: true,
            },
          },
          folder: true,
          createdBy: {
            select: {
              id: true,
              fullName: true,
              email: true,
              encryptionSalt: true,
            },
          },
        },
      });

      if (wrappedKeys && typeof wrappedKeys === 'object') {
        const existingShares = await tx.passwordShare.findMany({
          where: { passwordId: req.params.id },
          select: { id: true, sharedWithId: true },
        });
        for (const share of existingShares) {
          const recipientWrappedKey = wrappedKeys[share.sharedWithId];
          if (recipientWrappedKey) {
            await tx.passwordShare.update({
              where: { id: share.id },
              data: {
                encryptedItemKey: recipientWrappedKey,
                ...(encryptedPassword !== undefined && {
                  reEncryptedPassword: encryptedPassword || null,
                }),
                ...(encryptedNote !== undefined && {
                  reEncryptedNote: encryptedNote || null,
                }),
                ...(encryptedFields !== undefined && {
                  reEncryptedFields: encryptedFields || null,
                }),
              },
            });
          }
        }
      }

      const isFolderChanged = existingPassword.folderId !== updated.folderId;
      const isNameChanged = Boolean(existingPassword.name && updated.name && existingPassword.name !== updated.name);
      let fromFolderName = null;
      let toFolderName = updated.folder?.name || null;
      if (isFolderChanged && existingPassword.folderId) {
        const fromF = await tx.folder.findUnique({
          where: { id: existingPassword.folderId },
          select: { name: true },
        });
        fromFolderName = fromF?.name || null;
      }

      await tx.activityLog.create({
        data: {
          id: await generateId('activityLog'),
          userId: req.user.id,
          action: 'UPDATE_PASSWORD',
          targetType: 'PasswordEntry',
          targetId: updated.id,
          metadata: {
            name: updated.name,
            login: updated.login,
            itemType: updated.type,
            folderId: updated.folderId,
            vaultId: updated.vaultId,
            tags: cleanTags || undefined,
            vaultType,
            ...(isNameChanged
              ? {
                  renamed: true,
                  previousName: existingPassword.name,
                  newName: updated.name,
                }
              : {}),
            ...(isFolderChanged
              ? {
                  moved: true,
                  fromFolderId: existingPassword.folderId,
                  fromFolderName,
                  toFolderId: updated.folderId,
                  toFolderName,
                }
              : {}),
          },
        },
      });

      return updated;
    });

    if (vaultType && vaultType !== 'PERSONAL') {
      notifyCollaboratorsOnPasswordChange({
        folderId: updatedPassword.folderId,
        vaultId: updatedPassword.vaultId,
        entry: updatedPassword,
        actorId: req.user.id,
        actionType: 'UPDATE',
        previousCreatedById: existingPassword.createdById,
      });
    }

    const allWrappedKeysUpdated = updatedPassword.wrappedKeys || {};
    const { wrappedKeys: _wk, ...passwordData } = updatedPassword;

    res.json({
      ...passwordData,
      myWrappedKey: allWrappedKeysUpdated[req.user.id] || null,
      wrappedUserIds: Object.keys(allWrappedKeysUpdated),
    });
  } catch (error) {
    console.error('Update password error:', error);
    res.status(500).json({ message: 'Server error' });
  }
};

// Collect the entry's id and all its descendants (via parentId) so a single
// soft-delete/restore covers a whole nested item tree at once.
const collectSubtreeIds = async (rootId) => {
  const ids = new Set([rootId]);
  let changed = true;
  while (changed) {
    changed = false;
    const rows = await prisma.passwordEntry.findMany({
      where: { parentId: { in: [...ids] } },
      select: { id: true },
    });
    for (const row of rows) {
      if (!ids.has(row.id)) {
        ids.add(row.id);
        changed = true;
      }
    }
  }
  return [...ids];
};

const deletePassword = async (req, res) => {
  try {
    const password = await prisma.passwordEntry.findUnique({
      where: { id: req.params.id },
    });

    if (!password) {
      return res.status(404).json({ message: 'Password not found' });
    }

    const access = await getPasswordItemAccess(password, req.user.id);
    const vaultType = await getVaultType(password.vaultId);

    if (await isUnauthorizedPersonalVaultMutation(password, req.user.id)) {
      return res.status(403).json({
        message: 'Only the personal vault owner can delete personal vault items',
      });
    }

    const hasPermission = access && ['ADMINISTRATOR', 'FULL_ACCESS'].includes(access);

    if (!hasPermission) {
      return res.status(403).json({ message: 'Access denied' });
    }

    const subtreeIds = await collectSubtreeIds(req.params.id);

    const now = new Date();

    await prisma.$transaction(async (tx) => {
      await tx.passwordEntry.updateMany({
        where: { id: { in: subtreeIds } },
        data: { deletedAt: now },
      });

      await tx.activityLog.create({
        data: {
          id: await generateId('activityLog'),
          userId: req.user.id,
          action: 'DELETE_PASSWORD',
          targetType: 'PasswordEntry',
          targetId: req.params.id,
          metadata: {
            name: password.name,
            login: password.login,
            itemType: password.type,
            folderId: password.folderId,
            vaultId: password.vaultId,
            vaultType,
            softDelete: true,
          },
        },
      });
    });

    if (vaultType && vaultType !== 'PERSONAL') {
      notifyCollaboratorsOnPasswordChange({
        folderId: password.folderId,
        vaultId: password.vaultId,
        entry: password,
        actorId: req.user.id,
        actionType: 'DELETE',
      });
    }

    res.json({ message: 'Password moved to trash' });
  } catch (error) {
    console.error('Delete password error:', error);
    res.status(500).json({ message: 'Server error' });
  }
};

const restorePassword = async (req, res) => {
  try {
    const password = await prisma.passwordEntry.findUnique({
      where: { id: req.params.id },
    });

    if (!password) {
      return res.status(404).json({ message: 'Password not found' });
    }

    if (!password.deletedAt) {
      return res.status(400).json({ message: 'Password is not in the trash' });
    }

    const access = await getPasswordItemAccess(password, req.user.id);
    if (!access || !['ADMINISTRATOR', 'FULL_ACCESS'].includes(access)) {
      return res.status(403).json({ message: 'Access denied' });
    }

    if (await isUnauthorizedPersonalVaultMutation(password, req.user.id)) {
      return res.status(403).json({
        message: 'Only the personal vault owner can restore personal vault items',
      });
    }

    let targetFolderId = password.folderId;
    let folderWasRestored = false;
    let folderName = null;

    if (targetFolderId) {
      const folderRecord = await prisma.folder.findUnique({
        where: { id: targetFolderId },
        select: { id: true, name: true, deletedAt: true },
      });
      if (!folderRecord) {
        targetFolderId = null;
      } else if (folderRecord.deletedAt) {
        folderWasRestored = true;
        folderName = folderRecord.name;
      } else {
        folderName = folderRecord.name;
      }
    }

    const subtreeIds = await collectSubtreeIds(req.params.id);
    const vaultType = await getVaultType(password.vaultId);

    await prisma.$transaction(async (tx) => {
      // 1. If parent folder was in trash, restore it so the password is not orphaned
      if (folderWasRestored && targetFolderId) {
        await tx.folder.update({
          where: { id: targetFolderId },
          data: { deletedAt: null },
        });

        await tx.activityLog.create({
          data: {
            id: await generateId('activityLog'),
            userId: req.user.id,
            action: 'RESTORE_FOLDER',
            targetType: 'Folder',
            targetId: targetFolderId,
            metadata: {
              name: folderName,
              vaultId: password.vaultId,
              folderId: targetFolderId,
              restoredViaChildPassword: true,
            },
          },
        });
      }

      await tx.passwordEntry.updateMany({
        where: { id: { in: subtreeIds } },
        data: {
          deletedAt: null,
          ...(targetFolderId !== password.folderId ? { folderId: targetFolderId } : {}),
        },
      });

      await tx.activityLog.create({
        data: {
          id: await generateId('activityLog'),
          userId: req.user.id,
          action: 'RESTORE_PASSWORD',
          targetType: 'PasswordEntry',
          targetId: req.params.id,
          metadata: {
            name: password.name,
            login: password.login,
            itemType: password.type,
            folderId: targetFolderId,
            vaultId: password.vaultId,
            vaultType,
            restored: true,
          },
        },
      });
    });

    if (vaultType && vaultType !== 'PERSONAL') {
      notifyCollaboratorsOnPasswordChange({
        folderId: targetFolderId,
        vaultId: password.vaultId,
        entry: password,
        actorId: req.user.id,
        actionType: 'RESTORE',
      });
    }

    res.json({
      message: 'Password restored successfully',
      folderRestored: folderWasRestored,
      folderId: targetFolderId,
      folderName,
    });
  } catch (error) {
    console.error('Restore password error:', error);
    res.status(500).json({ message: 'Server error' });
  }
};

const purgePassword = async (req, res) => {
  try {
    const password = await prisma.passwordEntry.findUnique({
      where: { id: req.params.id },
    });

    if (!password) {
      return res.status(404).json({ message: 'Password not found' });
    }

    if (!password.deletedAt) {
      return res.status(400).json({ message: 'Password is not in the trash' });
    }

    const access = await getPasswordItemAccess(password, req.user.id);
    if (!access || !['ADMINISTRATOR', 'FULL_ACCESS'].includes(access)) {
      return res.status(403).json({ message: 'Access denied' });
    }

    if (await isUnauthorizedPersonalVaultMutation(password, req.user.id)) {
      return res.status(403).json({
        message: 'Only the personal vault owner can restore personal vault items',
      });
    }

    const subtreeIds = await collectSubtreeIds(req.params.id);
    const vaultType = await getVaultType(password.vaultId);

    // Strict Super Admin Policy for Password Purging in Company/Shared Vaults:
    // Only a SUPER_ADMIN can purge credentials immediately.
    // Any other role (ADMIN or Member) requires Super Admin authorization.
    if (vaultType !== 'PERSONAL' && req.user.role !== 'SUPER_ADMIN') {
      const targetVault = await prisma.vault.findUnique({
        where: { id: password.vaultId },
        select: { name: true },
      });
      const vaultName = targetVault?.name || 'Company Vault';

      // Check if an approval request is already pending for this password
      const pendingRequests = await prisma.adminApprovalRequest.findMany({
        where: {
          actionType: 'PURGE_TRASH',
          status: 'PENDING',
          expiresAt: { gt: new Date() },
        },
      });
      const existingPending = pendingRequests.find((r) => r.payload?.passwordId === password.id);

      if (existingPending) {
        return res.status(202).json({
          approvalRequired: true,
          message: `A permanent purge request (#${existingPending.id}) for "${password.name}" is already pending Super Admin review.`,
          approvalRequest: existingPending,
        });
      }

      const approvalId = await generateId('req');
      const requesterRoleLabel = req.user.role === 'ADMIN' ? 'Administrator' : 'Member';

      const approvalRequest = await prisma.adminApprovalRequest.create({
        data: {
          id: approvalId,
          actionType: 'PURGE_TRASH',
          title: `Purge Password: ${password.name}`,
          description: `${requesterRoleLabel} ${req.user.fullName || req.user.email} requested permanent purge of "${password.name}" from Trash in "${vaultName}". Requires Super Admin approval.`,
          payload: {
            passwordId: password.id,
            passwordName: password.name,
            vaultId: password.vaultId,
            vaultName,
          },
          requesterId: req.user.id,
          status: 'PENDING',
          expiresAt: new Date(Date.now() + 48 * 60 * 60 * 1000), // 48h
        },
      });

      await prisma.activityLog.create({
        data: {
          id: await generateId('activity'),
          userId: req.user.id,
          action: 'CREATE_APPROVAL_REQUEST',
          targetType: 'APPROVAL_REQUEST',
          targetId: approvalId,
          metadata: {
            actionType: 'PURGE_TRASH',
            passwordId: password.id,
            passwordName: password.name,
            vaultId: password.vaultId,
          },
        },
      });

      return res.status(202).json({
        approvalRequired: true,
        message: `Super Admin Approval Required: Permanently purging passwords from a Company Vault requires authorization from a Super Admin. A pending approval request (#${approvalId}) has been submitted for Super Admin review.`,
        approvalRequest,
      });
    }

    await prisma.$transaction(async (tx) => {
      await tx.passwordEntry.deleteMany({
        where: { id: { in: subtreeIds } },
      });

      await tx.activityLog.create({
        data: {
          id: await generateId('activityLog'),
          userId: req.user.id,
          action: 'DELETE_PASSWORD',
          targetType: 'PasswordEntry',
          targetId: req.params.id,
          metadata: {
            name: password.name,
            folderId: password.folderId,
            vaultId: password.vaultId,
            vaultType,
            purged: true,
          },
        },
      });
    });

    res.json({ message: 'Password permanently deleted' });
  } catch (error) {
    console.error('Purge password error:', error);
    res.status(500).json({ message: 'Server error' });
  }
};

const getTrash = async (req, res) => {
  try {
    const { vaultId } = req.params;

    const vaultType = await getVaultType(vaultId);
    if (!vaultType || vaultType === 'PERSONAL') {
      return res.json([]);
    }

    const superAdmin = await isSuperAdminUser(req.user.id);
    const vaultAccess = await getVaultAccess(vaultId, req.user.id);
    const hasVaultLevelAccess =
      superAdmin || (vaultAccess && ['ADMINISTRATOR', 'FULL_ACCESS'].includes(vaultAccess));

    if (hasVaultLevelAccess) {
      const trash = await prisma.passwordEntry.findMany({
        where: {
          vaultId,
          deletedAt: { not: null },
        },
        include: {
          folder: true,
          tags: { include: { tag: true } },
        },
        orderBy: { deletedAt: 'desc' },
      });

      return res.json(trash.map((pw) => toClientPassword(pw, req.user.id)));
    }

    // Check folder permissions (direct + department) for non-admin users
    const memberDeptIds = await getUserDepartmentIds(req.user.id);
    const deptIds = await getDepartmentIdsWithAncestors(memberDeptIds);

    const candidateFolders = await prisma.folder.findMany({
      where: {
        vaultId,
        OR: [
          {
            permissions: {
              some: {
                userId: req.user.id,
                accessLevel: { in: ['ADMINISTRATOR', 'FULL_ACCESS'] },
              },
            },
          },
          ...(deptIds.length
            ? [
                {
                  departmentPermissions: {
                    some: {
                      departmentId: { in: deptIds },
                      accessLevel: { in: ['ADMINISTRATOR', 'FULL_ACCESS'] },
                    },
                  },
                },
              ]
            : []),
        ],
      },
      select: {
        id: true,
      },
    });

    const accessibleFolderIds = [];
    for (const f of candidateFolders) {
      const fAccess = await getFolderAccess(f.id, req.user.id);
      if (fAccess && ['ADMINISTRATOR', 'FULL_ACCESS'].includes(fAccess)) {
        accessibleFolderIds.push(f.id);
      }
    }

    if (!accessibleFolderIds.length) {
      return res.json([]);
    }

    const trash = await prisma.passwordEntry.findMany({
      where: {
        vaultId,
        folderId: { in: accessibleFolderIds },
        deletedAt: { not: null },
      },
      include: {
        folder: true,
        tags: { include: { tag: true } },
      },
      orderBy: { deletedAt: 'desc' },
    });

    res.json(trash.map((pw) => toClientPassword(pw, req.user.id)));
  } catch (error) {
    console.error('Get trash error:', error);
    res.status(500).json({ message: 'Server error' });
  }
};

const logCopyPassword = async (req, res) => {
  try {
    const password = await prisma.passwordEntry.findUnique({
      where: { id: req.params.id },
    });

    if (!password) {
      return res.status(404).json({ message: 'Password not found' });
    }

    if (password.deletedAt) {
      return res.status(404).json({ message: 'Password not found' });
    }

    const hasItemAccess = await getPasswordItemAccess(password, req.user.id);
    const hasShare = await prisma.passwordShare.findFirst({
      where: {
        passwordId: password.id,
        sharedWithId: req.user.id,
      },
    });

    const hasAccess = hasItemAccess && ['ADMINISTRATOR', 'READ_WRITE', 'READ_ONLY', 'FULL_ACCESS'].includes(hasItemAccess);

    if (!hasAccess && !hasShare) {
      return res.status(403).json({ message: 'Access denied' });
    }

    const vaultType = await getVaultType(password.vaultId);
    const isPersonal = vaultType === 'PERSONAL';

    const isAutofill = req.body?.mode === 'autofill';
    const fieldName = req.body?.fieldName || null;
    const action = isAutofill ? 'AUTOFILL_PASSWORD' : 'COPY_PASSWORD';
    const clientSource = req.body?.clientSource || (isAutofill ? 'EXTENSION' : 'WEB');
    const domain = req.body?.domain || null;
    const url = req.body?.url || null;

    await prisma.activityLog.create({
      data: {
        id: await generateId('activityLog'),
        userId: req.user.id,
        action,
        targetType: 'PasswordEntry',
        targetId: password.id,
        metadata: {
          name: password.name,
          login: password.login,
          itemType: password.type,
          folderId: password.folderId,
          vaultId: password.vaultId,
          vaultType,
          personalVault: isPersonal,
          mode: isAutofill ? 'autofill' : 'copy',
          clientSource,
          ...(fieldName ? { fieldName } : {}),
          ...(domain ? { domain } : {}),
          ...(url ? { url } : {}),
        },
      },
    });

    res.json({ message: `${action} activity logged` });
  } catch (error) {
    console.error('Log copy password error:', error);
    res.status(500).json({ message: 'Server error' });
  }
};

const logViewPassword = async (req, res) => {
  try {
    const password = await prisma.passwordEntry.findUnique({
      where: { id: req.params.id },
    });

    if (!password) {
      return res.status(404).json({ message: 'Password not found' });
    }

    if (password.deletedAt) {
      return res.status(404).json({ message: 'Password not found' });
    }

    const hasItemAccess = await getPasswordItemAccess(password, req.user.id);
    const hasShare = await prisma.passwordShare.findFirst({
      where: {
        passwordId: password.id,
        sharedWithId: req.user.id,
      },
    });

    const hasAccess = hasItemAccess && ['ADMINISTRATOR', 'READ_WRITE', 'READ_ONLY', 'FULL_ACCESS'].includes(hasItemAccess);

    if (!hasAccess && !hasShare) {
      return res.status(403).json({ message: 'Access denied' });
    }

    await prisma.passwordEntry.update({
      where: { id: password.id },
      data: {
        lastViewedAt: new Date(),
      },
    });

    const vaultType = await getVaultType(password.vaultId);
    const isPersonal = vaultType === 'PERSONAL';
    const clientSource = req.body?.clientSource || 'WEB';
    const fieldName = req.body?.fieldName || null;

    await prisma.activityLog.create({
      data: {
        id: await generateId('activityLog'),
        userId: req.user.id,
        action: 'VIEW_PASSWORD',
        targetType: 'PasswordEntry',
        targetId: password.id,
        metadata: {
          name: password.name,
          login: password.login,
          itemType: password.type,
          folderId: password.folderId,
          vaultId: password.vaultId,
          vaultType,
          personalVault: isPersonal,
          clientSource,
          ...(fieldName ? { fieldName } : {}),
        },
      },
    });

    res.json({ message: 'Password view activity logged' });
  } catch (error) {
    console.error('Log view password error:', error);
    res.status(500).json({ message: 'Server error' });
  }
};

const getPasswordActivity = async (req, res) => {
  try {
    const passwordId = req.params.id;
    const includeGroup = req.query.includeGroup === 'true';

    const password = await prisma.passwordEntry.findUnique({
      where: { id: passwordId },
      include: {
        vault: true,
        folder: true,
      },
    });

    if (!password) {
      return res.status(404).json({ message: 'Password not found' });
    }

    const hasItemAccess = await getPasswordItemAccess(password, req.user.id);
    const hasShare = await prisma.passwordShare.findFirst({
      where: {
        passwordId: password.id,
        sharedWithId: req.user.id,
      },
    });

    const isOwner =
      password.createdById === req.user.id ||
      (password.vault && password.vault.type === 'PERSONAL' && password.vault.ownerId === req.user.id);

    const isAuthorized =
      isOwner ||
      (hasItemAccess &&
      ['ADMINISTRATOR', 'READ_WRITE', 'READ_ONLY', 'FULL_ACCESS'].includes(hasItemAccess));

    if (!isAuthorized && !hasShare) {
      return res.status(403).json({ message: 'Access denied' });
    }

    let targetIds = [password.id];
    if (includeGroup && password.name) {
      const siblings = await prisma.passwordEntry.findMany({
        where: {
          vaultId: password.vaultId,
          name: password.name,
        },
        select: { id: true },
      });
      targetIds = siblings.map((s) => s.id);
    }

    const orConditions = [
      { targetId: { in: targetIds } },
      ...targetIds.map((id) => ({
        metadata: { path: ['passwordId'], equals: id },
      })),
    ];

    const logs = await prisma.activityLog.findMany({
      where: {
        OR: orConditions,
      },
      include: {
        user: {
          select: {
            id: true,
            fullName: true,
            email: true,
          },
        },
      },
      orderBy: {
        createdAt: 'desc',
      },
    });

    const enrichedLogs = logs.map((l) => ({
      ...l,
      metadata: {
        ...(l.metadata || {}),
        itemType: l.metadata?.itemType || password.type,
      },
    }));

    res.json(enrichedLogs);
  } catch (error) {
    console.error('Get password activity error:', error);
    res.status(500).json({ message: 'Server error' });
  }
};

const getPasswordsOwnedByUser = async (req, res) => {
  try {
    const passwords = await prisma.passwordEntry.findMany({
      where: { createdById: req.user.id },
      select: {
        id: true,
        encryptedPassword: true,
        encryptedNote: true,
        encryptedFields: true,
      },
    });

    res.json(passwords);
  } catch (error) {
    console.error('Get passwords owned by user error:', error);
    res.status(500).json({ message: 'Server error' });
  }
};

const getItemsNeedingWrapping = async (req, res) => {
  try {
    const { vaultId } = req.params;
    const userId = req.user.id;

    const vault = await prisma.vault.findUnique({
      where: { id: vaultId },
      select: { type: true },
    });

    if (!vault) {
      return res.status(404).json({ message: 'Vault not found' });
    }

    if (vault.type === 'PERSONAL') {
      return res.status(400).json({ message: 'Personal vaults do not support key wrapping' });
    }

    const vaultAccess = await getVaultAccess(vaultId, userId);
    let hasVaultOrFolderAccess = Boolean(vaultAccess);
    if (!hasVaultOrFolderAccess) {
      const candidateFolders = await prisma.folder.findMany({
        where: { vaultId, deletedAt: null },
        select: { id: true },
      });
      for (const f of candidateFolders) {
        const fAccess = await getFolderAccess(f.id, userId);
        if (fAccess) {
          hasVaultOrFolderAccess = true;
          break;
        }
      }
    }
    if (!hasVaultOrFolderAccess) {
      return res.status(403).json({ message: 'Access denied' });
    }

    const passwords = await prisma.passwordEntry.findMany({
      where: { vaultId, deletedAt: null },
      select: {
        id: true,
        name: true,
        folderId: true,
        wrappedKeys: true,
      },
    });

    const recipientsCache = {};
    const folderWritableCache = {};
    const result = [];

    for (const pw of passwords) {
      if (!pw.folderId) continue;

      if (!(pw.folderId in folderWritableCache)) {
        const folderAccess = await getFolderAccess(pw.folderId, userId);
        folderWritableCache[pw.folderId] =
          !!folderAccess &&
          ['ADMINISTRATOR', 'READ_WRITE', 'FULL_ACCESS'].includes(folderAccess);
      }
      if (!folderWritableCache[pw.folderId]) continue;

      const allWrappedKeys = pw.wrappedKeys || {};
      const myWrappedKey = allWrappedKeys[userId];

      // Only report items the caller can actually unwrap (they are the
      // ones who can re-wrap for missing recipients).
      if (!myWrappedKey) continue;

      if (!recipientsCache[pw.folderId]) {
        recipientsCache[pw.folderId] = await getFolderAuthorizedUserIds(pw.folderId);
      }

      const recipientIds = recipientsCache[pw.folderId] || [];
      const missingUserIds = recipientIds.filter((uid) => !allWrappedKeys[uid]);

      if (missingUserIds.length > 0) {
        result.push({
          id: pw.id,
          name: pw.name,
          folderId: pw.folderId,
          missingUserIds,
          myWrappedKey,
        });
      }
    }

    res.json(result);
  } catch (error) {
    console.error('Get items needing wrapping error:', error);
    res.status(500).json({ message: 'Server error' });
  }
};

const batchWrapKeys = async (req, res) => {
  try {
    const { wrappedFolders, wrappedPasswords } = req.body;

    if (!wrappedFolders && !wrappedPasswords) {
      return res.status(400).json({ message: 'wrappedFolders or wrappedPasswords is required' });
    }

    const canWriteFolder = async (folderId) => {
      const access = await getFolderAccess(folderId, req.user.id);
      return (
        !!access &&
        ['ADMINISTRATOR', 'READ_WRITE', 'FULL_ACCESS'].includes(access)
      );
    };

    let count = 0;

    await prisma.$transaction(async (tx) => {
      if (Array.isArray(wrappedFolders)) {
        for (const item of wrappedFolders) {
          if (!item.folderId || !item.wrappedKeys) continue;

          // Object-level authorization: only authorized writers may mutate
          // a folder's key material.
          if (!(await canWriteFolder(item.folderId))) {
            throw new Error('ACCESS_DENIED');
          }

          // Keys may only be stored for recipients currently authorized in the folder.
          if (!(await validateWrappedKeys(item.folderId, item.wrappedKeys))) {
            throw new Error('INVALID_WRAPPED_KEYS');
          }

          const existing = await tx.folder.findUnique({
            where: { id: item.folderId },
            select: { wrappedKeys: true },
          });

          // Merge so we never wipe other users' wrapped keys.
          const mergedWrappedKeys = {
            ...(existing?.wrappedKeys || {}),
            ...item.wrappedKeys,
          };

          await tx.folder.update({
            where: { id: item.folderId },
            data: { wrappedKeys: mergedWrappedKeys },
          });
          count += 1;
        }
      }

      if (Array.isArray(wrappedPasswords)) {
        for (const item of wrappedPasswords) {
          const passwordId = item.id || item.passwordId;
          if (!passwordId) continue;

          const hasKeyAdditions =
            item.wrappedKeys && Object.keys(item.wrappedKeys).length > 0;
          if (!hasKeyAdditions && !item.encryptedPassword && item.encryptedNote === undefined) {
            continue;
          }

          // Object-level authorization: only authorized writers may mutate
          // a password entry's ciphertext / key material.
          const pw = await tx.passwordEntry.findUnique({
            where: { id: passwordId },
            select: { folderId: true },
          });
          if (!pw || !pw.folderId || !(await canWriteFolder(pw.folderId))) {
            throw new Error('ACCESS_DENIED');
          }

          // If wrapped keys are supplied, they may only target recipients
          // authorized in the password's folder.
          if (item.wrappedKeys && Object.keys(item.wrappedKeys).length > 0) {
            if (!(await validateWrappedKeys(pw.folderId, item.wrappedKeys))) {
              throw new Error('INVALID_WRAPPED_KEYS');
            }
          }

          const existing = await tx.passwordEntry.findUnique({
            where: { id: passwordId },
            select: { wrappedKeys: true },
          });

          // Merge so we never wipe other users' wrapped keys.
          const mergedWrappedKeys = {
            ...(existing?.wrappedKeys || {}),
            ...(item.wrappedKeys || {}),
          };

          await tx.passwordEntry.update({
            where: { id: passwordId },
            data: {
              wrappedKeys: mergedWrappedKeys,
            },
          });
          count += 1;
        }
      }
    });

    res.json({ message: 'Keys wrapped successfully', count });
  } catch (error) {
    console.error('Batch wrap keys error:', error);
    if (error.message === 'ACCESS_DENIED') {
      return res.status(403).json({ message: 'Access denied' });
    }
    if (error.message === 'INVALID_WRAPPED_KEYS') {
      return res.status(400).json({ message: 'Wrapped keys contain unauthorized recipients' });
    }
    res.status(500).json({ message: 'Server error' });
  }
};

const getPasswordRevisions = async (req, res) => {
  try {
    const { id } = req.params;
    const existingPassword = await prisma.passwordEntry.findUnique({
      where: { id },
      select: {
        id: true,
        vaultId: true,
        folderId: true,
        currentVersion: true,
        deletedAt: true,
      },
    });

    if (!existingPassword || existingPassword.deletedAt) {
      return res.status(404).json({ message: 'Password not found' });
    }

    const access = await getPasswordItemAccess(existingPassword, req.user.id);
    if (!access) {
      return res.status(403).json({ message: 'Access denied' });
    }

    const policy = await getEffectiveOrganizationPolicy();
    const restrictReadOnly = policy?.restrictReadOnlyToAutofill !== false;
    if (restrictReadOnly && access === 'READ_ONLY') {
      return res.status(403).json({
        message: 'Version history is disabled under the Read-Only Autofill-Only security policy.',
      });
    }

    const revisions = await prisma.passwordRevision.findMany({
      where: { passwordId: id },
      orderBy: { version: 'desc' },
      include: {
        createdBy: {
          select: {
            id: true,
            fullName: true,
            email: true,
          },
        },
      },
    });

    // Record view audit log
    await prisma.activityLog.create({
      data: {
        id: generateId('activityLog'),
        userId: req.user.id,
        action: 'VIEW_PASSWORD_HISTORY',
        targetType: 'PASSWORD',
        targetId: id,
        metadata: {
          passwordId: id,
          currentVersion: existingPassword.currentVersion,
          revisionCount: revisions.length,
        },
      },
    });

    res.json({
      currentVersion: existingPassword.currentVersion || 1,
      revisions,
    });
  } catch (error) {
    console.error('Get password revisions error:', error);
    res.status(500).json({ message: 'Failed to fetch revision history' });
  }
};

const restorePasswordRevision = async (req, res) => {
  try {
    const { id, revisionId } = req.params;
    const existingPassword = await prisma.passwordEntry.findUnique({
      where: { id },
      include: { tags: true },
    });

    if (!existingPassword || existingPassword.deletedAt) {
      return res.status(404).json({ message: 'Password not found' });
    }

    const access = await getPasswordItemAccess(existingPassword, req.user.id);
    if (!access || !['ADMINISTRATOR', 'READ_WRITE', 'FULL_ACCESS'].includes(access)) {
      return res.status(403).json({ message: 'Write permission required to restore revisions' });
    }

    if (await isUnauthorizedPersonalVaultMutation(existingPassword, req.user.id)) {
      return res.status(403).json({
        message: 'Only the personal vault owner can restore personal vault revisions',
      });
    }

    const targetRevision = await prisma.passwordRevision.findFirst({
      where: {
        id: revisionId,
        passwordId: id,
      },
    });

    if (!targetRevision) {
      return res.status(404).json({ message: 'Target revision not found' });
    }

    const restoredPassword = await prisma.$transaction(async (tx) => {
      // 1. Archive current active state as a revision
      const nextVersion = await archivePasswordRevision(
        tx,
        existingPassword,
        req.user.id,
        `Prior to rollback to v${targetRevision.version}`
      );

      // 2. Overwrite PasswordEntry with target revision's data
      const updated = await tx.passwordEntry.update({
        where: { id },
        data: {
          name: targetRevision.name,
          login: targetRevision.login,
          type: targetRevision.type,
          encryptedPassword: targetRevision.encryptedPassword,
          encryptedFields: targetRevision.encryptedFields,
          encryptedNote: targetRevision.encryptedNote,
          wrappedKeys: targetRevision.wrappedKeys,
          url: targetRevision.url,
          colorTag: targetRevision.colorTag,
          currentVersion: nextVersion,
          lastUpdatedAt: new Date(),
        },
        include: {
          tags: {
            include: { tag: true },
          },
        },
      });

      // 3. Log activity
      await tx.activityLog.create({
        data: {
          id: generateId('activityLog'),
          userId: req.user.id,
          action: 'RESTORE_PASSWORD_VERSION',
          targetType: 'PASSWORD',
          targetId: id,
          metadata: {
            passwordId: id,
            restoredFromVersion: targetRevision.version,
            newActiveVersion: nextVersion,
          },
        },
      });

      return updated;
    });

    res.json({
      message: `Successfully restored version ${targetRevision.version}`,
      password: restoredPassword,
    });
  } catch (error) {
    console.error('Restore revision error:', error);
    res.status(500).json({ message: 'Failed to restore revision' });
  }
};

const updatePasswordDisplayMeta = async (req, res) => {
  try {
    const existingPassword = await prisma.passwordEntry.findUnique({
      where: { id: req.params.id },
      select: {
        id: true,
        type: true,
        vaultId: true,
        folderId: true,
        deletedAt: true,
      },
    });

    if (!existingPassword || existingPassword.deletedAt) {
      return res.status(404).json({ message: 'Password not found' });
    }

    if (await isUnauthorizedPersonalVaultMutation(existingPassword, req.user.id)) {
      return res.status(403).json({ message: 'Access denied' });
    }

    const access = await getPasswordItemAccess(existingPassword, req.user.id);
    if (
      !access ||
      !['ADMINISTRATOR', 'READ_WRITE', 'FULL_ACCESS'].includes(access)
    ) {
      return res.status(403).json({ message: 'Access denied' });
    }

    const sanitized = sanitizeDisplayMeta(existingPassword.type, req.body?.displayMeta);

    const updated = await prisma.passwordEntry.update({
      where: { id: existingPassword.id },
      data: { displayMeta: sanitized },
      select: { id: true, displayMeta: true },
    });

    res.json(updated);
  } catch (error) {
    console.error('Update displayMeta error:', error);
    res.status(500).json({ message: 'Server error' });
  }
};

module.exports = {
  createPassword,
  getPasswordsByVault,
  getPasswordById,
  updatePassword,
  updatePasswordDisplayMeta,
  deletePassword,
  restorePassword,
  purgePassword,
  getTrash,
  logCopyPassword,
  logViewPassword,
  getPasswordActivity,
  importPasswordsFromExcel,
  getPasswordsOwnedByUser,
  getItemsNeedingWrapping,
  batchWrapKeys,
  getPasswordRevisions,
  restorePasswordRevision,
};