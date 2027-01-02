import { Router } from "express";
import prisma from "../lib/prisma";
import { UserRole } from "../generated/prisma/enums";
import { requireOrganisationAdmin, requireAuth } from "../middleware/auth";
import { tenantMiddleware } from "../middleware/tenant";
import { validateBody } from "../middleware/validate";
import { sendSuccess } from "../utils/apiResponse";

import { getOrganisation, updateOrganisation } from "../controllers/organisation.controller";
import * as ticketController from "../controllers/ticket.controller";
import * as teamController from "../controllers/team.controller";
import * as attachmentController from "../controllers/attachment.controller";
import {
  getOrganisationUser,
  listInvitations,
  listOrganisationUsers,
  revokeInvitation,
} from "../controllers/organisation-admin.controller";
import { getUserStoreId } from "../services/ticket.service";
import * as businessCalendarController from "../controllers/businessCalendar.controller";
import * as routingController from "../controllers/routing.controller";
import * as surveyController from "../controllers/survey.controller";
import { listOnCallPages } from "../services/oncall.service";
import {
  createRoutingRuleSchema,
  dryRunRoutingSchema,
  updateRoutingRuleSchema,
} from "../schemas/routing.schema";
import {
  businessHoursSchema,
  holidaySchema,
  shutdownSchema,
} from "../schemas/businessCalendar.schema";

import {
  createTicketSchema,
  updateTicketStatusSchema,
  triageTicketSchema,
  assignTicketSchema,
  resolveTicketSchema,
  reopenTicketSchema,
  updateTicketSlaSchema,
} from "../schemas/ticket.schema";
import {
  addTeamMemberSchema,
  createTeamSchema,
  updateTeamMemberStatusSchema,
  updateTechnicianAvailabilitySchema,
} from "../schemas/team.schema";
import { updateOrganisationSchema } from "../schemas/organisation.schema";

const router = Router();

// Authentication and tenant isolation
router.use(requireAuth, tenantMiddleware);

// Organisation
router.get("/organisation", getOrganisation);
router.patch(
  "/organisation",
  requireOrganisationAdmin,
  validateBody(updateOrganisationSchema),
  updateOrganisation
);

// Business calendar configuration (organisation administrators only).
router.get("/business-calendar", requireOrganisationAdmin, businessCalendarController.getBusinessCalendar);
router.put("/business-calendar/properties/:propertyId/hours", requireOrganisationAdmin, validateBody(businessHoursSchema), businessCalendarController.updateBusinessHours);
router.post("/business-calendar/holidays", requireOrganisationAdmin, validateBody(holidaySchema), businessCalendarController.createHoliday);
router.put("/business-calendar/holidays/:id", requireOrganisationAdmin, validateBody(holidaySchema), businessCalendarController.updateHoliday);
router.delete("/business-calendar/holidays/:id", requireOrganisationAdmin, businessCalendarController.deleteHoliday);
router.post("/business-calendar/properties/:propertyId/shutdowns", requireOrganisationAdmin, validateBody(shutdownSchema), businessCalendarController.createShutdown);
router.put("/business-calendar/shutdowns/:id", requireOrganisationAdmin, validateBody(shutdownSchema), businessCalendarController.updateShutdown);
router.delete("/business-calendar/shutdowns/:id", requireOrganisationAdmin, businessCalendarController.deleteShutdown);

// Organisation administration. Every query is scoped to the authenticated tenant.
router.get("/admin/users", requireOrganisationAdmin, listOrganisationUsers);
router.get("/admin/users/:id", requireOrganisationAdmin, getOrganisationUser);
router.get("/admin/invitations", requireOrganisationAdmin, listInvitations);
router.post(
  "/admin/invitations/:id/revoke",
  requireOrganisationAdmin,
  revokeInvitation
);

// Properties for tenant UI (Store Managers see only their assigned store)
router.get("/properties", async (req, res, next) => {
  try {
    let storeFilter: { id?: string } = {};

    if (req.user?.role === UserRole.STAFF && req.tenantId) {
      const storeId = await getUserStoreId(req.user.id, req.tenantId);

      if (!storeId) {
        return sendSuccess(res, { properties: [] });
      }

      storeFilter = { id: storeId };
    }

    const properties = await prisma.property.findMany({
      where: {
        organisationId: req.tenantId,
        ...storeFilter,
      },
      include: {
        units: {
          select: { id: true, unitNumber: true },
          orderBy: { unitNumber: "asc" },
        },
      },
      orderBy: { name: "asc" },
    });

    return sendSuccess(res, { properties });
  } catch (err) {
    next(err);
  }
});

