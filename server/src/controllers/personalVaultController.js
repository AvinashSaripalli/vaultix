const prisma = require('../config/prisma');
const generateId = require('../utils/generateId');
const { VALID_ITEM_TYPES, validateItemFields, validateLoginForType } = require('../utils/itemFieldSchemas');
const { sanitizeDisplayMeta } = require('../utils/displayMeta');
const { getFolderAccess } = require('../utils/permissions');
const { getEffectiveOrganizationPolicy } = require('../utils/organizationPolicy');
const { computeChangeSummary, archivePasswordRevision } = require('../utils/revisionHelper');
const { sortFoldersAsc } = require('../utils/sortFolders');

const toClientPassword = (pw, userId) => {
  if (!pw) return pw;
  const allWrappedKeys = pw.wrappedKeys || {};
  const { wrappedKeys, ...rest } = pw;
  return {
    ...rest,
    myWrappedKey: allWrappedKeys[userId] || null,
    wrappedUserIds: Object.keys(allWrappedKeys),
  };
};

const makeSlug = (name, userId) =>
  `${name}-${userId}`
    .toLowerCase()
    .trim()
    .replace(/\s+/g, '-')
    .replace(/[^a-z0-9-]/g, '');

const ITEM_TYPES = VALID_ITEM_TYPES;

const getOrCreateMyVault = async (req, res) => {
  try {
    let vault = await prisma.vault.findFirst({
      where: {
        ownerId: req.user.id,
        type: 'PERSONAL',
      },
      include: {
        folders: {
          orderBy: { createdAt: 'asc' },
        },
        passwords: {
          include: {
            tags: {
              include: {
                tag: true,
              },
            },
            folder: true,
          },
          where: {
            deletedAt: null,
          },
          orderBy: { createdAt: 'desc' },
        },
      },
    });

    if (!vault) {
      vault = await prisma.$transaction(async (tx) => {
        const newVault = await tx.vault.create({
          data: {
            id: await generateId('vault'),
            name: 'My Vault',
            type: 'PERSONAL',
            slug: makeSlug('my-vault', req.user.id),
            ownerId: req.user.id,
          },
          include: {
            folders: true,
            passwords: true,
          },
        });

        await tx.activityLog.create({
          data: {
            id: await generateId('activityLog'),
            userId: req.user.id,
            action: 'CREATE_VAULT',
            targetType: 'Vault',
            targetId: newVault.id,
            metadata: {
              vaultId: newVault.id,
              type: 'PERSONAL',
              personalVault: true,
            },
          },
        });

        return newVault;
      });
    }

    if (vault && vault.folders) {
      vault.folders = sortFoldersAsc(vault.folders);
    }

    if (vault && vault.passwords) {
      vault.passwords = vault.passwords.map((p) => toClientPassword(p, req.user.id));
    }

    res.json(vault);
  } catch (error) {
    console.error('Get/Create my vault error:', error);
    res.status(500).json({ message: 'Server error' });
  }
};

const createMyVaultFolder = async (req, res) => {
  try {
    const { name } = req.body;

    if (!name) {
      return res.status(400).json({ message: 'Folder name is required' });
    }

    const vault = await prisma.vault.findFirst({
      where: {
        ownerId: req.user.id,
        type: 'PERSONAL',
      },
    });

    if (!vault) {
      return res.status(404).json({ message: 'Personal vault not found' });
    }

    const folder = await prisma.folder.create({
      data: {
        id: await generateId('folder'),
        name,
        vaultId: vault.id,
        parentId: null,
      },
    });

    await prisma.activityLog.create({
      data: {
        id: await generateId('activityLog'),
        userId: req.user.id,
        action: 'CREATE_FOLDER',
        targetType: 'Folder',
        targetId: folder.id,
        metadata: {
          vaultId: vault.id,
          folderId: folder.id,
          personalVault: true,
        },
      },
    });

    res.status(201).json(folder);
  } catch (error) {
    console.error('Create my vault folder error:', error);
    res.status(500).json({ message: 'Server error' });
  }
};

