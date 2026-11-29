const { z } = require("zod");
require("dotenv").config();

const envSchema = z
    .object({
        NODE_ENV: z.enum(["development", "production", "test"]).default("development"),
        PORT: z.string().regex(/^\d+$/, "PORT must be a valid integer").transform(Number).default("5000"),
        MONGODB_URL: z.string({ required_error: "MONGODB_URL is required" }).min(1, "MONGODB_URL is required"),
        JWT_ACCESS_SECRET: z
            .string({ required_error: "JWT_ACCESS_SECRET is required" })
            .min(16, "JWT_ACCESS_SECRET must be at least 16 characters long"),
        JWT_REFRESH_SECRET: z
            .string({ required_error: "JWT_REFRESH_SECRET is required" })
            .min(16, "JWT_REFRESH_SECRET must be at least 16 characters long"),
        JWT_ACCESS_SECRET_PREVIOUS: z.string().min(16).optional(),
        JWT_REFRESH_SECRET_PREVIOUS: z.string().min(16).optional(),
        JWT_ACCESS_EXPIRY: z.string().default("15m"),
        JWT_REFRESH_EXPIRY: z.string().default("7d"),
        CLIENT_URL: z.string().default("http://localhost:3000"),
        AUDIT_RETENTION_DAYS: z.coerce.number().int().min(1).default(180)
    })
    .superRefine((data, ctx) => {
        if (data.NODE_ENV === "production") {
            if (data.JWT_ACCESS_SECRET.length < 32) {
                ctx.addIssue({
                    code: z.ZodIssueCode.custom,
                    message: "JWT_ACCESS_SECRET must be at least 32 characters in production",
                    path: ["JWT_ACCESS_SECRET"]
                });
            }
            if (data.JWT_REFRESH_SECRET.length < 32) {
                ctx.addIssue({
                    code: z.ZodIssueCode.custom,
                    message: "JWT_REFRESH_SECRET must be at least 32 characters in production",
                    path: ["JWT_REFRESH_SECRET"]
                });
            }
            if (data.JWT_ACCESS_SECRET === data.JWT_REFRESH_SECRET) {
                ctx.addIssue({
                    code: z.ZodIssueCode.custom,
                    message: "JWT_ACCESS_SECRET and JWT_REFRESH_SECRET must be distinct",
                    path: ["JWT_REFRESH_SECRET"]
                });
            }
        }
    });

const dbScriptEnvSchema = z.object({
    NODE_ENV: z.enum(["development", "production", "test"]).default("development"),
    MONGODB_URL: z.string({ required_error: "MONGODB_URL is required" }).min(1, "MONGODB_URL is required"),
    MONGODB_MIGRATION_URL: z.string().min(1).optional(),
    ADMIN_EMAIL: z.string().email().optional(),
    ADMIN_PASSWORD: z.string().min(8).optional(),
    ADMIN_NAME: z.string().min(2).optional()
});

function validateEnv(envData = process.env) {
    const result = envSchema.safeParse(envData);
    if (!result.success) {
        const errorMessages = result.error.errors
            .map((err) => {
                return ` - ${err.path.join(".")}: ${err.message}`;
            })
            .join("\n");
        console.error("FATAL: Environment configuration validation failed:\n" + errorMessages);
        process.exit(1);
    }
    return result.data;
}

function validateScriptEnv(schema = dbScriptEnvSchema, envData = process.env) {
    const result = schema.safeParse(envData);
    if (!result.success) {
        const errorMessages = result.error.errors
            .map((err) => {
                return ` - ${err.path.join(".")}: ${err.message}`;
            })
            .join("\n");
        console.error("FATAL: Script environment validation failed:\n" + errorMessages);
        process.exit(1);
    }
    return result.data;
}

module.exports = {
    validateEnv,
    validateScriptEnv,
    envSchema,
    dbScriptEnvSchema
};
