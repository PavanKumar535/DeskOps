import { createHash, randomBytes } from "crypto";
import prisma from "../lib/prisma";
import { Prisma } from "../generated/prisma/client";
import { UserRole } from "../generated/prisma/enums";
import { hashPassword } from "../utils/password";
import {
  ProvisionOrganisationInput,
  UpdateOrganisationInput,
} from "../schemas/organisation.schema";

export interface OrganisationCounts {
  users: number;
  properties: number;
  units: number;
  tickets: number;
  teams: number;
}

export interface OrganisationProfile {
  id: string;
  code: string;
  name: string;
  description: string | null;
  contactEmail: string | null;
  contactPhone: string | null;
  address: string | null;
  website: string | null;
  timezone: string;
  createdAt: Date;
  updatedAt: Date;
  counts: OrganisationCounts;
}

interface ServiceError extends Error {
  statusCode: number;
}

function createServiceError(message: string, statusCode: number): ServiceError {
  const err = new Error(message) as ServiceError;
  err.statusCode = statusCode;
  return err;
}

const organisationSelect = {
  id: true,
  code: true,
  name: true,
  description: true,
  contactEmail: true,
  contactPhone: true,
  address: true,
  website: true,
  timezone: true,
  createdAt: true,
  updatedAt: true,
  _count: {
    select: {
      users: true,
      properties: true,
      units: true,
      tickets: true,
      teams: true,
    },
  },
} satisfies Prisma.OrganisationSelect;

type OrganisationWithCount = Prisma.OrganisationGetPayload<{
  select: typeof organisationSelect;
}>;

function mapOrganisationProfile(record: OrganisationWithCount): OrganisationProfile {
  return {
    id: record.id,
    code: record.code,
    name: record.name,
    description: record.description,
    contactEmail: record.contactEmail,
    contactPhone: record.contactPhone,
    address: record.address,
    website: record.website,
    timezone: record.timezone,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
    counts: {
      users: record._count.users,
      properties: record._count.properties,
      units: record._count.units,
      tickets: record._count.tickets,
      teams: record._count.teams,
    },
  };
}

export function buildOrganisationCodeCandidate(name: string, suffixHexLength = 4): string {
  const normalizedPrefix = name
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, "")
    .slice(0, 4);
  const prefix = normalizedPrefix.length > 0 ? normalizedPrefix : "ORG";
  const byteCount = Math.ceil(suffixHexLength / 2);
  const suffix = randomBytes(byteCount).toString("hex").toUpperCase().slice(0, suffixHexLength);
  return `ORG-${prefix}-${suffix}`;
}

export async function generateUniqueOrganisationCode(
  name: string,
  db: Prisma.TransactionClient | typeof prisma = prisma
): Promise<string> {
  for (let attempt = 0; attempt < 10; attempt++) {
    const suffixLength = attempt < 6 ? 4 : 6;
    const candidate = buildOrganisationCodeCandidate(name, suffixLength);
    const existing = await db.organisation.findUnique({
      where: { code: candidate },
      select: { id: true },
    });
    if (!existing) {
      return candidate;
    }
  }
  throw createServiceError("Unable to allocate a unique organisation code", 500);
}

function isUniqueConstraintError(err: unknown, fieldName?: string): boolean {
  if (!err || typeof err !== "object") return false;
  const prismaErr = err as { code?: string; meta?: { target?: unknown } };
  if (prismaErr.code !== "P2002") return false;
  if (!fieldName) return true;
  const target = prismaErr.meta?.target;
  if (Array.isArray(target)) {
    return target.some((entry) => String(entry).toLowerCase().includes(fieldName.toLowerCase()));
  }
  if (typeof target === "string") {
    return target.toLowerCase().includes(fieldName.toLowerCase());
  }
  return true;
}

