const prisma = require('../config/prisma');
const generateId = require('../utils/generateId');
const createNotification = require('../utils/createNotification');
const { getPasswordItemAccess, isAdminUser } = require('../utils/permissions');
const { getEffectiveOrganizationPolicy } = require('../utils/organizationPolicy');

const VALID_ITEM_SHARE_LEVELS = ['READ_ONLY', 'READ_WRITE', 'FULL_ACCESS'];
const PERSONAL_VALID_SHARE_LEVELS = ['READ_ONLY', 'READ_WRITE'];
const ACCESS_LEVEL_LABELS = {
  READ_ONLY: 'Read Only (Autofill Only)',
  READ_WRITE: 'Read & Write (Can Edit)',
  FULL_ACCESS: 'Full Access',
};

const getShareAccessLabel = (accessLevel, vaultType) => {
  if (vaultType === 'PERSONAL' && accessLevel === 'READ_WRITE') {
    return 'View & Copy';
  }
  return ACCESS_LEVEL_LABELS[accessLevel] || accessLevel;
};

const validateItemShareAccessLevel = (password, accessLevel) => {
  if (!VALID_ITEM_SHARE_LEVELS.includes(accessLevel)) {
    return 'Invalid access level. Allowed values: READ_ONLY, READ_WRITE, FULL_ACCESS';
  }
  if (password?.vault?.type === 'PERSONAL' && !PERSONAL_VALID_SHARE_LEVELS.includes(accessLevel)) {
    return 'Personal Vault shares only support READ_ONLY or READ_WRITE (View & Copy)';
  }
  return null;
};

const canManagePasswordShares = async (password, user) => {
  const isAdmin = ['SUPER_ADMIN', 'ADMIN'].includes(user.role);
  const isOwner =
    password.createdById === user.id ||
    password.vault?.ownerId === user.id;

  if (isAdmin || isOwner) return true;

  const access = await getPasswordItemAccess(password, user.id);
  return ['ADMINISTRATOR', 'FULL_ACCESS'].includes(access);
};

const sharePassword = async (req, res) => {
  try {
    const { passwordId } = req.params;
    const {
      userId,
      accessLevel = 'READ_ONLY',
      encryptedItemKey,
      reEncryptedPassword,
      reEncryptedNote,
      reEncryptedFields,
    } = req.body;

    if (!userId) {
      return res.status(400).json({ message: 'User is required' });
    }

    if (!VALID_ITEM_SHARE_LEVELS.includes(accessLevel)) {
      return res.status(400).json({
        message: 'Invalid access level. Allowed values: READ_ONLY, READ_WRITE, FULL_ACCESS',
      });
    }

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

    const levelError = validateItemShareAccessLevel(password, accessLevel);
    if (levelError) {
      return res.status(400).json({ message: levelError });
    }

    const canShare = await canManagePasswordShares(password, req.user);
    if (!canShare) {
      return res.status(403).json({
        message: 'You do not have permission to share this item',
      });
    }

    const sharedUser = await prisma.user.findUnique({
      where: { id: userId },
    });

    if (!sharedUser) {
      return res.status(404).json({ message: 'User not found' });
    }

    if (sharedUser.id === req.user.id) {
      return res.status(400).json({
        message: 'You cannot share password with yourself',
      });
    }

    const share = await prisma.passwordShare.upsert({
      where: {
        passwordId_sharedWithId: {
          passwordId,
          sharedWithId: sharedUser.id,
        },
      },
      update: {
        accessLevel,
        ...(encryptedItemKey && { encryptedItemKey }),
        ...(reEncryptedPassword !== undefined && { reEncryptedPassword: reEncryptedPassword || null }),
        ...(reEncryptedNote !== undefined && { reEncryptedNote: reEncryptedNote || null }),
        ...(reEncryptedFields !== undefined && { reEncryptedFields: reEncryptedFields || null }),
      },
      create: {
        id: await generateId('passwordShare'),
        passwordId,
        sharedWithId: sharedUser.id,
        sharedById: req.user.id,
        accessLevel,
        encryptedItemKey: encryptedItemKey || null,
        reEncryptedPassword: reEncryptedPassword || null,
        reEncryptedNote: reEncryptedNote || null,
        reEncryptedFields: reEncryptedFields || null,
      },
      include: {
        sharedWith: {
          select: {
            id: true,
            fullName: true,
            email: true,
            role: true,
          },
        },
        sharedBy: {
          select: {
            id: true,
            fullName: true,
            email: true,
          },
        },
        password: {
          select: {
            id: true,
            name: true,
            type: true,
            login: true,
            url: true,
          },
        },
      },
    });

    await prisma.activityLog.create({
      data: {
        id: await generateId('activityLog'),
        userId: req.user.id,
        action: 'SHARE_PASSWORD',
        targetType: 'PasswordEntry',
        targetId: passwordId,
        metadata: {
          passwordId,
          name: password.name,
          accessLevel,
          sharedWithId: sharedUser.id,
          sharedWithName: sharedUser.fullName,
          sharedWithEmail: sharedUser.email,
          folderId: password.folderId,
          vaultId: password.vaultId,
        },
      },
    });

    await createNotification({
      userId: sharedUser.id,
      title: 'Password Shared',
      message: `${req.user.email} shared "${password.name}" with you (${getShareAccessLabel(accessLevel, password.vault?.type)})`,
      type: 'SHARE_PASSWORD',
      metadata: {
        passwordId,
        shareId: share.id,
        accessLevel,
        vaultId: password.vaultId,
        folderId: password.folderId,
      },
    });

    res.status(201).json(share);
  } catch (error) {
    console.error('Share password error:', error);
    res.status(500).json({ message: 'Server error' });
  }
};

