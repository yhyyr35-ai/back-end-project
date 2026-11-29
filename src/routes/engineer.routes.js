const express = require("express");
const router = express.Router();
const engineerController = require("../controllers/engineer.controller");
const validate = require("../middlewares/validation");
const auth = require("../middlewares/auth");
const role = require("../middlewares/role");
const { validateId } = require("../middlewares/id");
const requireVerifiedEngineer = require("../middlewares/requireVerifiedEngineer");
const { appLimiter } = require("../middlewares/limiter");
const {
    updateEngineerProfileSchema,
    updateVerificationSchema
} = require("../validation/engineer.validate");

router.get("/me", appLimiter, auth, role(["Engineer"]), engineerController.getMyProfile);
router.patch(
    "/me",
    appLimiter,
    auth,
    role(["Engineer"]),
    validate(updateEngineerProfileSchema),
    engineerController.updateMyProfile
);
router.post("/me/verification", appLimiter, auth, role(["Engineer"]), engineerController.submitVerification);

router.get("/:id", appLimiter, validateId("id"), engineerController.getEngineerById);

router.patch(
    "/:id/verification",
    appLimiter,
    auth,
    role(["Admin"]),
    validateId("id"),
    validate(updateVerificationSchema),
    engineerController.reviewVerification
);

// Route to verify offer restriction policy
router.post("/offer-test", appLimiter, auth, requireVerifiedEngineer, engineerController.offerTest);

module.exports = router;