export async function getOrganisationCounts(
  organisationId: string,
  db: Prisma.TransactionClient | typeof prisma = prisma
): Promise<OrganisationCounts> {
  const [users, properties, units, tickets, teams] = await Promise.all([
    db.user.count({ where: { organisationId } }),
    db.property.count({ where: { organisationId } }),
    db.unit.count({ where: { organisationId } }),
    db.ticket.count({ where: { organisationId } }),
    db.team.count({ where: { organisationId } }),
  ]);

  return { users, properties, units, tickets, teams };
}

export async function getOrganisationById(organisationId: string): Promise<OrganisationProfile> {
  const organisation = await prisma.organisation.findUnique({
    where: { id: organisationId },
    select: organisationSelect,
  });

  if (!organisation) {
    throw createServiceError("Organisation not found", 404);
  }

  return mapOrganisationProfile(organisation);
}

export async function updateOrganisation(
  organisationId: string,
  actorId: string,
  input: UpdateOrganisationInput
): Promise<OrganisationProfile> {
  return prisma.$transaction(async (tx) => {
    const existing = await tx.organisation.findUnique({
      where: { id: organisationId },
      select: {
        id: true,
        code: true,
        name: true,
        description: true,
        contactEmail: true,
        contactPhone: true,
        address: true,
        website: true,
        timezone: true,
      },
    });

    if (!existing) {
      throw createServiceError("Organisation not found", 404);
    }

    const updateData: Prisma.OrganisationUpdateInput = {};
    const oldValues: Record<string, string | null> = {};
    const newValues: Record<string, string | null> = {};

    if (input.name !== undefined && input.name !== existing.name) {
      updateData.name = input.name;
      oldValues.name = existing.name;
      newValues.name = input.name;
    }

    if (input.timezone !== undefined && input.timezone !== existing.timezone) {
      updateData.timezone = input.timezone;
      oldValues.timezone = existing.timezone;
      newValues.timezone = input.timezone;
    }

    const nullableFields = [
      "description",
      "contactEmail",
      "contactPhone",
      "address",
      "website",
    ] as const;

    for (const field of nullableFields) {
      const incoming = input[field];
      if (incoming !== undefined && incoming !== existing[field]) {
        updateData[field] = incoming;
        oldValues[field] = existing[field];
        newValues[field] = incoming;
      }
    }

    if (Object.keys(updateData).length === 0) {
      const current = await tx.organisation.findUniqueOrThrow({
        where: { id: organisationId },
        select: organisationSelect,
      });
      return mapOrganisationProfile(current);
    }

    const updated = await tx.organisation.update({
      where: { id: organisationId },
      data: updateData,
      select: organisationSelect,
    });

    await tx.auditLog.create({
      data: {
        organisationId,
        actorId,
        action: "ORGANISATION_UPDATED",
        entityType: "Organisation",
        entityId: organisationId,
        oldValues: oldValues as Prisma.InputJsonValue,
        newValues: newValues as Prisma.InputJsonValue,
      },
    });

    return mapOrganisationProfile(updated);
  });
}

export interface ProvisionOrganisationResult {
  organisation: OrganisationProfile;
  initialProperty?: {
    id: string;
    name: string;
    address: string;
    unit?: { id: string; unitNumber: string };
  };
  initialAdmin?: {
    id: string;
    name: string;
    email: string;
    role: UserRole;
  };
  initialInvitation?: {
    id: string;
    email: string;
    role: UserRole;
    invitationToken: string;
    expiresAt: Date;
  };
}

