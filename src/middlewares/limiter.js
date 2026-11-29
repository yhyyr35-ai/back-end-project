const { rateLimit } = require("express-rate-limit");

const appLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 300,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    message: {
        success: false,
        message: "Too many requests, please try again later.",
        code: "RATE_LIMIT_EXCEEDED"
    }
});

const authLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 10,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    message: {
        success: false,
        message: "Too many attempts, please try again later.",
        code: "RATE_LIMIT_EXCEEDED"
    }
});

const refreshLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 30,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    message: {
        success: false,
        message: "Too many refresh attempts, please try again later.",
        code: "RATE_LIMIT_EXCEEDED"
    }
});

module.exports = {
    appLimiter,
    authLimiter,
    refreshLimiter
};
