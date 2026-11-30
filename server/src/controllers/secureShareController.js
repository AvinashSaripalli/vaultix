const prisma = require('../config/prisma');
const generateId = require('../utils/generateId');

let tableInitialized = false;
async function ensureTable() {
  if (tableInitialized) return;
  try {
    await prisma.$executeRawUnsafe(`
      CREATE TABLE IF NOT EXISTS "SecureShare" (
        "id" VARCHAR(255) PRIMARY KEY,
        "encryptedPayload" TEXT NOT NULL,
        "createdById" VARCHAR(255),
        "passwordId" VARCHAR(255),
        "expiresAt" TIMESTAMP(3) NOT NULL,
        "maxViews" INTEGER NOT NULL DEFAULT 1,
        "viewsCount" INTEGER NOT NULL DEFAULT 0,
        "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
      );
    `);
    await prisma.$executeRawUnsafe(`
      CREATE INDEX IF NOT EXISTS "SecureShare_expiresAt_idx" ON "SecureShare"("expiresAt");
    `);
    tableInitialized = true;
  } catch (err) {
    console.error('Failed to ensure SecureShare table:', err);
  }
}

const createSecureShare = async (req, res) => {
  try {
    await ensureTable();
    const { encryptedPayload, expiresAt, maxViews = 1, passwordId } = req.body;

    if (!encryptedPayload || typeof encryptedPayload !== 'string') {
      return res.status(400).json({ message: 'Encrypted payload is required' });
    }

    if (!expiresAt) {
      return res.status(400).json({ message: 'Expiration date is required' });
    }

    const expDate = new Date(expiresAt);
    if (isNaN(expDate.getTime()) || expDate <= new Date()) {
      return res.status(400).json({ message: 'Expiration date must be in the future' });
    }

    // Limit expiration to max 30 days
    const maxAllowedExp = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000);
    if (expDate > maxAllowedExp) {
      return res.status(400).json({ message: 'Expiration cannot exceed 30 days' });
    }

    const views = Math.max(1, Math.min(parseInt(maxViews, 10) || 1, 100));
    const id = generateId('secureShare');

    await prisma.$executeRawUnsafe(
      `INSERT INTO "SecureShare" ("id", "encryptedPayload", "createdById", "passwordId", "expiresAt", "maxViews", "viewsCount")
       VALUES ($1, $2, $3, $4, $5, $6, 0)`,
      id,
      encryptedPayload,
      req.user?.id || null,
      passwordId || null,
      expDate,
      views
    );

    res.status(201).json({
      id,
      expiresAt: expDate.toISOString(),
      maxViews: views,
    });
  } catch (error) {
    console.error('Create secure share error:', error);
    res.status(500).json({ message: 'Server error creating secure share' });
  }
};

const getSecureShare = async (req, res) => {
  try {
    await ensureTable();
    const { id } = req.params;

    const rows = await prisma.$queryRawUnsafe(
      `SELECT * FROM "SecureShare" WHERE "id" = $1 LIMIT 1`,
      id
    );

    if (!rows || rows.length === 0) {
      return res.status(404).json({ message: 'Secure link not found or has already expired' });
    }

    const share = rows[0];

    // Check expiration
    if (new Date() > new Date(share.expiresAt)) {
      await prisma.$executeRawUnsafe(`DELETE FROM "SecureShare" WHERE "id" = $1`, id).catch(() => {});
      return res.status(410).json({ message: 'This secure link has expired' });
    }

    // Check view count limit
    if (share.viewsCount >= share.maxViews) {
      await prisma.$executeRawUnsafe(`DELETE FROM "SecureShare" WHERE "id" = $1`, id).catch(() => {});
      return res.status(410).json({ message: 'This secure link has reached its view limit and was self-destructed' });
    }

    // Increment view count
    const newViewsCount = share.viewsCount + 1;
    await prisma.$executeRawUnsafe(
      `UPDATE "SecureShare" SET "viewsCount" = $1 WHERE "id" = $2`,
      newViewsCount,
      id
    );

    // If max views reached on this view, delete immediately (burn after reading)
    if (newViewsCount >= share.maxViews) {
      // Fire-and-forget deletion for burned links
      setTimeout(() => {
        prisma.$executeRawUnsafe(`DELETE FROM "SecureShare" WHERE "id" = $1`, id).catch(() => {});
      }, 5000);
    }

    res.json({
      id: share.id,
      encryptedPayload: share.encryptedPayload,
      expiresAt: share.expiresAt,
      maxViews: share.maxViews,
      viewsRemaining: Math.max(0, share.maxViews - newViewsCount),
      burnOnRead: share.maxViews === 1,
    });
  } catch (error) {
    console.error('Get secure share error:', error);
    res.status(500).json({ message: 'Server error retrieving secure share' });
  }
};

module.exports = {
  createSecureShare,
  getSecureShare,
};
