const { z } = require("zod");

const getUtf8ByteLength = (str) => Buffer.byteLength(str, "utf8");

// Password schema for new passwords (Registration, Password Change, Admin Bootstrap)
const newPasswordSchema = z
    .string({ required_error: "Password is required" })
    .min(8, "Password must be at least 8 characters long")
    .refine((val) => getUtf8ByteLength(val) <= 72, {
        message: "Password must not exceed 72 UTF-8 bytes"
    })
    .refine((val) => /[A-Z]/.test(val), {
        message: "Password must contain at least one uppercase letter"
    })
    .refine((val) => /[0-9]/.test(val), {
        message: "Password must contain at least one digit"
    });

// Password schema for authentication / verification (Login, currentPassword)
const authPasswordSchema = z
    .string({ required_error: "Password is required" })
    .min(1, "Password is required")
    .refine((val) => getUtf8ByteLength(val) <= 72, {
        message: "Password must not exceed 72 UTF-8 bytes"
    });

const registerSchema = z
    .object({
        name: z
            .string({ required_error: "Name is required" })
            .trim()
            .min(2, "Name must be at least 2 characters")
            .max(100, "Name must not exceed 100 characters"),
        email: z
            .string({ required_error: "Email is required" })
            .trim()
            .toLowerCase()
            .email("Invalid email format")
            .max(254, "Email must not exceed 254 characters"),
        password: newPasswordSchema,
        role: z.enum(["Client", "Engineer"], {
            errorMap: () => ({ message: "Role must be either Client or Engineer" })
        }),
        operationId: z.string({ required_error: "operationId is required" }).uuid("operationId must be a valid UUIDv4"),
        // Optional initial Engineer profile fields
        bio: z.string().max(2000, "Bio must not exceed 2000 characters").optional(),
        skills: z.array(z.string().trim().max(50)).max(30).optional(),
        hourlyRate: z.number().min(0).max(10000).optional()
    })
    .strict();

const loginSchema = z
    .object({
        email: z
            .string({ required_error: "Email is required" })
            .trim()
            .toLowerCase()
            .email("Invalid email format")
            .max(254),
        password: authPasswordSchema
    })
    .strict();

const refreshSchema = z
    .object({
        refreshToken: z
            .string({ required_error: "refreshToken is required" })
            .min(72, "Invalid refresh token format")
            .max(80, "Invalid refresh token format"),
        operationId: z.string({ required_error: "operationId is required" }).uuid("operationId must be a valid UUIDv4")
    })
    .strict();

const logoutSchema = z
    .object({
        refreshToken: z
            .string({ required_error: "refreshToken is required" })
            .min(72, "Invalid refresh token format")
            .max(80, "Invalid refresh token format")
    })
    .strict();

const changePasswordSchema = z
    .object({
        currentPassword: authPasswordSchema,
        newPassword: newPasswordSchema
    })
    .strict()
    .refine((data) => data.currentPassword !== data.newPassword, {
        message: "New password must be different from current password",
        path: ["newPassword"]
    });

module.exports = {
    newPasswordSchema,
    authPasswordSchema,
    registerSchema,
    loginSchema,
    refreshSchema,
    logoutSchema,
    changePasswordSchema
};

