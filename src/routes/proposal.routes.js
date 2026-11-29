const express = require("express");
const router = express.Router();
const proposalController = require("../controllers/proposal.controller");
const validate = require("../middlewares/validation");
const auth = require("../middlewares/auth");
const role = require("../middlewares/role");
const { validateId } = require("../middlewares/id");
const requireVerifiedEngineer = require("../middlewares/requireVerifiedEngineer");
const { appLimiter } = require("../middlewares/limiter");
const {
    updateProposalSchema,
    withdrawProposalSchema,
    rejectProposalSchema,
    queryProposalsRequestSchema
} = require("../validation/proposal.validate");

// Get proposals submitted by authenticated engineer
router.get(
    "/my",
    appLimiter,
    auth,
    role(["Engineer"]),
    validate(queryProposalsRequestSchema),
    proposalController.getMyProposals
);

// Get single proposal by ID (Author, Project Owner, Admin)
router.get(
    "/:id",
    appLimiter,
    auth,
    role(["Client", "Engineer", "Admin"]),
    validateId("id"),
    proposalController.getProposalById
);

// Edit pending proposal (Author only, open project only, verified engineer)
router.patch(
    "/:id",
    appLimiter,
    auth,
    role(["Engineer"]),
    requireVerifiedEngineer,
    validateId("id"),
    validate(updateProposalSchema),
    proposalController.editProposal
);

// Withdraw proposal (Author only, pending status only)
router.post(
    "/:id/withdraw",
    appLimiter,
    auth,
    role(["Engineer"]),
    validateId("id"),
    validate(withdrawProposalSchema),
    proposalController.withdrawProposal
);

// Accept proposal (Project owner only, open project only)
router.post(
    "/:id/accept",
    appLimiter,
    auth,
    role(["Client"]),
    validateId("id"),
    proposalController.acceptProposal
);

// Reject proposal (Project owner only, pending status only)
router.post(
    "/:id/reject",
    appLimiter,
    auth,
    role(["Client"]),
    validateId("id"),
    validate(rejectProposalSchema),
    proposalController.rejectProposal
);

module.exports = router;

