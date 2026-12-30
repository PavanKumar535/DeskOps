import "dotenv/config";
import prisma from "../lib/prisma";
import { provisionOrganisationSchema } from "../schemas/organisation.schema";
import { provisionOrganisation } from "../services/organisation.service";

function parseArgs(argv: string[]): Record<string, string | boolean> {
  const args: Record<string, string | boolean> = {};
  for (let i = 0; i < argv.length; i++) {
    const token = argv[i];
    if (!token.startsWith("--")) continue;
    const eqIndex = token.indexOf("=");
    if (eqIndex !== -1) {
      const key = token.slice(2, eqIndex);
      const val = token.slice(eqIndex + 1);
      args[key] = val;
      continue;
    }
    const key = token.slice(2);
    const next = argv[i + 1];
    if (!next || next.startsWith("--")) {
      args[key] = true;
    } else {
      args[key] = next;
      i += 1;
    }
  }
  return args;
}

function getStringArg(args: Record<string, string | boolean>, key: string): string | undefined {
  const value = args[key];
  return typeof value === "string" ? value : undefined;
}

function printUsage(): void {
  console.log(`
DeskOps Controlled Organisation Provisioning CLI

Usage:
  npm run org:provision -- --name "Acme Facilities" [options]

Organisation options:
  --name <string>              Organisation display name (required, 2-120 chars)
  --code <string>              Optional unique code (ORG-XXXX); auto-generated if omitted
  --description <string>       Organisation description
  --contact-email <email>      Primary contact email
  --contact-phone <phone>      Primary contact phone
  --address <string>           Headquarters or billing address
  --website <url>              Website URL (http:// or https://)
  --timezone <iana-tz>         IANA timezone (default: UTC)

Initial property & unit (optional):
  --property-name <string>     Initial property name
  --property-address <string>  Initial property address
  --unit-number <string>       Initial unit number

Initial ORG_ADMIN provisioning (optional, all three required together):
  --admin-name <string>        Initial ORG_ADMIN full name
  --admin-email <email>        Initial ORG_ADMIN email
  --admin-password <string>    Initial ORG_ADMIN password (min 12 chars, upper/lower/number/symbol)

Initial invitation (optional, requires --admin-*):
  --invite-email <email>       Email for single-use onboarding invitation token
  --invite-role <role>         ORG_ADMIN | STAFF | TECHNICIAN | RESIDENT (default: ORG_ADMIN)

Other:
  --json                       Print machine-readable JSON output
  --help                       Show this help message
`);
}

export async function runProvisionCli(argv: string[]): Promise<void> {
  const args = parseArgs(argv);

  if (args.help) {
    printUsage();
    return;
  }

  const adminName = getStringArg(args, "admin-name");
  const adminEmail = getStringArg(args, "admin-email");
  const adminPassword = getStringArg(args, "admin-password");

  const hasAnyAdminArg = Boolean(adminName || adminEmail || adminPassword);
  if (hasAnyAdminArg && (!adminName || !adminEmail || !adminPassword)) {
    throw new Error(
      "When provisioning an initial admin, --admin-name, --admin-email, and --admin-password must all be provided."
    );
  }

  const propertyName = getStringArg(args, "property-name");
  const propertyAddress = getStringArg(args, "property-address");
  const unitNumber = getStringArg(args, "unit-number");

  if ((propertyName || propertyAddress || unitNumber) && (!propertyName || !propertyAddress)) {
    throw new Error(
      "When provisioning an initial property, both --property-name and --property-address are required."
    );
  }

  const inviteEmail = getStringArg(args, "invite-email");
  const inviteRole = getStringArg(args, "invite-role");

  const rawPayload = {
    name: getStringArg(args, "name"),
    code: getStringArg(args, "code"),
    description: getStringArg(args, "description"),
    contactEmail: getStringArg(args, "contact-email"),
    contactPhone: getStringArg(args, "contact-phone"),
    address: getStringArg(args, "address"),
    website: getStringArg(args, "website"),
    timezone: getStringArg(args, "timezone") ?? "UTC",
    ...(propertyName && propertyAddress
      ? {
          initialProperty: {
            name: propertyName,
            address: propertyAddress,
            ...(unitNumber ? { unitNumber } : {}),
          },
        }
      : {}),
    ...(adminName && adminEmail && adminPassword
      ? {
          initialAdmin: {
            name: adminName,
            email: adminEmail,
            password: adminPassword,
          },
        }
      : {}),
    ...(inviteEmail
      ? {
          initialInvitation: {
            email: inviteEmail,
            role: (inviteRole?.toUpperCase() as "ORG_ADMIN" | "STAFF" | "TECHNICIAN" | "RESIDENT") || "ORG_ADMIN",
          },
        }
      : {}),
  };

  const parsed = provisionOrganisationSchema.safeParse(rawPayload);
  if (!parsed.success) {
    const details = parsed.error.issues
      .map((issue) => `${issue.path.join(".") || "input"}: ${issue.message}`)
      .join("; ");
    throw new Error(`Validation failed: ${details}`);
  }

  const result = await provisionOrganisation(parsed.data);

  if (args.json) {
    console.log(JSON.stringify(result, null, 2));
    return;
  }

  console.log("Organisation provisioned successfully:");
  console.log(`  ID:       ${result.organisation.id}`);
  console.log(`  Code:     ${result.organisation.code}`);
  console.log(`  Name:     ${result.organisation.name}`);
  console.log(`  Timezone: ${result.organisation.timezone}`);
  if (result.initialProperty) {
    console.log(
      `  Property: ${result.initialProperty.name} (${result.initialProperty.id})` +
        (result.initialProperty.unit
          ? ` | Unit ${result.initialProperty.unit.unitNumber} (${result.initialProperty.unit.id})`
          : "")
    );
  }
  if (result.initialAdmin) {
    console.log(
      `  Admin:    ${result.initialAdmin.name} <${result.initialAdmin.email}> [${result.initialAdmin.role}]`
    );
  }
  if (result.initialInvitation) {
    console.log(`  Invite:   ${result.initialInvitation.email} [${result.initialInvitation.role}]`);
    console.log(`  Token:    ${result.initialInvitation.invitationToken}`);
    console.log(`  Signup:   /#invite?token=${encodeURIComponent(result.initialInvitation.invitationToken)}`);
  }
}

if (require.main === module || process.argv[1]?.endsWith("provision-organisation.ts")) {
  runProvisionCli(process.argv.slice(2))
    .catch((err: unknown) => {
      const message = err instanceof Error ? err.message : String(err);
      console.error(`Provisioning failed: ${message}`);
      process.exitCode = 1;
    })
    .finally(async () => {
      await prisma.$disconnect();
    });
}
