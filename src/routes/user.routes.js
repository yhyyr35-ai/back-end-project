const express = require("express");
const router = express.Router();
const userController = require("../controllers/user.controller");
const validate = require("../middlewares/validation");
const auth = require("../middlewares/auth");
const { optionalAuth } = require("../middlewares/auth");
const role = require("../middlewares/role");
const { validateId } = require("../middlewares/id");
const { appLimiter } = require("../middlewares/limiter");
const {
    updateProfileSchema,
    updateStatusSchema,
    updateRoleSchema,
    listUsersQuerySchema,
    listUsersRequestSchema
} = require("../validation/user.validate");

router.get("/me", appLimiter, auth, userController.getMe);
router.patch("/me", appLimiter, auth, validate(updateProfileSchema), userController.updateMe);

router.get(
    "/",
    appLimiter,
    auth,
    role(["Admin"]),
    validate(listUsersRequestSchema),
    userController.getUsers
);
router.get("/:id", appLimiter, optionalAuth, validateId("id"), userController.getUserById);

router.patch(
    "/:id/status",
    appLimiter,
    auth,
    role(["Admin"]),
    validateId("id"),
    validate(updateStatusSchema),
    userController.updateStatus
);

router.patch(
    "/:id/role",
    appLimiter,
    auth,
    role(["Admin"]),
    validateId("id"),
    validate(updateRoleSchema),
    userController.updateRole
);

router.delete("/:id", appLimiter, auth, role(["Admin"]), validateId("id"), userController.deleteUser);

module.exports = router;

