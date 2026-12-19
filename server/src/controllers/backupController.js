const prisma = require('../config/prisma');
const generateId = require('../utils/generateId');
const {
  getEffectiveOrganizationPolicy,
  invalidatePolicyCache,
  DEFAULT_POLICY,
} = require('../utils/organizationPolicy');

const isSuperAdminRole = (role) => role === 'SUPER_ADMIN';

const exportFullBackup = async (req, res) => {
  try {
    if (!isSuperAdminRole(req.user.role)) {
      return res.status(403).json({
        message: 'Access denied: Only Super Admins can export a full organization backup',
      });
    }

    const [
      companyVaults,
      personalVault,
      allPersonalVaults,
      departments,
      users,
      systemSettings,
      rawActivityLogs,
      loginActivities,
    ] = await Promise.all([
      prisma.vault.findMany({
        where: { type: 'COMPANY' },
        include: {
          permissions: {
            select: { id: true, userId: true, accessLevel: true },
          },
          folders: {
            where: { deletedAt: null },
            include: {
              permissions: {
                select: { id: true, userId: true, accessLevel: true },
              },
              departmentPermissions: {
                select: { id: true, departmentId: true, accessLevel: true },
              },
            },
          },
          passwords: {
            where: { deletedAt: null },
            include: {
              tags: { include: { tag: { select: { id: true, name: true } } } },
              shares: {
                select: {
                  id: true,
                  sharedWithId: true,
                  sharedById: true,
                  accessLevel: true,
                },
              },
            },
          },
        },
      }),
      prisma.vault.findFirst({
        where: { ownerId: req.user.id, type: 'PERSONAL' },
        include: {
          folders: { where: { deletedAt: null } },
          passwords: {
            where: { deletedAt: null },
            include: {
              tags: { include: { tag: { select: { id: true, name: true } } } },
              shares: {
                select: {
                  id: true,
                  sharedWithId: true,
                  sharedById: true,
                  accessLevel: true,
                },
              },
            },
          },
        },
      }),
      prisma.vault.findMany({
        where: { type: 'PERSONAL', ownerId: { not: req.user.id } },
        include: {
          folders: { where: { deletedAt: null } },
          passwords: {
            where: { deletedAt: null },
            include: {
              tags: { include: { tag: { select: { id: true, name: true } } } },
              shares: {
                select: {
                  id: true,
                  sharedWithId: true,
                  sharedById: true,
                  accessLevel: true,
                },
              },
            },
          },
        },
      }),
      prisma.department.findMany({
        include: {
          members: {
            select: { id: true, userId: true, memberRole: true },
          },
        },
      }),
      prisma.user.findMany({
        select: {
          id: true,
          fullName: true,
          email: true,
          role: true,
          isActive: true,
          keyPair: { select: { publicKey: true } },
        },
      }),
      getEffectiveOrganizationPolicy(),
      prisma.activityLog.findMany({
        orderBy: { createdAt: 'desc' },
        take: 1000,
        include: {
          user: { select: { id: true, fullName: true, email: true } },
        },
      }),
      prisma.loginActivity.findMany({
        orderBy: { createdAt: 'desc' },
        take: 500,
        include: {
          user: { select: { id: true, fullName: true, email: true } },
        },
      }),
    ]);

    const activityLogs = rawActivityLogs.filter(
      (log) =>
        !(
          (log.metadata?.personalVault || log.metadata?.vaultType === 'PERSONAL') &&
          log.userId !== req.user.id
        )
    );

    await prisma.activityLog.create({
      data: {
        id: await generateId('activityLog'),
        userId: req.user.id,
        action: 'EXPORT_PASSWORDS',
        targetType: 'POLICY',
        targetId: 'default',
        metadata: {
          name: 'Full Organization Backup (.vbx)',
          exportedBy: req.user.email,
          companyVaultCount: companyVaults.length,
          companyItemCount: companyVaults.reduce((sum, v) => sum + (v.passwords?.length || 0), 0),
          personalItemCount: personalVault?.passwords?.length || 0,
        },
      },
    });

    res.json({
      schemaVersion: '1.0',
      exportedAt: new Date().toISOString(),
      exportedBy: {
        id: req.user.id,
        fullName: req.user.fullName,
        email: req.user.email,
      },
      companyVaults,
      personalVault,
      allPersonalVaults,
      departments,
      users: users.map((u) => ({
        id: u.id,
        fullName: u.fullName,
        email: u.email,
        role: u.role,
        isActive: u.isActive,
        publicKey: u.keyPair?.publicKey || null,
      })),
      systemSettings,
      activityLogs,
      loginActivities,
    });
  } catch (error) {
    console.error('Export full backup error:', error);
    res.status(500).json({ message: 'Failed to export organization backup' });
  }
};

