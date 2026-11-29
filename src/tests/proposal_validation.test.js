const { describe, it } = require("node:test");
const assert = require("node:assert");
const {
    createProposalSchema,
    updateProposalSchema,
    withdrawProposalSchema,
    rejectProposalSchema,
    queryProposalsSchema,
    queryProposalsRequestSchema
} = require("../validation/proposal.validate");

describe("Module 3 — Proposal Validation Unit Tests", () => {
    describe("createProposalSchema", () => {
        it("1. accepts a fully valid proposal payload", () => {
            const payload = {
                price: 1500,
                estimatedDays: 14,
                coverLetter: "I have 7 years of full-stack Node.js and React experience and can deliver this on time.",
                attachmentUrls: ["https://github.com/engineer/portfolio", "https://example.com/demo.mp4"]
            };

            const parsed = createProposalSchema.parse(payload);
            assert.strictEqual(parsed.price, 1500);
            assert.strictEqual(parsed.estimatedDays, 14);
            assert.strictEqual(parsed.coverLetter, payload.coverLetter);
            assert.strictEqual(parsed.attachmentUrls.length, 2);
        });

        it("2. defaults attachmentUrls to empty array when omitted", () => {
            const payload = {
                price: 500,
                estimatedDays: 7,
                coverLetter: "I am ready to implement this project with robust test coverage."
            };

            const parsed = createProposalSchema.parse(payload);
            assert.deepStrictEqual(parsed.attachmentUrls, []);
        });

        it("3. rejects price below platform minimum ($5)", () => {
            assert.throws(() => {
                createProposalSchema.parse({
                    price: 4.99,
                    estimatedDays: 5,
                    coverLetter: "I have extensive experience and can deliver this project smoothly."
                });
            }, /Proposed price must be at least 5/);
        });

        it("4. rejects price above platform maximum ($1,000,000)", () => {
            assert.throws(() => {
                createProposalSchema.parse({
                    price: 1000001,
                    estimatedDays: 5,
                    coverLetter: "I have extensive experience and can deliver this project smoothly."
                });
            }, /Proposed price cannot exceed 1,000,000/);
        });

        it("5. rejects non-integer or out-of-range estimated delivery days", () => {
            assert.throws(() => {
                createProposalSchema.parse({
                    price: 200,
                    estimatedDays: 3.5,
                    coverLetter: "I have extensive experience and can deliver this project smoothly."
                });
            }, /Estimated delivery days must be an integer/);

            assert.throws(() => {
                createProposalSchema.parse({
                    price: 200,
                    estimatedDays: 0,
                    coverLetter: "I have extensive experience and can deliver this project smoothly."
                });
            }, /Estimated delivery must be at least 1 day/);

            assert.throws(() => {
                createProposalSchema.parse({
                    price: 200,
                    estimatedDays: 366,
                    coverLetter: "I have extensive experience and can deliver this project smoothly."
                });
            }, /Estimated delivery cannot exceed 365 days/);
        });

        it("6. rejects cover letters shorter than 20 characters or longer than 3000 characters", () => {
            assert.throws(() => {
                createProposalSchema.parse({
                    price: 200,
                    estimatedDays: 5,
                    coverLetter: "Too short"
                });
            }, /Cover letter must be at least 20 characters/);

            assert.throws(() => {
                createProposalSchema.parse({
                    price: 200,
                    estimatedDays: 5,
                    coverLetter: "A".repeat(3001)
                });
            }, /Cover letter must not exceed 3000 characters/);
        });

        it("7. rejects unsafe or non-http/https attachment URLs", () => {
            assert.throws(() => {
                createProposalSchema.parse({
                    price: 200,
                    estimatedDays: 5,
                    coverLetter: "I have extensive experience and can deliver this project smoothly.",
                    attachmentUrls: ["ftp://files.example.com/spec.pdf"]
                });
            }, /Attachment URL must use http or https protocol/);

            assert.throws(() => {
                createProposalSchema.parse({
                    price: 200,
                    estimatedDays: 5,
                    coverLetter: "I have extensive experience and can deliver this project smoothly.",
                    attachmentUrls: ["not-a-url"]
                });
            }, /Invalid URL format/);

            assert.throws(() => {
                createProposalSchema.parse({
                    price: 200,
                    estimatedDays: 5,
                    coverLetter: "I have extensive experience and can deliver this project smoothly.",
                    attachmentUrls: ["javascript:alert(1)"]
                });
            }, /Attachment URL must use http or https protocol/);
        });

        it("8. rejects more than 5 attachment URLs", () => {
            assert.throws(() => {
                createProposalSchema.parse({
                    price: 200,
                    estimatedDays: 5,
                    coverLetter: "I have extensive experience and can deliver this project smoothly.",
                    attachmentUrls: [
                        "https://example.com/1",
                        "https://example.com/2",
                        "https://example.com/3",
                        "https://example.com/4",
                        "https://example.com/5",
                        "https://example.com/6"
                    ]
                });
            }, /Cannot attach more than 5 external URLs/);
        });

        it("9. rejects unknown fields strictly (e.g. client cannot inject projectId or currency)", () => {
            assert.throws(() => {
                createProposalSchema.parse({
                    price: 200,
                    estimatedDays: 5,
                    coverLetter: "I have extensive experience and can deliver this project smoothly.",
                    currency: "EUR",
                    status: "accepted"
                });
            }, /unrecognized_keys/);
        });
    });

    describe("updateProposalSchema", () => {
        it("10. accepts valid partial update", () => {
            const parsed = updateProposalSchema.parse({
                price: 1800,
                estimatedDays: 10
            });
            assert.strictEqual(parsed.price, 1800);
            assert.strictEqual(parsed.estimatedDays, 10);
            assert.strictEqual(parsed.coverLetter, undefined);
        });

        it("11. rejects empty update payload", () => {
            assert.throws(() => {
                updateProposalSchema.parse({});
            }, /At least one field must be provided for update/);
        });

        it("12. rejects unknown fields on update", () => {
            assert.throws(() => {
                updateProposalSchema.parse({
                    price: 100,
                    status: "accepted"
                });
            }, /unrecognized_keys/);
        });
    });

    describe("withdrawProposalSchema & rejectProposalSchema", () => {
        it("13. accepts valid withdrawal reason or empty object", () => {
            const withReason = withdrawProposalSchema.parse({ reason: "Scheduling conflict" });
            assert.strictEqual(withReason.reason, "Scheduling conflict");

            const withoutReason = withdrawProposalSchema.parse({});
            assert.strictEqual(withoutReason.reason, undefined);
        });

        it("14. rejects withdrawal reason exceeding 500 characters", () => {
            assert.throws(() => {
                withdrawProposalSchema.parse({ reason: "X".repeat(501) });
            }, /Withdrawal reason must not exceed 500 characters/);
        });

        it("15. accepts valid rejection reason or empty object", () => {
            const withReason = rejectProposalSchema.parse({ reason: "Budget too high" });
            assert.strictEqual(withReason.reason, "Budget too high");

            const withoutReason = rejectProposalSchema.parse({});
            assert.strictEqual(withoutReason.reason, undefined);
        });

        it("16. rejects rejection reason exceeding 500 characters", () => {
            assert.throws(() => {
                rejectProposalSchema.parse({ reason: "Y".repeat(501) });
            }, /Rejection reason must not exceed 500 characters/);
        });
    });

    describe("queryProposalsSchema & queryProposalsRequestSchema", () => {
        it("17. parses and coerces query parameters with valid defaults", () => {
            const parsed = queryProposalsSchema.parse({
                page: "2",
                limit: "25",
                status: "pending"
            });
            assert.strictEqual(parsed.page, 2);
            assert.strictEqual(parsed.limit, 25);
            assert.strictEqual(parsed.status, "pending");
        });

        it("18. rejects invalid status enum value", () => {
            assert.throws(() => {
                queryProposalsSchema.parse({ status: "invalid_status" });
            }, /Invalid enum value/);
        });

        it("19. validates query wrapper in queryProposalsRequestSchema", () => {
            const req = queryProposalsRequestSchema.parse({
                query: { page: "1", limit: "10" }
            });
            assert.strictEqual(req.query.page, 1);
            assert.strictEqual(req.query.limit, 10);
        });
    });
});
