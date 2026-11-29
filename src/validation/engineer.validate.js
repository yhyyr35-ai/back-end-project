const { z } = require("zod");

const updateEngineerProfileSchema = z
    .object({
        bio: z.string().max(2000, "Bio must not exceed 2000 characters").optional(),
        skills: z.array(z.string().trim().min(1).max(50)).max(30).optional(),
        hourlyRate: z.number().min(0).max(10000).nullable().optional()
    })
    .strict()
    .refine((data) => Object.keys(data).length > 0, {
        message: "At least one field must be provided for update"
    });

const updateVerificationSchema = z
    .object({
        status: z.enum(["verified", "rejected"], {
            errorMap: () => ({ message: "Verification status must be either verified or rejected" })
        }),
        rejectionReason: z.string().max(500).optional()
    })
    .strict()
    .refine((data) => {
        if (data.status === "rejected" && (!data.rejectionReason || data.rejectionReason.trim().length === 0)) {
            return false;
        }
        return true;
    }, {
        message: "Rejection reason is required when rejecting verification",
        path: ["rejectionReason"]
    });

module.exports = {
    updateEngineerProfileSchema,
    updateVerificationSchema
};

