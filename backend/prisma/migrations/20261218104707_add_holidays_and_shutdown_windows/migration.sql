-- DropIndex
DROP INDEX "UserInvitation_organisationId_revokedAt_createdAt_idx";

-- AlterTable
ALTER TABLE "Property" ADD COLUMN     "timezone" TEXT NOT NULL DEFAULT 'UTC';

-- CreateTable
CREATE TABLE "Holiday" (
    "id" TEXT NOT NULL,
    "organisationId" TEXT NOT NULL,
    "date" DATE NOT NULL,
    "name" TEXT NOT NULL,
    "isSample" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Holiday_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ShutdownWindow" (
    "id" TEXT NOT NULL,
    "organisationId" TEXT NOT NULL,
    "propertyId" TEXT NOT NULL,
    "dayOfWeek" INTEGER NOT NULL,
    "startMinute" INTEGER NOT NULL,
    "endMinute" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ShutdownWindow_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Holiday_organisationId_date_idx" ON "Holiday"("organisationId", "date");

-- CreateIndex
CREATE UNIQUE INDEX "Holiday_organisationId_date_key" ON "Holiday"("organisationId", "date");

-- CreateIndex
CREATE INDEX "ShutdownWindow_organisationId_propertyId_dayOfWeek_idx" ON "ShutdownWindow"("organisationId", "propertyId", "dayOfWeek");

-- AddForeignKey
ALTER TABLE "Holiday" ADD CONSTRAINT "Holiday_organisationId_fkey" FOREIGN KEY ("organisationId") REFERENCES "Organisation"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ShutdownWindow" ADD CONSTRAINT "ShutdownWindow_organisationId_fkey" FOREIGN KEY ("organisationId") REFERENCES "Organisation"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ShutdownWindow" ADD CONSTRAINT "ShutdownWindow_propertyId_organisationId_fkey" FOREIGN KEY ("propertyId", "organisationId") REFERENCES "Property"("id", "organisationId") ON DELETE RESTRICT ON UPDATE CASCADE;
