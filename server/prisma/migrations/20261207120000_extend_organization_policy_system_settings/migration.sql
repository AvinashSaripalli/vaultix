-- AlterTable: Add enterprise system & security settings to OrganizationPolicy
ALTER TABLE "OrganizationPolicy"
ADD COLUMN IF NOT EXISTS "allowSelfRegistration" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN IF NOT EXISTS "maxFailedLoginAttempts" INTEGER NOT NULL DEFAULT 5,
ADD COLUMN IF NOT EXISTS "lockoutDurationMinutes" INTEGER NOT NULL DEFAULT 15,
ADD COLUMN IF NOT EXISTS "extensionNonStrictSubdomain" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN IF NOT EXISTS "extensionPortMatching" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN IF NOT EXISTS "allowMobileScreenshots" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN IF NOT EXISTS "enableEmailNotifications" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN IF NOT EXISTS "sessionRetentionDays" INTEGER NOT NULL DEFAULT 30,
ADD COLUMN IF NOT EXISTS "notificationRetentionDays" INTEGER NOT NULL DEFAULT 90,
ADD COLUMN IF NOT EXISTS "customBannerEnabled" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN IF NOT EXISTS "customBannerText" TEXT;
