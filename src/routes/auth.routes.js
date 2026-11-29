const express = require("express");
const router = express.Router();
const authController = require("../controllers/auth.controller");
const validate = require("../middlewares/validation");
const auth = require("../middlewares/auth");
const { optionalAuth } = require("../middlewares/auth");
const { authLimiter, refreshLimiter } = require("../middlewares/limiter");
const {
    registerSchema,
    loginSchema,
    refreshSchema,
    logoutSchema,
    changePasswordSchema
} = require("../validation/auth.validate");

router.post("/register", authLimiter, validate(registerSchema), authController.register);
router.post("/login", authLimiter, validate(loginSchema), authController.login);
router.post("/refresh", refreshLimiter, validate(refreshSchema), authController.refresh);
router.post("/logout", refreshLimiter, auth, validate(logoutSchema), authController.logout);
router.post("/logout-all", refreshLimiter, auth, authController.logoutAll);
router.patch("/change-password", authLimiter, auth, validate(changePasswordSchema), authController.changePassword);
router.get("/me", auth, authController.me);

module.exports = router;