const getMyVaultFolders = async (req, res) => {
  try {
    const vault = await prisma.vault.findFirst({
      where: {
        ownerId: req.user.id,
        type: 'PERSONAL',
      },
    });

    if (!vault) {
      return res.json([]);
    }

    // Self-healing: If any personal folder was in trash but contains active passwords, restore it
    await prisma.folder.updateMany({
      where: {
        vaultId: vault.id,
        deletedAt: { not: null },
        passwords: {
          some: {
            deletedAt: null,
          },
        },
      },
      data: {
        deletedAt: null,
      },
    });

    const folders = await prisma.folder.findMany({
      where: {
        vaultId: vault.id,
        deletedAt: null,
      },
      orderBy: {
        createdAt: 'asc',
      },
    });

    res.json(sortFoldersAsc(folders));
  } catch (error) {
    console.error('Get my vault folders error:', error);
    res.status(500).json({ message: 'Server error' });
  }
};

const createMyVaultPassword = async (req, res) => {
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
      folderId,
      parentId,
      tags = [],
      type = 'LOGIN',
    } = req.body;

    if (!ITEM_TYPES.includes(type)) {
      return res.status(400).json({ message: 'Invalid item type' });
    }

    if (!name || !folderId) {
      return res.status(400).json({ message: 'name and folderId are required' });
    }

    const loginCheck = validateLoginForType(type, login);
    if (!loginCheck.valid) {
      return res.status(400).json({ message: loginCheck.message });
    }

    if (type === 'LOGIN' && !encryptedPassword) {
      return res.status(400).json({
        message: 'encryptedPassword is required for LOGIN items',
      });
    }

    if (encryptedFields && type !== 'LOGIN' && type !== 'SECURE_NOTE') {
      let parsedFields;
      try {
        parsedFields = typeof encryptedFields === 'string'
          ? JSON.parse(encryptedFields)
          : encryptedFields;
      } catch {
        return res.status(400).json({ message: 'encryptedFields must be valid JSON' });
      }
      const fieldCheck = validateItemFields(type, parsedFields);
      if (!fieldCheck.valid) {
        return res.status(400).json({ message: fieldCheck.message });
      }
    }

    const vault = await prisma.vault.findFirst({
      where: {
        ownerId: req.user.id,
        type: 'PERSONAL',
      },
    });

    if (!vault) {
      return res.status(404).json({ message: 'Personal vault not found' });
    }

    const folder = await prisma.folder.findFirst({
      where: {
        id: folderId,
        vaultId: vault.id,
      },
    });

    if (!folder) {
      return res.status(403).json({ message: 'Invalid personal folder' });
    }

    if (parentId) {
      const parent = await prisma.passwordEntry.findFirst({
        where: { id: parentId, vaultId: vault.id },
      });

      if (!parent) {
        return res.status(400).json({ message: 'Invalid parent item' });
      }
    }

    const passwordEntry = await prisma.$transaction(async (tx) => {
      const entry = await tx.passwordEntry.create({
        data: {
          id: await generateId('passwordEntry'),
          name,
          login: login || '',
          type,
          encryptedPassword: encryptedPassword || '',
          encryptedFields,
          encryptedNote,
          displayMeta: sanitizeDisplayMeta(type, displayMeta),
          wrappedKeys: req.body.wrappedKeys || null,
          url,
          colorTag,
          vaultId: vault.id,
          folderId,
          parentId: parentId || null,
          createdById: req.user.id,
          lastUpdatedAt: new Date(),
          strengthScore: req.body.strengthScore ?? 40,
          isWeak: req.body.isWeak ?? false,
          isSensitive:
            req.body.isSensitive !== undefined
              ? Boolean(req.body.isSensitive)
              : type !== 'LOGIN' && type !== 'SECURE_NOTE',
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
          folder: true,
          parent: true,
          tags: {
            include: {
              tag: true,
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
            vaultId: vault.id,
            folderId,
            personalVault: true,
          },
        },
      });

      return entry;
    });

    res.status(201).json(toClientPassword(passwordEntry, req.user.id));
  } catch (error) {
    console.error('Create my vault password error:', error);
    res.status(500).json({ message: 'Server error' });
  }
};

const getMyVaultPasswords = async (req, res) => {
  try {
    const vault = await prisma.vault.findFirst({
      where: {
        ownerId: req.user.id,
        type: 'PERSONAL',
      },
    });

    if (!vault) {
      return res.json([]);
    }

    const passwords = await prisma.passwordEntry.findMany({
      where: {
        vaultId: vault.id,
        deletedAt: null,
      },
      include: {
        folder: true,
        tags: {
          include: {
            tag: true,
          },
        },
        shares: {
          select: {
            id: true,
            sharedWithId: true,
          },
        },
      },
      orderBy: {
        createdAt: 'desc',
      },
    });

    res.json(passwords.map((p) => toClientPassword(p, req.user.id)));
  } catch (error) {
    console.error('Get my vault passwords error:', error);
    res.status(500).json({ message: 'Server error' });
  }
};

