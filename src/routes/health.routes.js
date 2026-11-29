const express = require("express");
const router = express.Router();
const healthController = require("../controllers/health.controller");
const asyncHandler = require("../utils/asyncHandler");

// GET /api/v1/health
router.get("/", asyncHandler(healthController.check));

module.exports = router;

