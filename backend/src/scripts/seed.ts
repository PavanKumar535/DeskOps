import prisma from "../lib/prisma";
import { hashPassword } from "../utils/password";
import { UserRole, TicketStatus, TicketPriority } from "../generated/prisma/enums";
import { calculateSlaDeadline } from "../services/sla-duration";

export async function seedDatabase() {
  console.log("Starting DeskOps database seed...");

  const defaultPasswordHash = await hashPassword("Password123!");

  // ==========================================
  // 1. Seed Organisation A (Acme Facilities)
  // ==========================================
  let orgA = await prisma.organisation.findFirst({
    where: { name: "Acme Facilities Management" },
  });

  if (!orgA) {
    orgA = await prisma.organisation.create({
      data: {
        code: "ORG-ACME-0001",
        name: "Acme Facilities Management",
        description: "Multi-site commercial and residential facilities operations.",
        contactEmail: "operations@acme.com",
        contactPhone: "+1 (415) 555-0140",
        address: "100 Market St, San Francisco, CA",
        website: "https://acme-facilities.example.com",
        timezone: "America/Los_Angeles",
      },
    });
    console.log(`Created Organisation A: ${orgA.name} (${orgA.id})`);
  }

  // Organisation A Property & Unit (Store 1)
  let propA = await prisma.property.findFirst({
    where: { organisationId: orgA.id, name: "Acme Tower" },
  });
  if (!propA) {
    propA = await prisma.property.create({
      data: {
        name: "Acme Tower",
        address: "100 Market St",
        organisationId: orgA.id,
      },
    });
  }

  let unitA = await prisma.unit.findFirst({
    where: { organisationId: orgA.id, propertyId: propA.id, unitNumber: "101" },
  });
  if (!unitA) {
    unitA = await prisma.unit.create({
      data: {
        unitNumber: "101",
        propertyId: propA.id,
        organisationId: orgA.id,
      },
    });
  }

  // Organisation A Store 2 (Property 2) for testing Store Manager boundary
  let propA2 = await prisma.property.findFirst({
    where: { organisationId: orgA.id, name: "Acme Plaza" },
  });
  if (!propA2) {
    propA2 = await prisma.property.create({
      data: {
        name: "Acme Plaza",
        address: "150 Commercial Blvd",
        organisationId: orgA.id,
      },
    });
  }

  let unitA2 = await prisma.unit.findFirst({
    where: {
      organisationId: orgA.id,
      propertyId: propA2.id,
      unitNumber: "201",
    },
  });
  if (!unitA2) {
    unitA2 = await prisma.unit.create({
      data: {
        unitNumber: "201",
        propertyId: propA2.id,
        organisationId: orgA.id,
      },
    });
  }

  // Org A Head Office Admin
  let adminA = await prisma.user.findFirst({
    where: { email: "admin@acme.com", organisationId: orgA.id },
  });
  if (!adminA) {
    adminA = await prisma.user.create({
      data: {
        name: "Alice Acme Admin",
        email: "admin@acme.com",
        password: defaultPasswordHash,
        role: UserRole.ORG_ADMIN,
        organisationId: orgA.id,
      },
    });
    console.log(`Created Org A Admin: ${adminA.email}`);
  }

  // Org A Store Manager (Staff) for Acme Tower
  let managerA = await prisma.user.findFirst({
    where: { email: "manager@acme.com", organisationId: orgA.id },
  });
  if (!managerA) {
    managerA = await prisma.user.create({
      data: {
        name: "Marcus Manager",
        email: "manager@acme.com",
        password: defaultPasswordHash,
        role: UserRole.STAFF,
        organisationId: orgA.id,
        unitId: unitA.id,
      },
    });
    console.log(`Created Org A Store Manager: ${managerA.email}`);
  }

  // Org A Technician
  let techA = await prisma.user.findFirst({
    where: { email: "tech@acme.com", organisationId: orgA.id },
  });
  if (!techA) {
    techA = await prisma.user.create({
      data: {
        name: "Tom Technician",
        email: "tech@acme.com",
        password: defaultPasswordHash,
        role: UserRole.TECHNICIAN,
        organisationId: orgA.id,
      },
    });
    // Add coverage
    await prisma.technicianPropertyCoverage.create({
      data: {
        organisationId: orgA.id,
        technicianId: techA.id,
        propertyId: propA.id,
      },
    });
    console.log(`Created Org A Technician: ${techA.email}`);
  }

  // Org A Resident
  let residentA = await prisma.user.findFirst({
    where: { email: "resident@acme.com", organisationId: orgA.id },
  });
  if (!residentA) {
    residentA = await prisma.user.create({
      data: {
        name: "Robert Resident",
        email: "resident@acme.com",
        password: defaultPasswordHash,
        role: UserRole.RESIDENT,
        organisationId: orgA.id,
        unitId: unitA.id,
      },
    });
    console.log(`Created Org A Resident: ${residentA.email}`);
  }

  // Org A Initial Ticket
  let ticketA = await prisma.ticket.findFirst({
    where: { title: "Leaking faucet in bathroom", organisationId: orgA.id },
  });
  if (!ticketA) {
    const slaStartedAt = new Date();
    ticketA = await prisma.ticket.create({
      data: {
        title: "Leaking faucet in bathroom",
        description: "The master bathroom faucet is dripping continuously.",
        status: TicketStatus.NEW,
        priority: TicketPriority.MEDIUM,
        category: "Plumbing",
        organisationId: orgA.id,
        propertyId: propA.id,
        unitId: unitA.id,
        createdById: residentA.id,
        slaStartedAt,
        slaDeadline: calculateSlaDeadline(slaStartedAt, TicketPriority.MEDIUM),
        slaVersion: 1,
      },
    });
    await prisma.ticketEvent.create({
      data: {
        organisationId: orgA.id,
        ticketId: ticketA.id,
        actorId: residentA.id,
        eventType: "TICKET_CREATED",
        newStatus: TicketStatus.NEW,
        description: "Ticket created by Robert Resident",
      },
    });
    console.log(
      `Created Org A sample ticket: "${ticketA.title}" (${ticketA.id})`,
    );
  }

  // ==========================================
  // 2. Seed Organisation B (Apex Properties)
  // ==========================================
  let orgB = await prisma.organisation.findFirst({
    where: { name: "Apex Property Holdings" },
  });

  if (!orgB) {
    orgB = await prisma.organisation.create({
      data: {
        code: "ORG-APEX-0001",
        name: "Apex Property Holdings",
        description: "Commercial property portfolio and preventive maintenance.",
        contactEmail: "support@apex.com",
        contactPhone: "+1 (212) 555-0185",
        address: "200 Grand Ave, New York, NY",
        website: "https://apex-properties.example.com",
        timezone: "America/New_York",
      },
    });
    console.log(`Created Organisation B: ${orgB.name} (${orgB.id})`);
  }

  // Organisation B Property & Unit
  let propB = await prisma.property.findFirst({
    where: { organisationId: orgB.id, name: "Apex Heights" },
  });
  if (!propB) {
    propB = await prisma.property.create({
      data: {
        name: "Apex Heights",
        address: "200 Grand Ave",
        organisationId: orgB.id,
      },
    });
  }

  let unitB = await prisma.unit.findFirst({
    where: { organisationId: orgB.id, propertyId: propB.id, unitNumber: "404" },
  });
  if (!unitB) {
    unitB = await prisma.unit.create({
      data: {
        unitNumber: "404",
        propertyId: propB.id,
        organisationId: orgB.id,
      },
    });
  }

  // Org B Admin
  let adminB = await prisma.user.findFirst({
    where: { email: "admin@apex.com", organisationId: orgB.id },
  });
  if (!adminB) {
    adminB = await prisma.user.create({
      data: {
        name: "Bob Apex Admin",
        email: "admin@apex.com",
        password: defaultPasswordHash,
        role: UserRole.ORG_ADMIN,
        organisationId: orgB.id,
      },
    });
    console.log(`Created Org B Admin: ${adminB.email}`);
  }

  // Org B Store Manager
  let managerB = await prisma.user.findFirst({
    where: { email: "manager@apex.com", organisationId: orgB.id },
  });
  if (!managerB) {
    managerB = await prisma.user.create({
      data: {
        name: "Mona Apex Manager",
        email: "manager@apex.com",
        password: defaultPasswordHash,
        role: UserRole.STAFF,
        organisationId: orgB.id,
        unitId: unitB.id,
      },
    });
    console.log(`Created Org B Store Manager: ${managerB.email}`);
  }

  // Org B Technician
  let techB = await prisma.user.findFirst({
    where: { email: "tech@apex.com", organisationId: orgB.id },
  });
  if (!techB) {
    techB = await prisma.user.create({
      data: {
        name: "Travis Technician",
        email: "tech@apex.com",
        password: defaultPasswordHash,
        role: UserRole.TECHNICIAN,
        organisationId: orgB.id,
      },
    });
    console.log(`Created Org B Technician: ${techB.email}`);
  }

  // Org B Resident
  let residentB = await prisma.user.findFirst({
    where: { email: "resident@apex.com", organisationId: orgB.id },
  });
  if (!residentB) {
    residentB = await prisma.user.create({
      data: {
        name: "Bella Resident",
        email: "resident@apex.com",
        password: defaultPasswordHash,
        role: UserRole.RESIDENT,
        organisationId: orgB.id,
        unitId: unitB.id,
      },
    });
    console.log(`Created Org B Resident: ${residentB.email}`);
  }

  // Org B Ticket
  let ticketB = await prisma.ticket.findFirst({
    where: { title: "HVAC cooling failure", organisationId: orgB.id },
  });
  if (!ticketB) {
    const slaStartedAt = new Date();
    ticketB = await prisma.ticket.create({
      data: {
        title: "HVAC cooling failure",
        description: "AC unit is blowing warm air on the 4th floor.",
        status: TicketStatus.IN_PROGRESS,
        priority: TicketPriority.HIGH,
        category: "HVAC",
        organisationId: orgB.id,
        propertyId: propB.id,
        unitId: unitB.id,
        createdById: residentB.id,
        slaStartedAt,
        slaDeadline: calculateSlaDeadline(slaStartedAt, TicketPriority.HIGH),
        slaVersion: 1,
      },
    });
    await prisma.ticketEvent.create({
      data: {
        organisationId: orgB.id,
        ticketId: ticketB.id,
        actorId: residentB.id,
        eventType: "TICKET_CREATED",
        newStatus: TicketStatus.NEW,
        description: "Ticket created by Bella Resident",
      },
    });
    console.log(
      `Created Org B sample ticket: "${ticketB.title}" (${ticketB.id})`,
    );
  }

  // ==========================================
  // 3. Seed Sample Holidays
  // ==========================================

  const sampleHolidays = [
    {
      date: new Date("2027-01-01T00:00:00.000Z"),
      name: "Sample New Year Holiday",
    },
    {
      date: new Date("2027-12-25T00:00:00.000Z"),
      name: "Sample Christmas Holiday",
    },
  ];

  for (const organisation of [orgA, orgB]) {
    await prisma.holiday.createMany({
      data: sampleHolidays.map((holiday) => ({
        organisationId: organisation.id,
        date: holiday.date,
        name: holiday.name,
        isSample: true,
      })),
      skipDuplicates: true,
    });
  }

  console.log("Sample holidays seeded successfully.");

  console.log("Database seed completed successfully.");
}

// Execute when run directly via CLI
if (require.main === module || process.argv[1]?.endsWith("seed.ts")) {
  seedDatabase()
    .catch((err) => {
      console.error("Seed failed:", err);
      process.exit(1);
    })
    .finally(async () => {
      await prisma.$disconnect();
    });
}
