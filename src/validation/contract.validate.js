const { z } = require("zod");
const { CONTRACT_STATUSES } = require("../models/Contract");

// Helper to strictly validate external URLs (HTTP and HTTPS only, max 2048 chars)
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

const submitDeliverableSchema = z
    .object({
        notes: z
            .string({ required_error: "Deliverable notes are required" })
            .trim()
            .min(10, "Deliverable notes must be at least 10 characters")
            .max(3000, "Deliverable notes must not exceed 3000 characters"),
        attachmentUrls: z
            .array(safeExternalUrl)
            .max(5, "Cannot attach more than 5 external URLs")
            .default([])
    })
    .strict();

const requestRevisionSchema = z
    .object({
        feedback: z
            .string({ required_error: "Revision feedback is required" })
            .trim()
            .min(10, "Revision feedback must be at least 10 characters")
            .max(1000, "Revision feedback must not exceed 1000 characters")
    })
    .strict();

const queryContractsSchema = z
    .object({
        page: z.coerce.number().int().min(1).default(1),
        limit: z.coerce.number().int().min(1).max(50).default(10),
        status: z.enum(CONTRACT_STATUSES).optional()
    })
    .strict();

const queryContractsRequestSchema = z
    .object({
        query: queryContractsSchema
    })
    .passthrough();

module.exports = {
    safeExternalUrl,
    submitDeliverableSchema,
    requestRevisionSchema,
    queryContractsSchema,
    queryContractsRequestSchema
};