export async function provisionOrganisation(
  input: ProvisionOrganisationInput,
  options: { actorId?: string } = {}
): Promise<ProvisionOrganisationResult> {
  const maxCodeRetries = input.code ? 1 : 5;

  for (let attempt = 0; attempt < maxCodeRetries; attempt++) {
    try {
      return await prisma.$transaction(async (tx) => {
        let codeToUse = input.code;
        if (codeToUse) {
          const codeTaken = await tx.organisation.findUnique({
            where: { code: codeToUse },
            select: { id: true },
          });
          if (codeTaken) {
            throw createServiceError(
              `Organisation code "${codeToUse}" is already in use`,
              409
            );
          }
        } else {
          codeToUse = await generateUniqueOrganisationCode(input.name, tx);
        }

        const createdOrg = await tx.organisation.create({
          data: {
            code: codeToUse,
            name: input.name,
            description: input.description ?? null,
            contactEmail: input.contactEmail ?? null,
            contactPhone: input.contactPhone ?? null,
            address: input.address ?? null,
            website: input.website ?? null,
            timezone: input.timezone ?? "UTC",
          },
          select: { id: true },
        });

        let initialPropertyResult: ProvisionOrganisationResult["initialProperty"];
        let defaultUnitId: string | undefined;

        if (input.initialProperty) {
          const property = await tx.property.create({
            data: {
              organisationId: createdOrg.id,
              name: input.initialProperty.name,
              address: input.initialProperty.address,
            },
            select: { id: true, name: true, address: true },
          });

          let unitResult: { id: string; unitNumber: string } | undefined;
          if (input.initialProperty.unitNumber) {
            unitResult = await tx.unit.create({
              data: {
                organisationId: createdOrg.id,
                propertyId: property.id,
                unitNumber: input.initialProperty.unitNumber,
              },
              select: { id: true, unitNumber: true },
            });
            defaultUnitId = unitResult.id;
          }

          initialPropertyResult = {
            ...property,
            ...(unitResult ? { unit: unitResult } : {}),
          };
        }

        let initialAdminResult: ProvisionOrganisationResult["initialAdmin"];
        if (input.initialAdmin) {
          const existingUser = await tx.user.findFirst({
            where: {
              email: { equals: input.initialAdmin.email, mode: "insensitive" },
            },
            select: { id: true },
          });

          if (existingUser) {
            throw createServiceError(
              "A user with this email address already exists",
              409
            );
          }

          const passwordHash = await hashPassword(input.initialAdmin.password);
          const adminUser = await tx.user.create({
            data: {
              name: input.initialAdmin.name,
              email: input.initialAdmin.email,
              password: passwordHash,
              role: UserRole.ORG_ADMIN,
              organisationId: createdOrg.id,
            },
            select: { id: true, name: true, email: true, role: true },
          });

          initialAdminResult = adminUser;
        }

        let initialInvitationResult: ProvisionOrganisationResult["initialInvitation"];
        if (input.initialInvitation) {
          if (!initialAdminResult) {
            throw createServiceError(
              "Creating an initial invitation requires an initialAdmin in the same provisioning operation",
              400
            );
          }

          const inviteEmail = input.initialInvitation.email;
          const existingInviteUser = await tx.user.findFirst({
            where: { email: { equals: inviteEmail, mode: "insensitive" } },
            select: { id: true },
          });
          if (existingInviteUser) {
            throw createServiceError(
              "A user with the invited email address already exists",
              409
            );
          }

          const inviteRole = UserRole[input.initialInvitation.role];
          if (
            (inviteRole === UserRole.RESIDENT || inviteRole === UserRole.STAFF) &&
            !defaultUnitId
          ) {
            throw createServiceError(
              "An initialProperty with unitNumber is required when inviting a RESIDENT or STAFF member during provisioning",
              400
            );
          }

          const rawToken = randomBytes(32).toString("base64url");
          const tokenHash = createHash("sha256").update(rawToken).digest("hex");
          const expiresAt = new Date(Date.now() + 48 * 60 * 60 * 1000);

          const invitation = await tx.userInvitation.create({
            data: {
              organisationId: createdOrg.id,
              email: inviteEmail,
              role: inviteRole,
              unitId:
                inviteRole === UserRole.RESIDENT || inviteRole === UserRole.STAFF
                  ? defaultUnitId
                  : null,
              tokenHash,
              expiresAt,
              createdById: initialAdminResult.id,
            },
            select: { id: true, email: true, role: true, expiresAt: true },
          });

          initialInvitationResult = {
            ...invitation,
            invitationToken: rawToken,
          };
        }

        await tx.auditLog.create({
          data: {
            organisationId: createdOrg.id,
            actorId: initialAdminResult?.id ?? options.actorId ?? null,
            action: "ORGANISATION_PROVISIONED",
            entityType: "Organisation",
            entityId: createdOrg.id,
            newValues: {
              code: codeToUse,
              name: input.name,
              timezone: input.timezone ?? "UTC",
              ...(initialAdminResult ? { initialAdminEmail: initialAdminResult.email } : {}),
            },
          },
        });

        const fullOrg = await tx.organisation.findUniqueOrThrow({
          where: { id: createdOrg.id },
          select: organisationSelect,
        });

        return {
          organisation: mapOrganisationProfile(fullOrg),
          ...(initialPropertyResult ? { initialProperty: initialPropertyResult } : {}),
          ...(initialAdminResult ? { initialAdmin: initialAdminResult } : {}),
          ...(initialInvitationResult ? { initialInvitation: initialInvitationResult } : {}),
        };
      });
    } catch (err) {
      if (!input.code && isUniqueConstraintError(err, "code") && attempt < maxCodeRetries - 1) {
        continue;
      }
      if (isUniqueConstraintError(err, "code")) {
        throw createServiceError("Organisation code already exists", 409);
      }
      if (isUniqueConstraintError(err, "email")) {
        throw createServiceError("A user with this email address already exists", 409);
      }
      throw err;
    }
  }

  throw createServiceError("Unable to provision organisation due to code collision", 409);
}

