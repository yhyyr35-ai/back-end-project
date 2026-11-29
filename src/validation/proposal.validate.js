const { z } = require("zod");
const { PROPOSAL_STATUSES } = require("../models/Proposal");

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

const createProposalSchema = z
    .object({
        price: z
            .number({ required_error: "Proposed price is required" })
            .min(5, "Proposed price must be at least 5")
            .max(1000000, "Proposed price cannot exceed 1,000,000"),
        estimatedDays: z
            .number({ required_error: "Estimated delivery days is required" })
            .int("Estimated delivery days must be an integer")
            .min(1, "Estimated delivery must be at least 1 day")
            .max(365, "Estimated delivery cannot exceed 365 days"),
        coverLetter: z
            .string({ required_error: "Cover letter is required" })
            .trim()
            .min(20, "Cover letter must be at least 20 characters")
            .max(3000, "Cover letter must not exceed 3000 characters"),
        attachmentUrls: z
            .array(safeExternalUrl)
            .max(5, "Cannot attach more than 5 external URLs")
            .default([])
    })
    .strict();

const updateProposalSchema = z
    .object({
        price: z
            .number()
            .min(5, "Proposed price must be at least 5")
            .max(1000000, "Proposed price cannot exceed 1,000,000")
            .optional(),
        estimatedDays: z
            .number()
            .int("Estimated delivery days must be an integer")
            .min(1, "Estimated delivery must be at least 1 day")
            .max(365, "Estimated delivery cannot exceed 365 days")
            .optional(),
        coverLetter: z
            .string()
            .trim()
            .min(20, "Cover letter must be at least 20 characters")
            .max(3000, "Cover letter must not exceed 3000 characters")
            .optional(),
        attachmentUrls: z
            .array(safeExternalUrl)
            .max(5, "Cannot attach more than 5 external URLs")
            .optional()
    })
    .strict()
    .refine((data) => Object.keys(data).length > 0, {
        message: "At least one field must be provided for update"
    });

const withdrawProposalSchema = z
    .object({
        reason: z
            .string()
            .trim()
            .max(500, "Withdrawal reason must not exceed 500 characters")
            .optional()
    })
    .strict();

const rejectProposalSchema = z
    .object({
        reason: z
            .string()
            .trim()
            .max(500, "Rejection reason must not exceed 500 characters")
            .optional()
    })
    .strict();

const queryProposalsSchema = z
    .object({
        page: z.coerce.number().int().min(1).default(1).optional(),
        limit: z.coerce.number().int().min(1).max(50).default(10).optional(),
        status: z.enum(PROPOSAL_STATUSES).optional()
    })
    .strict();

const queryProposalsRequestSchema = z.object({
    query: queryProposalsSchema
});

module.exports = {
    createProposalSchema,
    updateProposalSchema,
    withdrawProposalSchema,
    rejectProposalSchema,
    queryProposalsSchema,
    queryProposalsRequestSchema
};

