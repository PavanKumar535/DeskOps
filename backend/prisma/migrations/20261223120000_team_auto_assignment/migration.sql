-- CreateEnum
CREATE TYPE "AssignmentStrategy" AS ENUM ('MANUAL', 'ROUND_ROBIN', 'LEAST_LOADED');

-- AlterTable
ALTER TABLE "User"
ADD COLUMN "isActive" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN "isAvailable" BOOLEAN NOT NULL DEFAULT true;

-- AlterTable
ALTER TABLE "Ticket"
ADD COLUMN "teamId" TEXT;

-- CreateTable
CREATE TABLE "Team" (
    "id" TEXT NOT NULL,
    "organisationId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "defaultStrategy" "AssignmentStrategy" NOT NULL DEFAULT 'ROUND_ROBIN',
    "lastAssignedTechnicianId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Team_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TeamMember" (
    "id" TEXT NOT NULL,
    "organisationId" TEXT NOT NULL,
    "teamId" TEXT NOT NULL,
    "technicianId" TEXT NOT NULL,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "TeamMember_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Team_organisationId_isActive_idx" ON "Team"("organisationId", "isActive");

-- CreateIndex
CREATE UNIQUE INDEX "Team_id_organisationId_key" ON "Team"("id", "organisationId");

-- CreateIndex
CREATE UNIQUE INDEX "Team_organisationId_name_key" ON "Team"("organisationId", "name");

-- CreateIndex
CREATE INDEX "TeamMember_organisationId_teamId_isActive_idx" ON "TeamMember"("organisationId", "teamId", "isActive");

-- CreateIndex
CREATE INDEX "TeamMember_organisationId_technicianId_idx" ON "TeamMember"("organisationId", "technicianId");

-- CreateIndex
CREATE UNIQUE INDEX "TeamMember_teamId_technicianId_key" ON "TeamMember"("teamId", "technicianId");

-- CreateIndex
CREATE UNIQUE INDEX "TeamMember_id_organisationId_key" ON "TeamMember"("id", "organisationId");

-- CreateIndex
CREATE INDEX "Ticket_organisationId_teamId_idx" ON "Ticket"("organisationId", "teamId");

-- AddForeignKey
ALTER TABLE "Team" ADD CONSTRAINT "Team_organisationId_fkey" FOREIGN KEY ("organisationId") REFERENCES "Organisation"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TeamMember" ADD CONSTRAINT "TeamMember_organisationId_fkey" FOREIGN KEY ("organisationId") REFERENCES "Organisation"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TeamMember" ADD CONSTRAINT "TeamMember_teamId_organisationId_fkey" FOREIGN KEY ("teamId", "organisationId") REFERENCES "Team"("id", "organisationId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TeamMember" ADD CONSTRAINT "TeamMember_technicianId_organisationId_fkey" FOREIGN KEY ("technicianId", "organisationId") REFERENCES "User"("id", "organisationId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Ticket" ADD CONSTRAINT "Ticket_teamId_organisationId_fkey" FOREIGN KEY ("teamId", "organisationId") REFERENCES "Team"("id", "organisationId") ON DELETE RESTRICT ON UPDATE CASCADE;
