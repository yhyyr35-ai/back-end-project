const { redactSensitiveFields } = require("../utils/redact");

const errorMiddleware = (err, req, res, next) => {
    let statusCode = err.statusCode || (res.statusCode >= 400 ? res.statusCode : 500);
    let message = err.message || "Internal Server Error";
    let errorCode = err.errorCode || "INTERNAL_SERVER_ERROR";
    let errors = err.errors;

    // Handle CORS policy rejection
    if (err.message && err.message.startsWith("CORS policy violation")) {
        statusCode = 403;
        message = "Access denied by CORS policy";
        errorCode = "FORBIDDEN_CORS";
    }

    // Handle MongoDB / Mongoose Network & Topology Errors
    else if (
        err.name === "MongoServerSelectionError" ||
        err.name === "MongoNetworkError" ||
        err.name === "MongoNetworkTimeoutError"
    ) {
        statusCode = 503;
        message = "Database service temporarily unavailable";
        errorCode = "SERVICE_UNAVAILABLE";
    }

    // Handle Mongoose duplicate key error (code: 11000)
    else if (err.code === 11000) {
        statusCode = 409;
        const field = Object.keys(err.keyValue || {})[0] || "field";
        message = `Duplicate value entered for ${field}`;
        errorCode = "DUPLICATE_KEY";
    }

    // Handle Mongoose CastError (e.g. invalid ObjectId)
    else if (err.name === "CastError") {
        statusCode = 400;
        message = `Invalid ${err.path || "identifier"} format`;
        errorCode = "INVALID_IDENTIFIER";
    }

    // Handle Mongoose ValidationError
    else if (err.name === "ValidationError") {
        statusCode = 400;
        message = "Database validation failed";
        errorCode = "VALIDATION_ERROR";
        if (err.errors) {
            errors = Object.values(err.errors).map((e) => ({
                field: e.path,
                message: e.message
            }));
        }
    }

    // Handle JWT errors
    else if (err.name === "JsonWebTokenError") {
        statusCode = 401;
        message = "Invalid token";
        errorCode = "UNAUTHORIZED";
    } else if (err.name === "TokenExpiredError") {
        statusCode = 401;
        message = "Token has expired";
        errorCode = "TOKEN_EXPIRED";
    }

    // Server-side diagnostic log for internal errors with sensitive data redaction
    if (statusCode >= 500) {
        const sanitizedErr = redactSensitiveFields({
            name: err.name,
            message: err.message,
            stack: err.stack,
            code: err.code
        });
        console.error(`[Server Error] ${req.method} ${req.originalUrl}:`, sanitizedErr);
    }

    // Mask internal error messages in production for 500 responses
    if (statusCode >= 500 && process.env.NODE_ENV === "production") {
        message = "Internal Server Error";
    }

    const response = {
        success: false,
        message,
        code: errorCode
    };

    if (errors) {
        response.errors = errors;
    }

    if (process.env.NODE_ENV === "development" && err.stack) {
        response.stack = err.stack;
    }

    return res.status(statusCode).json(response);
};

module.exports = errorMiddleware;