// Technicians for assignment
router.get("/technicians", async (req, res, next) => {
  try {
    const technicians = await prisma.user.findMany({
      where: {
        organisationId: req.tenantId,
        role: UserRole.TECHNICIAN,
      },
      select: {
        id: true,
        name: true,
        email: true,
        isActive: true,
        isAvailable: true,
      },
      orderBy: { name: "asc" },
    });

    return sendSuccess(res, { technicians });
  } catch (err) {
    next(err);
  }
});

// Teams and technician availability management
router.get("/teams", teamController.listTeamsController);
router.post(
  "/teams",
  requireOrganisationAdmin,
  validateBody(createTeamSchema),
  teamController.createTeamController
);
router.get("/teams/:id", teamController.getTeamByIdController);
router.post(
  "/teams/:id/members",
  requireOrganisationAdmin,
  validateBody(addTeamMemberSchema),
  teamController.addTeamMemberController
);
router.patch(
  "/teams/:id/members/:technicianId",
  requireOrganisationAdmin,
  validateBody(updateTeamMemberStatusSchema),
  teamController.updateTeamMemberStatusController
);
router.patch(
  "/admin/technicians/:id/availability",
  requireOrganisationAdmin,
  validateBody(updateTechnicianAvailabilitySchema),
  teamController.updateTechnicianAvailabilityController
);

// Ticket attachment upload URL
router.post(
  "/tickets/:id/attachments/upload-url",
  attachmentController.createUploadUrlController
);

// Complete attachment upload
router.post(
  "/tickets/:id/attachments/complete",
  attachmentController.completeUploadController
);

// Secure attachment download and preview URL
router.get(
  "/tickets/:id/attachments/:attachmentId/download-url",
  attachmentController.getAttachmentDownloadUrlController
);

// Ticket creation
router.post(
  "/tickets",
  validateBody(createTicketSchema),
  ticketController.createTicketController
);

// Ticket listing and details
router.get("/tickets", ticketController.getTickets);
router.get("/tickets/:id", ticketController.getTicketById);

// Ticket lifecycle
router.post(
  "/tickets/:id/triage",
  validateBody(triageTicketSchema),
  ticketController.triageTicketController
);

router.post(
  "/tickets/:id/assign",
  validateBody(assignTicketSchema),
  ticketController.assignTicketController
);

router.patch(
  "/tickets/:id/status",
  validateBody(updateTicketStatusSchema),
  ticketController.updateTicketStatusController
);

router.patch(
  "/tickets/:id/sla",
  validateBody(updateTicketSlaSchema),
  ticketController.updateTicketSlaController
);

router.post(
  "/tickets/:id/resolve",
  validateBody(resolveTicketSchema),
  ticketController.resolveTicketController
);

router.post(
  "/tickets/:id/close",
  ticketController.closeTicketController
);

router.post(
  "/tickets/:id/reopen",
  validateBody(reopenTicketSchema),
  ticketController.reopenTicketController
);

// Merge duplicate ticket into original ticket
router.post(
  "/tickets/:id/merge",
  ticketController.mergeTicketsController
);

// Ticket satisfaction survey status (FR-2.07)
router.get(
  "/tickets/:id/survey",
  surveyController.getTicketSurveyController
);

// Routing rules and dry-run tester (FR-2.04, FR-2.05)
router.get("/routing-rules", routingController.listRoutingRulesController);
router.post(
  "/routing-rules",
  requireOrganisationAdmin,
  validateBody(createRoutingRuleSchema),
  routingController.createRoutingRuleController
);
router.put(
  "/routing-rules/:id",
  requireOrganisationAdmin,
  validateBody(updateRoutingRuleSchema),
  routingController.updateRoutingRuleController
);
router.delete(
  "/routing-rules/:id",
  requireOrganisationAdmin,
  routingController.deleteRoutingRuleController
);
router.post(
  "/routing-rules/dry-run",
  validateBody(dryRunRoutingSchema),
  routingController.dryRunRoutingRulesController
);

// CR-2 On-call pages log (ORG_ADMIN or STAFF)
router.get("/on-call/pages", async (req, res, next) => {
  try {
    if (
      req.user?.role !== UserRole.ORG_ADMIN &&
      req.user?.role !== UserRole.STAFF
    ) {
      return res.status(403).json({
        status: "error",
        message: "Forbidden: Insufficient permissions to view on-call pages",
      });
    }
    const pages = await listOnCallPages(req.tenantId!);
    return sendSuccess(res, { pages });
  } catch (err) {
    next(err);
  }
});

// Ticket event timeline
router.get(
  "/tickets/:id/events",
  ticketController.getTicketEventsController
);

// Ticket comments (public and internal)
router.get(
  "/tickets/:id/comments",
  ticketController.getTicketCommentsController
);

router.post(
  "/tickets/:id/comments",
  ticketController.createTicketCommentController
);

export default router;