const updateMyVaultFolder = async (req, res) => {
  try {
    const { folderId } = req.params;
    const { name } = req.body;

    if (!name) {
      return res.status(400).json({ message: 'Folder name is required' });
    }

    const vault = await prisma.vault.findFirst({
      where: {
        ownerId: req.user.id,
        type: 'PERSONAL',
      },
    });

    if (!vault) {
      return res.status(404).json({ message: 'Personal vault not found' });
    }

    const folder = await prisma.folder.findFirst({
      where: {
        id: folderId,
        vaultId: vault.id,
      },
    });

    if (!folder) {
      return res.status(404).json({ message: 'Folder not found' });
    }

    const updatedFolder = await prisma.folder.update({
      where: { id: folderId },
      data: { name },
    });

    await prisma.activityLog.create({
      data: {
        id: await generateId('activityLog'),
        userId: req.user.id,
        action: 'UPDATE_FOLDER',
        targetType: 'Folder',
        targetId: folder.id,
        metadata: {
          name: updatedFolder.name,
          vaultId: vault.id,
          folderId: folder.id,
          personalVault: true,
        },
      },
    });

    res.json(updatedFolder);
  } catch (error) {
    console.error('Update my vault folder error:', error);
    res.status(500).json({ message: 'Server error' });
  }
};

const deleteMyVaultFolder = async (req, res) => {
  try {
    const { folderId } = req.params;

    const vault = await prisma.vault.findFirst({
      where: {
        ownerId: req.user.id,
        type: 'PERSONAL',
      },
    });

    if (!vault) {
      return res.status(404).json({ message: 'Personal vault not found' });
    }

    const folder = await prisma.folder.findFirst({
      where: {
        id: folderId,
        vaultId: vault.id,
      },
      include: {
        passwords: true,
      },
    });

    if (!folder) {
      return res.status(404).json({ message: 'Folder not found' });
    }

    if (folder.deletedAt) {
      return res.status(400).json({ message: 'Folder is already in trash' });
    }

    const now = new Date();

    await prisma.$transaction(async (tx) => {
      // 1. Soft-delete folder
      await tx.folder.update({
        where: { id: folderId },
        data: { deletedAt: now },
      });

      // 2. Soft-delete active passwords inside this folder
      await tx.passwordEntry.updateMany({
        where: {
          folderId,
          deletedAt: null,
        },
        data: { deletedAt: now },
      });

      await tx.activityLog.create({
        data: {
          id: await generateId('activityLog'),
          userId: req.user.id,
          action: 'DELETE_FOLDER',
          targetType: 'Folder',
          targetId: folder.id,
          metadata: {
            name: folder.name,
            vaultId: vault.id,
            folderId: folder.id,
            personalVault: true,
            softDelete: true,
          },
        },
      });
    });

    res.json({ message: 'Folder and its passwords moved to trash' });
  } catch (error) {
    console.error('Delete my vault folder error:', error);
    res.status(500).json({ message: 'Server error' });
  }
};

const restoreMyVaultFolder = async (req, res) => {
  try {
    const { folderId } = req.params;

    const vault = await prisma.vault.findFirst({
      where: {
        ownerId: req.user.id,
        type: 'PERSONAL',
      },
    });

    if (!vault) {
      return res.status(404).json({ message: 'Personal vault not found' });
    }

    const folder = await prisma.folder.findFirst({
      where: {
        id: folderId,
        vaultId: vault.id,
      },
    });

    if (!folder) {
      return res.status(404).json({ message: 'Folder not found' });
    }

    if (!folder.deletedAt) {
      return res.status(400).json({ message: 'Folder is not in trash' });
    }

    await prisma.$transaction(async (tx) => {
      // 1. Restore folder
      await tx.folder.update({
        where: { id: folderId },
        data: { deletedAt: null },
      });

      // 2. Restore all passwords in this folder that were in trash
      await tx.passwordEntry.updateMany({
        where: {
          folderId,
          deletedAt: { not: null },
        },
        data: { deletedAt: null },
      });

      await tx.activityLog.create({
        data: {
          id: await generateId('activityLog'),
          userId: req.user.id,
          action: 'UPDATE_FOLDER',
          targetType: 'Folder',
          targetId: folder.id,
          metadata: {
            name: folder.name,
            vaultId: vault.id,
            folderId: folder.id,
            personalVault: true,
            restored: true,
          },
        },
      });
    });

    res.json({ message: 'Folder and passwords restored successfully' });
  } catch (error) {
    console.error('Restore my vault folder error:', error);
    res.status(500).json({ message: 'Server error' });
  }
};

