const express = require("express");
const router = express.Router();
const contractController = require("../controllers/contract.controller");
const validate = require("../middlewares/validation");
const auth = require("../middlewares/auth");
const role = require("../middlewares/role");
const { validateId } = require("../middlewares/id");
const { appLimiter } = require("../middlewares/limiter");
const {
    submitDeliverableSchema,
    requestRevisionSchema,
    queryContractsRequestSchema
} = require("../validation/contract.validate");

// Get contracts belonging to authenticated caller (Client or Engineer)
router.get(
    "/my",
    appLimiter,
    auth,
    role(["Client", "Engineer"]),
    validate(queryContractsRequestSchema),
    contractController.getMyContracts
);

// Get contract by ID (Participants or Admin)
router.get(
    "/:id",
    appLimiter,
    auth,
    role(["Client", "Engineer", "Admin"]),
    validateId("id"),
    contractController.getContractById
);

// Submit deliverable and request completion (Engineer only)
router.post(
    "/:id/deliverables",
    appLimiter,
    auth,
    role(["Engineer"]),
    validateId("id"),
    validate(submitDeliverableSchema),
    contractController.submitDeliverable
);

// Request revision on deliverable (Client owner only)
router.post(
    "/:id/request-revision",
    appLimiter,
    auth,
    role(["Client"]),
    validateId("id"),
    validate(requestRevisionSchema),
    contractController.requestRevision
);

// Confirm completion of contract and project (Client owner only)
router.post(
    "/:id/confirm-completion",
    appLimiter,
    auth,
    role(["Client"]),
    validateId("id"),
    contractController.confirmCompletion
);

module.exports = router;
