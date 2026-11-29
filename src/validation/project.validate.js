const { z } = require("zod");
const {
    PROJECT_CATEGORIES,
    PROJECT_STATUSES,
    BUDGET_TYPES,
    EXPERIENCE_LEVELS,
    PROJECT_VISIBILITIES,
    CURRENCIES,
    PROJECT_DURATIONS
} = require("../models/Project");

// Helper to strictly validate external URLs (HTTP and HTTPS only)
const safeExternalUrl = z
    .string()
    .trim()
    .url("Invalid URL format")
    .max(2048, "URL must not exceed 2048 characters")
    .refine(
        (val) => {
            try {
                const parsed = new URL(val);
                return parsed.protocol === "http:" || parsed.protocol === "https:";
            } catch {
                return false;
            }
        },
        { message: "Attachment URL must use http or https protocol" }
    );

const budgetSchema = z
    .object({
        type: z.enum(BUDGET_TYPES, {
            errorMap: () => ({ message: `Budget type must be one of: ${BUDGET_TYPES.join(", ")}` })
        }),
        min: z
            .number({ required_error: "Minimum budget is required" })
            .min(5, "Minimum budget must be at least 5")
            .max(1000000, "Budget cannot exceed 1,000,000"),
        max: z
            .number({ required_error: "Maximum budget is required" })
            .min(5, "Maximum budget must be at least 5")
            .max(1000000, "Budget cannot exceed 1,000,000"),
        currency: z
            .enum(CURRENCIES, {
                errorMap: () => ({ message: `Currency must be one of: ${CURRENCIES.join(", ")}` })
            })
            .default("USD")
    })
    .strict()
    .refine((data) => data.max >= data.min, {
        message: "Maximum budget must be greater than or equal to minimum budget",
        path: ["max"]
    });

const createProjectSchema = z
    .object({
        title: z
            .string({ required_error: "Title is required" })
            .trim()
            .min(5, "Title must be at least 5 characters")
            .max(120, "Title must not exceed 120 characters"),
        description: z
            .string({ required_error: "Description is required" })
            .trim()
            .min(20, "Description must be at least 20 characters")
            .max(5000, "Description must not exceed 5000 characters"),
        category: z.enum(PROJECT_CATEGORIES, {
            errorMap: () => ({ message: "Invalid project category" })
        }),
        skills: z
            .array(
                z
                    .string()
                    .trim()
                    .min(1, "Skill cannot be empty")
                    .max(50, "Skill name must not exceed 50 characters")
            )
            .min(1, "At least one skill is required")
            .max(20, "Cannot specify more than 20 skills")
            .transform((skills) => [...new Set(skills.map((s) => s.trim()))]),
        budget: budgetSchema,
        duration: z.enum(PROJECT_DURATIONS).default("1_to_3_months"),
        experienceLevel: z.enum(EXPERIENCE_LEVELS).default("intermediate"),
        visibility: z.enum(PROJECT_VISIBILITIES).default("public"),
        status: z.enum(["draft", "open"]).default("draft"),
        attachmentUrls: z.array(safeExternalUrl).max(5, "Cannot attach more than 5 external URLs").default([]),
        deadline: z
            .string()
            .datetime({ message: "Deadline must be an ISO 8601 date string" })
            .refine((val) => new Date(val) > new Date(), { message: "Deadline must be in the future" })
            .optional()
            .nullable()
    })
    .strict();

const updateProjectSchema = z
    .object({
        title: z
            .string()
            .trim()
            .min(5, "Title must be at least 5 characters")
            .max(120, "Title must not exceed 120 characters")
            .optional(),
        description: z
            .string()
            .trim()
            .min(20, "Description must be at least 20 characters")
            .max(5000, "Description must not exceed 5000 characters")
            .optional(),
        category: z.enum(PROJECT_CATEGORIES).optional(),
        skills: z
            .array(
                z
                    .string()
                    .trim()
                    .min(1, "Skill cannot be empty")
                    .max(50, "Skill name must not exceed 50 characters")
            )
            .min(1, "At least one skill is required")
            .max(20, "Cannot specify more than 20 skills")
            .transform((skills) => [...new Set(skills.map((s) => s.trim()))])
            .optional(),
        budget: budgetSchema.optional(),
        duration: z.enum(PROJECT_DURATIONS).optional(),
        experienceLevel: z.enum(EXPERIENCE_LEVELS).optional(),
        visibility: z.enum(PROJECT_VISIBILITIES).optional(),
        attachmentUrls: z.array(safeExternalUrl).max(5, "Cannot attach more than 5 external URLs").optional(),
        deadline: z
            .string()
            .datetime({ message: "Deadline must be an ISO 8601 date string" })
            .refine((val) => new Date(val) > new Date(), { message: "Deadline must be in the future" })
            .optional()
            .nullable()
    })
    .strict();

const cancelProjectSchema = z
    .object({
        reason: z
            .string()
            .trim()
            .max(500, "Cancellation reason must not exceed 500 characters")
            .optional()
    })
    .strict();

const moderateProjectSchema = z
    .object({
        action: z.enum(["cancel", "reopen"], {
            errorMap: () => ({ message: "Action must be either cancel or reopen" })
        }),
        reason: z
            .string({ required_error: "Moderation reason is required" })
            .trim()
            .min(5, "Reason must be at least 5 characters")
            .max(500, "Reason must not exceed 500 characters")
    })
    .strict();

const queryProjectsSchema = z
    .object({
        page: z.coerce.number().int().min(1).default(1).optional(),
        limit: z.coerce.number().int().min(1).max(50).default(10).optional(),
        category: z.enum(PROJECT_CATEGORIES).optional(),
        skill: z.string().trim().max(50).optional(),
        experienceLevel: z.enum(EXPERIENCE_LEVELS).optional(),
        budgetType: z.enum(BUDGET_TYPES).optional(),
        currency: z.enum(CURRENCIES).optional(),
        minBudget: z.coerce.number().min(0).max(1000000).optional(),
        maxBudget: z.coerce.number().min(0).max(1000000).optional(),
        search: z.string().trim().max(100).optional(),
        sortBy: z.enum(["newest", "oldest", "budget_asc", "budget_desc", "deadline"]).default("newest").optional()
    })
    .strict()
    .refine(
        (data) => {
            if (data.minBudget !== undefined && data.maxBudget !== undefined) {
                return data.maxBudget >= data.minBudget;
            }
            return true;
        },
        {
            message: "maxBudget must be greater than or equal to minBudget",
            path: ["maxBudget"]
        }
    );

const queryProjectsRequestSchema = z.object({
    query: queryProjectsSchema
});

const queryMyProjectsSchema = z
    .object({
        page: z.coerce.number().int().min(1).default(1).optional(),
        limit: z.coerce.number().int().min(1).max(50).default(10).optional(),
        status: z.enum(PROJECT_STATUSES).optional()
    })
    .strict();

const queryMyProjectsRequestSchema = z.object({
    query: queryMyProjectsSchema
});

module.exports = {
    createProjectSchema,
    updateProjectSchema,
    cancelProjectSchema,
    moderateProjectSchema,
    queryProjectsSchema,
    queryProjectsRequestSchema,
    queryMyProjectsSchema,
    queryMyProjectsRequestSchema
};