const purgeMyVaultFolder = async (req, res) => {
  try {
    const { folderId } = req.params;

    const vault = await prisma.vault.findFirst({
      where: {
        ownerId: req.user.id,
        type: 'PERSONAL',
      },
    });

    if (!vault) {
      return res.status(404).json({ message: 'Personal vault not found' });
    }

    const folder = await prisma.folder.findFirst({
      where: {
        id: folderId,
        vaultId: vault.id,
      },
    });

    if (!folder) {
      return res.status(404).json({ message: 'Folder not found' });
    }

    if (!folder.deletedAt) {
      return res.status(400).json({ message: 'Folder is not in trash' });
    }

    await prisma.$transaction(async (tx) => {
      // 1. Permanently delete all passwords in this folder
      await tx.passwordEntry.deleteMany({
        where: { folderId },
      });

      // 2. Permanently delete folder
      await tx.folder.delete({
        where: { id: folderId },
      });

      await tx.activityLog.create({
        data: {
          id: await generateId('activityLog'),
          userId: req.user.id,
          action: 'DELETE_FOLDER',
          targetType: 'Folder',
          targetId: folder.id,
          metadata: {
            name: folder.name,
            vaultId: vault.id,
            folderId: folder.id,
            personalVault: true,
            purged: true,
          },
        },
      });
    });

    res.json({ message: 'Folder and contents permanently deleted' });
  } catch (error) {
    console.error('Purge my vault folder error:', error);
    res.status(500).json({ message: 'Server error' });
  }
};

const getMyVaultFolderTrash = async (req, res) => {
  try {
    const vault = await prisma.vault.findFirst({
      where: {
        ownerId: req.user.id,
        type: 'PERSONAL',
      },
    });

    if (!vault) {
      return res.json([]);
    }

    const trash = await prisma.folder.findMany({
      where: {
        vaultId: vault.id,
        deletedAt: { not: null },
      },
      include: {
        _count: {
          select: { passwords: true },
        },
      },
      orderBy: {
        deletedAt: 'desc',
      },
    });

    res.json(trash);
  } catch (error) {
    console.error('Get my vault folder trash error:', error);
    res.status(500).json({ message: 'Server error' });
  }
};

