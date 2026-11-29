const { z } = require("zod");

const updateProfileSchema = z
    .object({
        name: z.string().trim().min(2).max(100).optional()
    })
    .strict()
    .refine((data) => Object.keys(data).length > 0, {
        message: "At least one field must be provided for update"
    });

const updateStatusSchema = z
    .object({
        status: z.enum(["active", "suspended"], {
            errorMap: () => ({ message: "Status must be either active or suspended" })
        }),
        operationId: z.string({ required_error: "operationId is required" }).uuid("operationId must be a valid UUIDv4")
    })
    .strict();

const updateRoleSchema = z
    .object({
        role: z.enum(["Client", "Engineer", "Admin"], {
            errorMap: () => ({ message: "Role must be Client, Engineer, or Admin" })
        }),
        operationId: z.string({ required_error: "operationId is required" }).uuid("operationId must be a valid UUIDv4")
    })
    .strict();

const listUsersQuerySchema = z
    .object({
        page: z.coerce.number().int().min(1).default(1),
        limit: z.coerce.number().int().min(1).max(100).default(10),
        role: z.enum(["Client", "Engineer", "Admin"]).optional(),
        status: z.enum(["active", "suspended", "deleted"]).optional(),
        search: z.string().max(100).optional()
    })
    .strip();

const listUsersRequestSchema = z.object({
    query: listUsersQuerySchema
});

module.exports = {
    updateProfileSchema,
    updateStatusSchema,
    updateRoleSchema,
    listUsersQuerySchema,
    listUsersRequestSchema
};

