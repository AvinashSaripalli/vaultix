-- AlterTable
ALTER TABLE "OrganizationPolicy" ADD COLUMN IF NOT EXISTS "restrictReadOnlyToAutofill" BOOLEAN NOT NULL DEFAULT true;