const updateMyVaultPassword = async (req, res) => {
  try {
    const { passwordId } = req.params;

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
      parentId,
      tags,
      type,
    } = req.body;

    if (type !== undefined && !ITEM_TYPES.includes(type)) {
      return res.status(400).json({ message: 'Invalid item type' });
    }

    if (type !== undefined) {
      const loginCheck = validateLoginForType(type, login);
      if (!loginCheck.valid) {
        return res.status(400).json({ message: loginCheck.message });
      }
    }

    const cleanTags = Array.isArray(tags)
      ? tags
          .map((tag) => String(tag).trim())
          .filter(Boolean)
          .filter((tag, index, arr) => {
            return (
              arr.findIndex(
                (t) => t.toLowerCase() === tag.toLowerCase()
              ) === index
            );
          })
      : undefined;

    const vault = await prisma.vault.findFirst({
      where: {
        ownerId: req.user.id,
        type: 'PERSONAL',
      },
    });

    if (!vault) {
      return res.status(404).json({ message: 'Personal vault not found' });
    }

    const password = await prisma.passwordEntry.findFirst({
      where: {
        id: passwordId,
        vaultId: vault.id,
      },
    });

    if (!password) {
      return res.status(404).json({ message: 'Password not found' });
    }

    if (password.deletedAt) {
      return res.status(404).json({ message: 'Password not found' });
    }

    if (encryptedFields !== undefined && encryptedFields) {
      const effectiveType = type || password.type;
      if (effectiveType !== 'LOGIN' && effectiveType !== 'SECURE_NOTE') {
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
    }

    if (folderId) {
      const folder = await prisma.folder.findFirst({
        where: {
          id: folderId,
          vaultId: vault.id,
        },
      });

      if (!folder) {
        return res.status(400).json({ message: 'Invalid folder' });
      }
    }

    let finalParentId = parentId === undefined ? undefined : parentId || null;

    if (finalParentId) {
      if (finalParentId === passwordId) {
        return res.status(400).json({ message: 'An item cannot be its own parent' });
      }

      const parent = await prisma.passwordEntry.findFirst({
        where: { id: finalParentId, vaultId: vault.id },
      });

      if (!parent) {
        return res.status(400).json({ message: 'Invalid parent item' });
      }

      let cursor = parent;
      while (cursor?.parentId) {
        if (cursor.parentId === passwordId) {
          return res.status(400).json({ message: 'Invalid parent item' });
        }
        cursor = await prisma.passwordEntry.findFirst({
          where: { id: cursor.parentId },
          select: { id: true, parentId: true },
        });
      }
    }

    const updatedPassword = await prisma.$transaction(async (tx) => {
      // Archive current version to revision history before applying changes
      const summary = computeChangeSummary(password, req.body);
      const nextVersion = await archivePasswordRevision(tx, password, req.user.id, summary);

      const updated = await tx.passwordEntry.update({
        where: { id: passwordId },
        data: {
          name,
          login,
          type,
          encryptedPassword,
          encryptedFields:
            encryptedFields !== undefined ? encryptedFields || null : undefined,
          encryptedNote,
          ...(displayMeta !== undefined && {
            displayMeta: sanitizeDisplayMeta(type || password.type, displayMeta),
          }),
          wrappedKeys: req.body.wrappedKeys !== undefined ? req.body.wrappedKeys : undefined,
          url,
          colorTag,
          folderId,
          parentId: finalParentId,
          currentVersion: nextVersion,
          lastUpdatedAt: new Date(),
          strengthScore: req.body.strengthScore ?? undefined,
          isWeak: req.body.isWeak ?? undefined,
          isOld: req.body.isOld ?? undefined,
          isAtRisk: req.body.isAtRisk ?? undefined,
          isSensitive: req.body.isSensitive ?? undefined,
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
          folder: true,
          parent: true,
          tags: {
            include: {
              tag: true,
            },
          },
          shares: {
            select: {
              id: true,
              sharedWithId: true,
            },
          },
        },
      });

      const isFolderChanged = password.folderId !== folderId;
      const isNameChanged = Boolean(password.name && updated.name && password.name !== updated.name);
      let fromFolderName = null;
      let toFolderName = updated.folder?.name || null;
      if (isFolderChanged && password.folderId) {
        const fromF = await tx.folder.findUnique({
          where: { id: password.folderId },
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
          targetId: password.id,
          metadata: {
            name: updated.name,
            vaultId: vault.id,
            folderId,
            personalVault: true,
            vaultType: 'PERSONAL',
            ...(isNameChanged
              ? {
                  renamed: true,
                  previousName: password.name,
                  newName: updated.name,
                }
              : {}),
            ...(isFolderChanged
              ? {
                  moved: true,
                  fromFolderId: password.folderId,
                  fromFolderName,
                  toFolderId: folderId,
                  toFolderName,
                }
              : {}),
          },
        },
      });

      return updated;
    });

    res.json(toClientPassword(updatedPassword, req.user.id));
  } catch (error) {
    console.error('Update my vault password error:', error);
    res.status(500).json({ message: 'Server error' });
  }
};

const collectMyVaultSubtreeIds = async (rootId, vaultId) => {
  const ids = new Set([rootId]);
  let changed = true;
  while (changed) {
    changed = false;
    const rows = await prisma.passwordEntry.findMany({
      where: { vaultId, parentId: { in: [...ids] } },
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

const deleteMyVaultPassword = async (req, res) => {
  try {
    const { passwordId } = req.params;

    const vault = await prisma.vault.findFirst({
      where: {
        ownerId: req.user.id,
        type: 'PERSONAL',
      },
    });

    if (!vault) {
      return res.status(404).json({ message: 'Personal vault not found' });
    }

    const password = await prisma.passwordEntry.findFirst({
      where: {
        id: passwordId,
        vaultId: vault.id,
      },
    });

    if (!password) {
      return res.status(404).json({ message: 'Password not found' });
    }

    const subtreeIds = await collectMyVaultSubtreeIds(passwordId, vault.id);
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
          targetId: passwordId,
          metadata: {
            name: password.name,
            vaultId: vault.id,
            folderId: password.folderId,
            personalVault: true,
            softDelete: true,
          },
        },
      });
    });

    res.json({ message: 'Password moved to trash' });
  } catch (error) {
    console.error('Delete my vault password error:', error);
    res.status(500).json({ message: 'Server error' });
  }
};

