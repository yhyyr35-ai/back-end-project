class AppError extends Error {
    constructor(message, statusCode = 500, errorCode = "INTERNAL_SERVER_ERROR", errors = undefined) {
        super(message);
        this.name = "AppError";
        this.statusCode = statusCode;
        this.errorCode = errorCode;
        if (errors) {
            this.errors = errors;
        }
        Error.captureStackTrace(this, this.constructor);
    }
}

module.exports = AppError;