const getSharedWithMe = async (req, res) => {
  try {
    const [currentUser, keyPair, sharedPasswords, admin, policy] = await Promise.all([
      prisma.user.findUnique({
        where: { id: req.user.id },
        select: { encryptionSalt: true },
      }),
      prisma.userKeyPair.findUnique({
        where: { userId: req.user.id },
        select: { encryptedPrivateKey: true, publicKey: true, salt: true },
      }),
      prisma.passwordShare.findMany({
        where: {
          sharedWithId: req.user.id,
        },
        include: {
          password: {
            include: {
              folder: true,
              vault: {
                select: {
                  id: true,
                  name: true,
                  type: true,
                  owner: {
                    select: {
                      id: true,
                      fullName: true,
                      email: true,
                      // Needed by legacy shares that were never re-encrypted
                      // for the recipient's key pair.
                      encryptionSalt: true,
                    },
                  },
                },
              },
              tags: {
                include: {
                  tag: true,
                },
              },
            },
          },
          sharedBy: {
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
      }),
      isAdminUser(req.user.id),
      getEffectiveOrganizationPolicy(),
    ]);

    const restrictReadOnly = policy?.restrictReadOnlyToAutofill !== false;

    const enrichedShares = await Promise.all(
      sharedPasswords.map(async (share) => {
        const effectiveAccess = share.password
          ? (await getPasswordItemAccess(share.password, req.user.id)) ||
            share.accessLevel ||
            'READ_ONLY'
          : share.accessLevel || 'READ_ONLY';

        let canViewSecrets = true;
        if (!admin && restrictReadOnly) {
          const hasWritableAccess = [
            'ADMINISTRATOR',
            'FULL_ACCESS',
            'READ_WRITE',
          ].includes(effectiveAccess);
          if (!hasWritableAccess) {
            canViewSecrets = false;
          }
        }
        return {
          ...share,
          accessLevel: share.accessLevel || 'READ_ONLY',
          effectiveAccess,
          canViewSecrets,
          password: share.password
            ? {
                ...share.password,
                effectiveAccess,
                canViewSecrets,
              }
            : share.password,
        };
      })
    );

    res.json({
      sharedPasswords: enrichedShares,
      userEncryptionSalt: currentUser?.encryptionSalt,
      userKeyPair: keyPair,
    });
  } catch (error) {
    console.error('Get shared with me error:', error);
    res.status(500).json({ message: 'Server error' });
  }
};

const removePasswordShare = async (req, res) => {
  try {
    const { shareId } = req.params;

    const share = await prisma.passwordShare.findUnique({
      where: { id: shareId },
      include: {
        sharedWith: true,
        password: {
          include: {
            vault: true,
          },
        },
      },
    });

    if (!share) {
      return res.status(404).json({ message: 'Share not found' });
    }

    const levelError = validateItemShareAccessLevel(share.password, accessLevel);
    if (levelError) {
      return res.status(400).json({ message: levelError });
    }

    const isSelfLeave = req.user.id === share.sharedWithId;
    const isAdmin = ['SUPER_ADMIN', 'ADMIN'].includes(req.user.role);
    const canRemove =
      isSelfLeave ||
      isAdmin ||
      share.sharedById === req.user.id ||
      (await canManagePasswordShares(share.password, req.user));

    if (!canRemove) {
      return res.status(403).json({ message: 'Access denied' });
    }

    await prisma.passwordShare.delete({
      where: { id: shareId },
    });

    await prisma.activityLog.create({
      data: {
        id: await generateId('activityLog'),
        userId: req.user.id,
        action: 'REVOKE_PASSWORD_SHARE',
        targetType: 'PasswordEntry',
        targetId: share.passwordId,
        metadata: {
          passwordId: share.passwordId,
          name: share.password?.name,
          revokedFromUserId: share.sharedWithId,
          revokedFromUserEmail: share.sharedWith?.email,
          revokedFromUserName: share.sharedWith?.fullName,
          vaultId: share.password?.vaultId,
          folderId: share.password?.folderId,
        },
      },
    });

    const notifyTargetUserId = isSelfLeave ? share.sharedById : share.sharedWithId;

    if (notifyTargetUserId) {
      await createNotification({
        userId: notifyTargetUserId,
        title: isSelfLeave ? 'Shared Password Left' : 'Password Access Removed',
        message: isSelfLeave
          ? `${req.user.fullName || 'A user'} removed themselves from shared password "${share.password.name}"`
          : `Your access to "${share.password.name}" was removed`,
        type: 'SHARE_PASSWORD',
        metadata: {
          passwordId: share.passwordId,
          shareId,
          vaultId: share.password.vaultId,
          folderId: share.password.folderId,
        },
      });
    }

    res.json({ message: 'Password share removed successfully' });
  } catch (error) {
    console.error('Remove password share error:', error);
    res.status(500).json({ message: 'Server error' });
  }
};

const getPasswordShares = async (req, res) => {
  try {
    const { passwordId } = req.params;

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

    const levelError = validateItemShareAccessLevel(password, accessLevel);
    if (levelError) {
      return res.status(400).json({ message: levelError });
    }

    const isAdmin = ['SUPER_ADMIN', 'ADMIN'].includes(req.user.role);
    const isOwner =
      password.createdById === req.user.id ||
      password.vault?.ownerId === req.user.id;

    let canView = isAdmin || isOwner;
    if (!canView) {
      const access = await getPasswordItemAccess(password, req.user.id);
      if (['ADMINISTRATOR', 'FULL_ACCESS', 'READ_WRITE'].includes(access)) {
        canView = true;
      }
    }

    if (!canView) {
      return res.status(403).json({ message: 'Access denied' });
    }

    const shares = await prisma.passwordShare.findMany({
      where: { passwordId },
      include: {
        sharedWith: {
          select: {
            id: true,
            fullName: true,
            email: true,
            role: true,
          },
        },
        sharedBy: {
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

    res.json(shares);
  } catch (error) {
    console.error('Get password shares error:', error);
    res.status(500).json({ message: 'Server error' });
  }
};

const updatePasswordSharePermission = async (req, res) => {
  try {
    const { shareId } = req.params;
    const { accessLevel } = req.body;

    if (!VALID_ITEM_SHARE_LEVELS.includes(accessLevel)) {
      return res.status(400).json({
        message: 'Invalid access level. Allowed values: READ_ONLY, READ_WRITE, FULL_ACCESS',
      });
    }

    const share = await prisma.passwordShare.findUnique({
      where: { id: shareId },
      include: {
        sharedWith: {
          select: {
            id: true,
            fullName: true,
            email: true,
            role: true,
          },
        },
        sharedBy: {
          select: {
            id: true,
            fullName: true,
            email: true,
          },
        },
        password: {
          include: {
            vault: true,
            folder: true,
          },
        },
      },
    });

    if (!share) {
      return res.status(404).json({ message: 'Share not found' });
    }

    const levelError = validateItemShareAccessLevel(share.password, accessLevel);
    if (levelError) {
      return res.status(400).json({ message: levelError });
    }

    const canManage = await canManagePasswordShares(share.password, req.user);
    if (!canManage) {
      return res.status(403).json({
        message: 'You do not have permission to manage share access for this item',
      });
    }

    if (share.accessLevel === accessLevel) {
      return res.json(share);
    }

    const updatedShare = await prisma.passwordShare.update({
      where: { id: shareId },
      data: { accessLevel },
      include: {
        sharedWith: {
          select: {
            id: true,
            fullName: true,
            email: true,
            role: true,
          },
        },
        sharedBy: {
          select: {
            id: true,
            fullName: true,
            email: true,
          },
        },
        password: {
          select: {
            id: true,
            name: true,
            type: true,
            login: true,
            url: true,
          },
        },
      },
    });

    await prisma.activityLog.create({
      data: {
        id: await generateId('activityLog'),
        userId: req.user.id,
        action: 'UPDATE_PASSWORD_SHARE_PERMISSION',
        targetType: 'PasswordEntry',
        targetId: share.passwordId,
        metadata: {
          passwordId: share.passwordId,
          shareId,
          name: share.password?.name,
          previousAccessLevel: share.accessLevel,
          newAccessLevel: accessLevel,
          sharedWithId: share.sharedWithId,
          sharedWithName: share.sharedWith?.fullName,
          sharedWithEmail: share.sharedWith?.email,
          vaultId: share.password?.vaultId,
          folderId: share.password?.folderId,
        },
      },
    });

    if (share.sharedWithId && share.sharedWithId !== req.user.id) {
      await createNotification({
        userId: share.sharedWithId,
        title: 'Shared Password Access Updated',
        message: `Your access to "${share.password?.name || 'an item'}" was changed to ${getShareAccessLabel(accessLevel, share.password?.vault?.type)}`,
        type: 'SHARE_PASSWORD',
        metadata: {
          passwordId: share.passwordId,
          shareId,
          accessLevel,
          vaultId: share.password?.vaultId,
          folderId: share.password?.folderId,
        },
      });
    }

    res.json(updatedShare);
  } catch (error) {
    console.error('Update password share permission error:', error);
    res.status(500).json({ message: 'Server error' });
  }
};

module.exports = {
  sharePassword,
  updatePasswordSharePermission,
  getSharedWithMe,
  removePasswordShare,
  getPasswordShares,
};