const restoreMyVaultPassword = async (req, res) => {
  try {
    const { passwordId } = req.params;

    const vault = await prisma.vault.findFirst({
      where: { ownerId: req.user.id, type: 'PERSONAL' },
    });

    if (!vault) {
      return res.status(404).json({ message: 'Personal vault not found' });
    }

    const password = await prisma.passwordEntry.findFirst({
      where: { id: passwordId, vaultId: vault.id },
    });

    if (!password) {
      return res.status(404).json({ message: 'Password not found' });
    }

    if (!password.deletedAt) {
      return res.status(400).json({ message: 'Password is not in the trash' });
    }

    const subtreeIds = await collectMyVaultSubtreeIds(passwordId, vault.id);

    let targetFolderId = password.folderId;
    let folderWasRestored = false;
    let folderName = null;

    if (targetFolderId) {
      const folderRecord = await prisma.folder.findFirst({
        where: { id: targetFolderId, vaultId: vault.id },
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

    await prisma.$transaction(async (tx) => {
      // 1. If folder was in trash, restore it so the password is not orphaned
      if (folderWasRestored && targetFolderId) {
        await tx.folder.update({
          where: { id: targetFolderId },
          data: { deletedAt: null },
        });

        await tx.activityLog.create({
          data: {
            id: await generateId('activityLog'),
            userId: req.user.id,
            action: 'UPDATE_FOLDER',
            targetType: 'Folder',
            targetId: targetFolderId,
            metadata: {
              name: folderName,
              vaultId: vault.id,
              folderId: targetFolderId,
              personalVault: true,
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
    });

    res.json({
      message: 'Password restored successfully',
      folderRestored: folderWasRestored,
      folderId: targetFolderId,
      folderName,
    });
  } catch (error) {
    console.error('Restore my vault password error:', error);
    res.status(500).json({ message: 'Server error' });
  }
};

const purgeMyVaultPassword = async (req, res) => {
  try {
    const { passwordId } = req.params;

    const vault = await prisma.vault.findFirst({
      where: { ownerId: req.user.id, type: 'PERSONAL' },
    });

    if (!vault) {
      return res.status(404).json({ message: 'Personal vault not found' });
    }

    const password = await prisma.passwordEntry.findFirst({
      where: { id: passwordId, vaultId: vault.id },
    });

    if (!password) {
      return res.status(404).json({ message: 'Password not found' });
    }

    if (!password.deletedAt) {
      return res.status(400).json({ message: 'Password is not in the trash' });
    }

    const subtreeIds = await collectMyVaultSubtreeIds(passwordId, vault.id);

    await prisma.passwordEntry.deleteMany({
      where: { id: { in: subtreeIds } },
    });

    res.json({ message: 'Password permanently deleted' });
  } catch (error) {
    console.error('Purge my vault password error:', error);
    res.status(500).json({ message: 'Server error' });
  }
};

const getMyVaultTrash = async (req, res) => {
  try {
    const vault = await prisma.vault.findFirst({
      where: { ownerId: req.user.id, type: 'PERSONAL' },
    });

    if (!vault) {
      return res.json([]);
    }

    const trash = await prisma.passwordEntry.findMany({
      where: {
        vaultId: vault.id,
        deletedAt: { not: null },
      },
      include: {
        folder: true,
        tags: { include: { tag: true } },
      },
      orderBy: { deletedAt: 'desc' },
    });

    res.json(trash);
  } catch (error) {
    console.error('Get my vault trash error:', error);
    res.status(500).json({ message: 'Server error' });
  }
};

const getPasswordShares = async (req, res) => {
  try {
    const { passwordId } = req.params;

    const vault = await prisma.vault.findFirst({
      where: {
        ownerId: req.user.id,
        type: 'PERSONAL',
      },
    });

    if (!vault) {
      return res.status(404).json({ message: 'Personal vault not found' });
    }

    const password = await prisma.passwordEntry.findFirst({
      where: {
        id: passwordId,
        vaultId: vault.id,
      },
    });

    if (!password) {
      return res.status(404).json({ message: 'Password not found' });
    }

    const shares = await prisma.passwordShare.findMany({
      where: { passwordId },
      include: {
        sharedWith: {
          select: {
            id: true,
            fullName: true,
            email: true,
          },
        },
      },
      orderBy: { createdAt: 'desc' },
    });

    res.json(shares);
  } catch (error) {
    console.error('Get password shares error:', error);
    res.status(500).json({ message: 'Server error' });
  }
};

const transferPasswordToCompanyVault = async (req, res) => {
  try {
    const { passwordId } = req.params;
    const {
      targetFolderId,
      encryptedPassword,
      encryptedFields,
      encryptedNote,
      wrappedKeys,
    } = req.body;

    if (!targetFolderId) {
      return res.status(400).json({ message: 'Target folder ID is required' });
    }

    const personalVault = await prisma.vault.findFirst({
      where: { ownerId: req.user.id, type: 'PERSONAL' },
    });

    if (!personalVault) {
      return res.status(404).json({ message: 'Personal vault not found' });
    }

    const password = await prisma.passwordEntry.findFirst({
      where: { id: passwordId, vaultId: personalVault.id, deletedAt: null },
    });

    if (!password) {
      return res.status(404).json({ message: 'Password not found in personal vault' });
    }

    const targetFolder = await prisma.folder.findFirst({
      where: { id: targetFolderId, deletedAt: null },
      include: { vault: true },
    });

    if (!targetFolder) {
      return res.status(404).json({ message: 'Target folder not found' });
    }

    if (targetFolder.vault.type === 'PERSONAL') {
      return res.status(400).json({ message: 'Cannot transfer to another personal vault' });
    }

    const access = await getFolderAccess(targetFolder.id, req.user.id);
    if (!access || !['READ_WRITE', 'FULL_ACCESS', 'ADMINISTRATOR'].includes(access)) {
      return res.status(403).json({ message: 'You do not have write access to the target company folder' });
    }

    const updated = await prisma.$transaction(async (tx) => {
      const entry = await tx.passwordEntry.update({
        where: { id: passwordId },
        data: {
          vaultId: targetFolder.vaultId,
          folderId: targetFolder.id,
          encryptedPassword: encryptedPassword !== undefined ? encryptedPassword : password.encryptedPassword,
          encryptedFields: encryptedFields !== undefined ? encryptedFields : password.encryptedFields,
          encryptedNote: encryptedNote !== undefined ? encryptedNote : password.encryptedNote,
          wrappedKeys: wrappedKeys || undefined,
          lastUpdatedAt: new Date(),
        },
        include: {
          folder: true,
          tags: { include: { tag: true } },
        },
      });

      await tx.activityLog.create({
        data: {
          id: await generateId('activityLog'),
          userId: req.user.id,
          action: 'MOVE_PASSWORD',
          targetType: 'PasswordEntry',
          targetId: entry.id,
          metadata: {
            name: entry.name,
            fromVaultId: personalVault.id,
            toVaultId: targetFolder.vaultId,
            toFolderId: targetFolder.id,
            transferToCompany: true,
          },
        },
      });

      return entry;
    });

    res.json(toClientPassword(updated, req.user.id));
  } catch (error) {
    console.error('Transfer password to company vault error:', error);
    res.status(500).json({ message: 'Server error' });
  }
};

const logPersonalVaultExport = async (req, res) => {
  try {
    const policy = await getEffectiveOrganizationPolicy();
    if (policy.allowPersonalVaultExport === false) {
      return res.status(403).json({
        message: 'Personal vault export is disabled by your organization security policy.',
      });
    }

    const { itemCount = 0, format = 'csv' } = req.body;

    try {
      await prisma.activityLog.create({
        data: {
          id: await generateId('activityLog'),
          userId: req.user.id,
          action: 'EXPORT_PASSWORDS',
          targetType: 'Vault',
          metadata: {
            vaultType: 'PERSONAL',
            itemCount: Number(itemCount) || 0,
            format: String(format).toLowerCase(),
            ip: req.ip || req.headers['x-forwarded-for'] || null,
          },
        },
      });
    } catch (logErr) {
      console.warn('Activity log for personal vault export failed:', logErr.message);
    }

    res.json({ success: true, message: 'Personal vault export logged' });
  } catch (error) {
    console.error('Log personal vault export error:', error);
    res.status(500).json({ message: 'Server error' });
  }
};

const getMyVaultPasswordRevisions = async (req, res) => {
  try {
    const { passwordId } = req.params;

    const vault = await prisma.vault.findFirst({
      where: {
        ownerId: req.user.id,
        type: 'PERSONAL',
      },
    });

    if (!vault) {
      return res.status(404).json({ message: 'Personal vault not found' });
    }

    const password = await prisma.passwordEntry.findFirst({
      where: {
        id: passwordId,
        vaultId: vault.id,
      },
      select: {
        id: true,
        currentVersion: true,
        deletedAt: true,
      },
    });

    if (!password || password.deletedAt) {
      return res.status(404).json({ message: 'Password not found' });
    }

    const revisions = await prisma.passwordRevision.findMany({
      where: { passwordId },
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
        targetId: passwordId,
        metadata: {
          passwordId,
          isPersonalVault: true,
          currentVersion: password.currentVersion,
          revisionCount: revisions.length,
        },
      },
    });

    // Map wrappedKeys for current user
    const clientRevisions = revisions.map((rev) => toClientPassword(rev, req.user.id));

    res.json({
      currentVersion: password.currentVersion || 1,
      revisions: clientRevisions,
    });
  } catch (error) {
    console.error('Get my vault password revisions error:', error);
    res.status(500).json({ message: 'Failed to fetch revision history' });
  }
};

const restoreMyVaultPasswordRevision = async (req, res) => {
  try {
    const { passwordId, revisionId } = req.params;

    const vault = await prisma.vault.findFirst({
      where: {
        ownerId: req.user.id,
        type: 'PERSONAL',
      },
    });

    if (!vault) {
      return res.status(404).json({ message: 'Personal vault not found' });
    }

    const existingPassword = await prisma.passwordEntry.findFirst({
      where: {
        id: passwordId,
        vaultId: vault.id,
      },
      include: { tags: true },
    });

    if (!existingPassword || existingPassword.deletedAt) {
      return res.status(404).json({ message: 'Password not found' });
    }

    const targetRevision = await prisma.passwordRevision.findFirst({
      where: {
        id: revisionId,
        passwordId,
      },
    });

    if (!targetRevision) {
      return res.status(404).json({ message: 'Target revision not found' });
    }

    const restoredPassword = await prisma.$transaction(async (tx) => {
      // 1. Archive current active state
      const nextVersion = await archivePasswordRevision(
        tx,
        existingPassword,
        req.user.id,
        `Prior to rollback to v${targetRevision.version}`
      );

      // 2. Overwrite PasswordEntry with target revision's data
      const updated = await tx.passwordEntry.update({
        where: { id: passwordId },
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
          targetId: passwordId,
          metadata: {
            passwordId,
            isPersonalVault: true,
            restoredFromVersion: targetRevision.version,
            newActiveVersion: nextVersion,
          },
        },
      });

      return updated;
    });

    res.json({
      message: `Successfully restored version ${targetRevision.version}`,
      password: toClientPassword(restoredPassword, req.user.id),
    });
  } catch (error) {
    console.error('Restore my vault revision error:', error);
    res.status(500).json({ message: 'Failed to restore revision' });
  }
};

const getMyVaultPasswordActivity = async (req, res) => {
  try {
    const passwordId = req.params.passwordId || req.params.id;
    const includeGroup = req.query.includeGroup === 'true';

    const vault = await prisma.vault.findFirst({
      where: {
        ownerId: req.user.id,
        type: 'PERSONAL',
      },
    });

    const password = await prisma.passwordEntry.findFirst({
      where: {
        id: passwordId,
        OR: [
          vault ? { vaultId: vault.id } : { id: passwordId },
          { createdById: req.user.id },
        ],
      },
      include: {
        vault: true,
        folder: true,
      },
    });

    if (!password) {
      return res.status(404).json({ message: 'Password not found' });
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
      action: l.action || 'UPDATE_PASSWORD',
      itemType: password.type || 'LOGIN',
      details: l.details || l.action,
    }));

    return res.json(enrichedLogs);
  } catch (error) {
    console.error('Get my vault password activity error:', error);
    return res.status(500).json({ message: 'Server error' });
  }
};

module.exports = {
  getOrCreateMyVault,
  createMyVaultFolder,
  getMyVaultFolders,
  createMyVaultPassword,
  getMyVaultPasswords,
  updateMyVaultFolder,
  deleteMyVaultFolder,
  restoreMyVaultFolder,
  purgeMyVaultFolder,
  getMyVaultFolderTrash,
  updateMyVaultPassword,
  deleteMyVaultPassword,
  restoreMyVaultPassword,
  purgeMyVaultPassword,
  getMyVaultTrash,
  getPasswordShares,
  transferPasswordToCompanyVault,
  logPersonalVaultExport,
  getMyVaultPasswordRevisions,
  restoreMyVaultPasswordRevision,
  getMyVaultPasswordActivity,
};