export async function createOrganisationInvitationForExistingOrg(
  organisationId: string,
  email: string,
  role: UserRole = UserRole.ORG_ADMIN,
  unitId?: string
): Promise<{
  id: string;
  email: string;
  role: UserRole;
  invitationToken: string;
  expiresAt: Date;
}> {
  const normalizedEmail = email.trim().toLowerCase();

  return prisma.$transaction(async (tx) => {
    const org = await tx.organisation.findUnique({
      where: { id: organisationId },
      select: { id: true },
    });
    if (!org) {
      throw createServiceError("Organisation not found", 404);
    }

    const issuer = await tx.user.findFirst({
      where: { organisationId, role: UserRole.ORG_ADMIN },
      orderBy: { createdAt: "asc" },
      select: { id: true },
    });
    if (!issuer) {
      throw createServiceError(
        "Organisation has no existing ORG_ADMIN user to issue an invitation",
        400
      );
    }

    const existingUser = await tx.user.findFirst({
      where: { email: { equals: normalizedEmail, mode: "insensitive" } },
      select: { id: true },
    });
    if (existingUser) {
      throw createServiceError("A user with this email address already exists", 409);
    }

    let verifiedUnitId: string | null = null;
    if (role === UserRole.RESIDENT || role === UserRole.STAFF) {
      if (!unitId) {
        throw createServiceError("A unitId is required for RESIDENT or STAFF invitations", 400);
      }
      const unit = await tx.unit.findFirst({
        where: { id: unitId, organisationId },
        select: { id: true },
      });
      if (!unit) {
        throw createServiceError("Unit not found in organisation", 404);
      }
      verifiedUnitId = unit.id;
    }

    const rawToken = randomBytes(32).toString("base64url");
    const tokenHash = createHash("sha256").update(rawToken).digest("hex");
    const expiresAt = new Date(Date.now() + 48 * 60 * 60 * 1000);

    const invitation = await tx.userInvitation.create({
      data: {
        organisationId,
        email: normalizedEmail,
        role,
        unitId: verifiedUnitId,
        tokenHash,
        expiresAt,
        createdById: issuer.id,
      },
      select: { id: true, email: true, role: true, expiresAt: true },
    });

    await tx.auditLog.create({
      data: {
        organisationId,
        actorId: issuer.id,
        action: "ORGANISATION_INVITATION_PROVISIONED",
        entityType: "UserInvitation",
        entityId: invitation.id,
        newValues: {
          email: invitation.email,
          role: invitation.role,
          expiresAt: invitation.expiresAt.toISOString(),
        },
      },
    });

    return {
      ...invitation,
      invitationToken: rawToken,
    };
  });
}
