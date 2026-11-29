const express = require("express");
const router = express.Router();
const projectController = require("../controllers/project.controller");
const proposalController = require("../controllers/proposal.controller");
const validate = require("../middlewares/validation");
const auth = require("../middlewares/auth");
const { optionalAuth } = require("../middlewares/auth");
const role = require("../middlewares/role");
const { validateId } = require("../middlewares/id");
const requireVerifiedEngineer = require("../middlewares/requireVerifiedEngineer");
const { appLimiter } = require("../middlewares/limiter");
const {
    createProjectSchema,
    updateProjectSchema,
    cancelProjectSchema,
    moderateProjectSchema,
    queryProjectsRequestSchema,
    queryMyProjectsRequestSchema
} = require("../validation/project.validate");
const {
    createProposalSchema,
    queryProposalsRequestSchema
} = require("../validation/proposal.validate");

// Public project discovery (Guests, Engineers, Clients)
router.get(
    "/",
    appLimiter,
    optionalAuth,
    validate(queryProjectsRequestSchema),
    projectController.getPublicProjects
);

// Authenticated Client's projects
router.get(
    "/my",
    appLimiter,
    auth,
    role(["Client"]),
    validate(queryMyProjectsRequestSchema),
    projectController.getMyProjects
);

// Get single project details (Guests can view public open projects; Owners and Admins can view drafts/private)
router.get(
    "/:id",
    appLimiter,
    optionalAuth,
    validateId("id"),
    projectController.getProjectById
);

// Create project (Client only)
router.post(
    "/",
    appLimiter,
    auth,
    role(["Client"]),
    validate(createProjectSchema),
    projectController.createProject
);

// Update project (Owner only, in draft or open status)
router.patch(
    "/:id",
    appLimiter,
    auth,
    role(["Client"]),
    validateId("id"),
    validate(updateProjectSchema),
    projectController.updateProject
);

// Publish project (draft -> open, Owner only)
router.post(
    "/:id/publish",
    appLimiter,
    auth,
    role(["Client"]),
    validateId("id"),
    projectController.publishProject
);

// Cancel project (Owner or Admin)
router.post(
    "/:id/cancel",
    appLimiter,
    auth,
    role(["Client", "Admin"]),
    validateId("id"),
    validate(cancelProjectSchema),
    projectController.cancelProject
);

// Delete draft project (Owner or Admin, draft only)
router.delete(
    "/:id",
    appLimiter,
    auth,
    role(["Client", "Admin"]),
    validateId("id"),
    projectController.deleteProject
);

// Admin project moderation
router.patch(
    "/:id/moderate",
    appLimiter,
    auth,
    role(["Admin"]),
    validateId("id"),
    validate(moderateProjectSchema),
    projectController.moderateProject
);

// Submit proposal to project (Verified Engineer only)
router.post(
    "/:projectId/proposals",
    appLimiter,
    auth,
    role(["Engineer"]),
    requireVerifiedEngineer,
    validateId("projectId"),
    validate(createProposalSchema),
    proposalController.submitProposal
);

// Get proposals for project (Client owner only)
router.get(
    "/:projectId/proposals",
    appLimiter,
    auth,
    role(["Client"]),
    validateId("projectId"),
    validate(queryProposalsRequestSchema),
    proposalController.getProjectProposals
);

module.exports = router;