const restoreFullBackup = async (req, res) => {
  try {
    if (!isSuperAdminRole(req.user.role)) {
      return res.status(403).json({
        message: 'Access denied: Only Super Admins can restore a full organization backup',
      });
    }

    const {
      mode = 'merge',
      departments = [],
      companyVaults = [],
      personalVault = null,
      allPersonalVaults = [],
      systemSettings = null,
    } = req.body || {};

    const isOverwrite = mode === 'overwrite';

    const stats = {
      departmentsRestored: 0,
      vaultsRestored: 0,
      foldersRestored: 0,
      companyItemsRestored: 0,
      personalFoldersRestored: 0,
      personalItemsRestored: 0,
      allPersonalItemsRestored: 0,
      sharesRestored: 0,
      settingsRestored: false,
    };

    const existingUsers = await prisma.user.findMany({ select: { id: true } });
    const validUserIds = new Set(existingUsers.map((u) => u.id));

    await prisma.$transaction(async (tx) => {
      const validDeptIds = new Set(
        (await tx.department.findMany({ select: { id: true } })).map((d) => d.id)
      );

      // 1. Restore Departments (top-level first, then sub-departments)
      if (Array.isArray(departments) && departments.length > 0) {
        const sortedDepts = [...departments].sort((a, b) => {
          if (!a.parentId && b.parentId) return -1;
          if (a.parentId && !b.parentId) return 1;
          return 0;
        });

        for (const dept of sortedDepts) {
          const existing = await tx.department.findUnique({ where: { id: dept.id } });
          const safeParentId = dept.parentId && validDeptIds.has(dept.parentId) ? dept.parentId : null;

          if (!existing) {
            await tx.department.create({
              data: {
                id: dept.id || (await generateId('department')),
                name: dept.name,
                description: dept.description || null,
                parentId: safeParentId,
              },
            });
            validDeptIds.add(dept.id);
            stats.departmentsRestored += 1;
          } else if (isOverwrite) {
            await tx.department.update({
              where: { id: existing.id },
              data: {
                name: dept.name,
                description: dept.description || null,
                parentId: safeParentId,
              },
            });
            stats.departmentsRestored += 1;
          }

          if (Array.isArray(dept.members)) {
            for (const m of dept.members) {
              if (!validUserIds.has(m.userId)) continue;
              const memberExists = await tx.departmentMember.findFirst({
                where: { departmentId: dept.id, userId: m.userId },
              });
              if (!memberExists) {
                await tx.departmentMember.create({
                  data: {
                    id: await generateId('departmentMember'),
                    departmentId: dept.id,
                    userId: m.userId,
                    memberRole: m.memberRole || 'MEMBER',
                  },
                });
              }
            }
          }
        }
      }

      // Helper to ensure tag exists
      const ensureTag = async (tagName) => {
        if (!tagName) return null;
        const clean = String(tagName).trim();
        if (!clean) return null;
        let tag = await tx.tag.findUnique({ where: { name: clean } });
        if (!tag) {
          tag = await tx.tag.create({
            data: { id: await generateId('tag'), name: clean },
          });
        }
        return tag;
      };

      // 2. Restore Company Vaults, Folders & Passwords
      if (Array.isArray(companyVaults)) {
        for (const vault of companyVaults) {
          let targetVault = await tx.vault.findFirst({
            where: {
              OR: [
                ...(vault.id ? [{ id: vault.id }] : []),
                ...(vault.slug ? [{ slug: vault.slug }] : []),
              ],
            },
          });

          if (!targetVault) {
            targetVault = await tx.vault.create({
              data: {
                id: vault.id || (await generateId('vault')),
                name: vault.name || 'Company Vault',
                slug: vault.slug || `company-vault-${Date.now()}`,
                description: vault.description || null,
                type: 'COMPANY',
                ownerId: req.user.id,
              },
            });
            stats.vaultsRestored += 1;
          }

          const folderIdMap = new Map();
          if (Array.isArray(vault.folders)) {
            for (const folder of vault.folders) {
              const existingFolder = await tx.folder.findUnique({ where: { id: folder.id } });
              const blocked = Array.isArray(folder.blockedUserIds)
                ? folder.blockedUserIds.filter((uid) => validUserIds.has(uid))
                : [];

              if (!existingFolder) {
                const createdFolder = await tx.folder.create({
                  data: {
                    id: folder.id || (await generateId('folder')),
                    name: folder.name,
                    vaultId: targetVault.id,
                    blockedUserIds: blocked,
                  },
                });
                folderIdMap.set(folder.id, createdFolder.id);
                stats.foldersRestored += 1;
              } else {
                folderIdMap.set(folder.id, existingFolder.id);
                if (existingFolder.deletedAt || isOverwrite) {
                  await tx.folder.update({
                    where: { id: existingFolder.id },
                    data: {
                      name: folder.name,
                      deletedAt: null,
                      blockedUserIds: blocked,
                    },
                  });
                  stats.foldersRestored += 1;
                }
              }

              const resolvedFolderId = folderIdMap.get(folder.id);
              if (Array.isArray(folder.permissions)) {
                for (const fp of folder.permissions) {
                  if (!validUserIds.has(fp.userId)) continue;
                  await tx.folderPermission.upsert({
                    where: {
                      folderId_userId: { folderId: resolvedFolderId, userId: fp.userId },
                    },
                    update: isOverwrite ? { accessLevel: fp.accessLevel } : {},
                    create: {
                      id: await generateId('folderPermission'),
                      folderId: resolvedFolderId,
                      userId: fp.userId,
                      accessLevel: fp.accessLevel || 'READ_ONLY',
                    },
                  });
                }
              }

              if (Array.isArray(folder.departmentPermissions)) {
                for (const dp of folder.departmentPermissions) {
                  if (!validDeptIds.has(dp.departmentId)) continue;
                  await tx.departmentPermission.upsert({
                    where: {
                      departmentId_folderId: {
                        departmentId: dp.departmentId,
                        folderId: resolvedFolderId,
                      },
                    },
                    update: isOverwrite ? { accessLevel: dp.accessLevel } : {},
                    create: {
                      id: await generateId('departmentPermission'),
                      departmentId: dp.departmentId,
                      folderId: resolvedFolderId,
                      accessLevel: dp.accessLevel || 'READ_ONLY',
                    },
                  });
                }
              }
            }
          }

          if (Array.isArray(vault.passwords)) {
            for (const pw of vault.passwords) {
              const targetFolderId = pw.folderId ? folderIdMap.get(pw.folderId) || null : null;
              const existingPw = await tx.passwordEntry.findUnique({ where: { id: pw.id } });

              if (!existingPw) {
                const createdPw = await tx.passwordEntry.create({
                  data: {
                    id: pw.id || (await generateId('passwordEntry')),
                    vaultId: targetVault.id,
                    folderId: targetFolderId,
                    createdById: req.user.id,
                    name: pw.name || 'Untitled',
                    type: pw.type || 'LOGIN',
                    login: pw.login || null,
                    url: pw.url || null,
                    encryptedPassword: pw.encryptedPassword || null,
                    encryptedFields: pw.encryptedFields || null,
                    encryptedNote: pw.encryptedNote || null,
                    wrappedKeys: pw.wrappedKeys || null,
                    isSensitive: Boolean(pw.isSensitive),
                    strengthScore: pw.strengthScore ?? null,
                    isWeak: Boolean(pw.isWeak),
                    isOld: Boolean(pw.isOld),
                    isAtRisk: Boolean(pw.isAtRisk),
                  },
                });
                stats.companyItemsRestored += 1;

                if (Array.isArray(pw.tags)) {
                  for (const t of pw.tags) {
                    const tagName = typeof t === 'string' ? t : t?.tag?.name || t?.name;
                    const tag = await ensureTag(tagName);
                    if (tag) {
                      await tx.passwordTag.create({
                        data: { passwordId: createdPw.id, tagId: tag.id },
                      }).catch(() => {});
                    }
                  }
                }
                if (Array.isArray(pw.shares)) {
                  for (const sh of pw.shares) {
                    if (!validUserIds.has(sh.sharedWithId) || !validUserIds.has(sh.sharedById)) continue;
                    await tx.passwordShare.upsert({
                      where: { passwordId_sharedWithId: { passwordId: createdPw.id, sharedWithId: sh.sharedWithId } },
                      update: isOverwrite ? { accessLevel: sh.accessLevel } : {},
                      create: {
                        id: sh.id || (await generateId('passwordShare')),
                        passwordId: createdPw.id,
                        sharedWithId: sh.sharedWithId,
                        sharedById: sh.sharedById,
                        accessLevel: sh.accessLevel || 'READ_ONLY',
                      },
                    });
                    stats.sharesRestored += 1;
                  }
                }
              } else if (existingPw.deletedAt || isOverwrite) {
                await tx.passwordEntry.update({
                  where: { id: existingPw.id },
                  data: {
                    folderId: targetFolderId,
                    deletedAt: null,
                    name: pw.name || existingPw.name,
                    type: pw.type || existingPw.type,
                    login: pw.login !== undefined ? pw.login : existingPw.login,
                    url: pw.url !== undefined ? pw.url : existingPw.url,
                    encryptedPassword: pw.encryptedPassword ?? existingPw.encryptedPassword,
                    encryptedFields: pw.encryptedFields ?? existingPw.encryptedFields,
                    encryptedNote: pw.encryptedNote ?? existingPw.encryptedNote,
                    wrappedKeys: pw.wrappedKeys ?? existingPw.wrappedKeys,
                    isSensitive: pw.isSensitive !== undefined ? Boolean(pw.isSensitive) : existingPw.isSensitive,
                    lastUpdatedAt: new Date(),
                  },
                });
                stats.companyItemsRestored += 1;
              }
            }
          }
        }
      }

      // 3. Restore Personal Vault Items (into caller's Personal Vault)
      if (personalVault) {
        let myPersonalVault = await tx.vault.findFirst({
          where: { ownerId: req.user.id, type: 'PERSONAL' },
        });
        if (!myPersonalVault) {
          myPersonalVault = await tx.vault.create({
            data: {
              id: await generateId('vault'),
              name: 'Personal Vault',
              slug: `personal-${req.user.id.toLowerCase()}`,
              type: 'PERSONAL',
              ownerId: req.user.id,
            },
          });
        }

        const pFolderMap = new Map();
        if (Array.isArray(personalVault.folders)) {
          for (const pf of personalVault.folders) {
            const existingPf = await tx.folder.findUnique({ where: { id: pf.id } });
            if (!existingPf) {
              const createdPf = await tx.folder.create({
                data: {
                  id: pf.id || (await generateId('folder')),
                  name: pf.name,
                  vaultId: myPersonalVault.id,
                },
              });
              pFolderMap.set(pf.id, createdPf.id);
              stats.personalFoldersRestored += 1;
            } else {
              pFolderMap.set(pf.id, existingPf.id);
              if (existingPf.deletedAt) {
                await tx.folder.update({
                  where: { id: existingPf.id },
                  data: { deletedAt: null, name: pf.name },
                });
                stats.personalFoldersRestored += 1;
              }
            }
          }
        }

        if (Array.isArray(personalVault.passwords)) {
          for (const pw of personalVault.passwords) {
            const targetFolderId = pw.folderId ? pFolderMap.get(pw.folderId) || null : null;
            const existingPw = await tx.passwordEntry.findUnique({ where: { id: pw.id } });
            if (!existingPw) {
              await tx.passwordEntry.create({
                data: {
                  id: pw.id || (await generateId('passwordEntry')),
                  vaultId: myPersonalVault.id,
                  folderId: targetFolderId,
                  createdById: req.user.id,
                  name: pw.name || 'Untitled',
                  type: pw.type || 'LOGIN',
                  login: pw.login || null,
                  url: pw.url || null,
                  encryptedPassword: pw.encryptedPassword || null,
                  encryptedFields: pw.encryptedFields || null,
                  encryptedNote: pw.encryptedNote || null,
                  isSensitive: Boolean(pw.isSensitive),
                },
              });
              stats.personalItemsRestored += 1;
            } else if (existingPw.deletedAt || isOverwrite) {
              await tx.passwordEntry.update({
                where: { id: existingPw.id },
                data: {
                  folderId: targetFolderId,
                  deletedAt: null,
                  name: pw.name || existingPw.name,
                  login: pw.login !== undefined ? pw.login : existingPw.login,
                  url: pw.url !== undefined ? pw.url : existingPw.url,
                  encryptedPassword: pw.encryptedPassword ?? existingPw.encryptedPassword,
                  encryptedFields: pw.encryptedFields ?? existingPw.encryptedFields,
                  encryptedNote: pw.encryptedNote ?? existingPw.encryptedNote,
                  lastUpdatedAt: new Date(),
                },
              });
              stats.personalItemsRestored += 1;
            }
          }
        }
      }

      // 3b. Restore All Other Users' Personal Vaults & Personal Shares (Encrypted Zero-Knowledge)
      if (Array.isArray(allPersonalVaults)) {
        for (const pv of allPersonalVaults) {
          if (!pv.ownerId || !validUserIds.has(pv.ownerId)) continue;
          let targetPv = await tx.vault.findFirst({
            where: { ownerId: pv.ownerId, type: 'PERSONAL' },
          });
          if (!targetPv) {
            targetPv = await tx.vault.create({
              data: {
                id: pv.id || (await generateId('vault')),
                name: pv.name || 'Personal Vault',
                slug: pv.slug || `personal-${pv.ownerId.toLowerCase()}`,
                type: 'PERSONAL',
                ownerId: pv.ownerId,
              },
            });
          }

          const pvFolderMap = new Map();
          for (const pf of pv.folders || []) {
            const existingPf = await tx.folder.findUnique({ where: { id: pf.id } });
            if (!existingPf) {
              const createdPf = await tx.folder.create({
                data: { id: pf.id || (await generateId('folder')), name: pf.name, vaultId: targetPv.id },
              });
              pvFolderMap.set(pf.id, createdPf.id);
            } else {
              pvFolderMap.set(pf.id, existingPf.id);
            }
          }

          for (const pw of pv.passwords || []) {
            const targetFolderId = pw.folderId ? pvFolderMap.get(pw.folderId) || null : null;
            const existingPw = await tx.passwordEntry.findUnique({ where: { id: pw.id } });
            let pwId = existingPw?.id;
            if (!existingPw) {
              const created = await tx.passwordEntry.create({
                data: {
                  id: pw.id || (await generateId('passwordEntry')),
                  vaultId: targetPv.id,
                  folderId: targetFolderId,
                  createdById: pv.ownerId,
                  name: pw.name || 'Untitled',
                  type: pw.type || 'LOGIN',
                  login: pw.login || null,
                  url: pw.url || null,
                  encryptedPassword: pw.encryptedPassword || null,
                  encryptedFields: pw.encryptedFields || null,
                  encryptedNote: pw.encryptedNote || null,
                  wrappedKeys: pw.wrappedKeys || null,
                  isSensitive: Boolean(pw.isSensitive),
                },
              });
              pwId = created.id;
              stats.allPersonalItemsRestored += 1;
            } else if (existingPw.deletedAt || isOverwrite) {
              await tx.passwordEntry.update({
                where: { id: existingPw.id },
                data: { deletedAt: null, folderId: targetFolderId },
              });
              stats.allPersonalItemsRestored += 1;
            }

            if (pwId && Array.isArray(pw.shares)) {
              for (const sh of pw.shares) {
                if (!validUserIds.has(sh.sharedWithId) || !validUserIds.has(sh.sharedById)) continue;
                await tx.passwordShare.upsert({
                  where: { passwordId_sharedWithId: { passwordId: pwId, sharedWithId: sh.sharedWithId } },
                  update: isOverwrite ? { accessLevel: sh.accessLevel } : {},
                  create: {
                    id: sh.id || (await generateId('passwordShare')),
                    passwordId: pwId,
                    sharedWithId: sh.sharedWithId,
                    sharedById: sh.sharedById,
                    accessLevel: sh.accessLevel || 'READ_ONLY',
                  },
                });
                stats.sharesRestored += 1;
              }
            }
          }
        }
      }

      // 4. Restore System Settings
      if (systemSettings && typeof systemSettings === 'object') {
        const policyFields = [
          'requireTwoFactor',
          'maxVaultTimeoutMinutes',
          'minMasterPasswordLength',
          'requireMasterPasswordSpecial',
          'clipboardTimeoutSeconds',
          'requireDualAdminApproval',
          'allowPersonalVaultExport',
          'restrictReadOnlyToAutofill',
          'allowSelfRegistration',
          'maxFailedLoginAttempts',
          'lockoutDurationMinutes',
          'extensionNonStrictSubdomain',
          'extensionPortMatching',
          'allowMobileScreenshots',
          'enableEmailNotifications',
          'sessionRetentionDays',
          'notificationRetentionDays',
          'customBannerEnabled',
          'customBannerText',
        ];
        const updateData = { updatedById: req.user.id };
        for (const k of policyFields) {
          if (systemSettings[k] !== undefined) {
            updateData[k] = systemSettings[k];
          }
        }
        await tx.organizationPolicy.upsert({
          where: { id: 'default' },
          update: updateData,
          create: { id: 'default', ...DEFAULT_POLICY, ...updateData },
        });
        stats.settingsRestored = true;
      }

      await tx.activityLog.create({
        data: {
          id: await generateId('activityLog'),
          userId: req.user.id,
          action: 'IMPORT_PASSWORDS',
          targetType: 'POLICY',
          targetId: 'default',
          metadata: {
            name: 'Full Organization Backup Restore (.vbx)',
            mode,
            ...stats,
          },
        },
      });
    });

    if (stats.settingsRestored) {
      invalidatePolicyCache();
    }

    res.json({
      message: 'Backup restored successfully',
      stats,
    });
  } catch (error) {
    console.error('Restore full backup error:', error);
    res.status(500).json({ message: 'Failed to restore backup: ' + error.message });
  }
};

const getBackupHistory = async (req, res) => {
  try {
    if (req.user?.role !== 'SUPER_ADMIN') {
      return res.status(403).json({ message: 'Only Super Admins can view backup history.' });
    }
    const logs = await prisma.activityLog.findMany({
      where: {
        targetType: 'POLICY',
        action: { in: ['EXPORT_PASSWORDS', 'IMPORT_PASSWORDS'] },
      },
      orderBy: { createdAt: 'desc' },
      take: 50,
      include: {
        user: { select: { id: true, fullName: true, email: true } },
      },
    });
    return res.json({ history: logs });
  } catch (err) {
    console.error('Get backup history error:', err);
    return res.status(500).json({ message: 'Failed to load backup history.' });
  }
};

module.exports = {
  exportFullBackup,
  restoreFullBackup,
  getBackupHistory,
};
