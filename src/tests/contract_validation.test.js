const { describe, it } = require("node:test");
const assert = require("node:assert");
const {
    submitDeliverableSchema,
    requestRevisionSchema,
    queryContractsSchema
} = require("../validation/contract.validate");

describe("Module 4 — Contract Validation Unit Tests", () => {
    describe("submitDeliverableSchema", () => {
        it("1. accepts valid deliverable payload with notes and attachments", () => {
            const payload = {
                notes: "Completed all frontend components and deployed the demo.",
                attachmentUrls: [
                    "https://github.com/example/repo",
                    "https://demo.example.com"
                ]
            };
            const parsed = submitDeliverableSchema.parse(payload);
            assert.strictEqual(parsed.notes, payload.notes);
            assert.strictEqual(parsed.attachmentUrls.length, 2);
        });

        it("2. defaults attachmentUrls to empty array when omitted", () => {
            const parsed = submitDeliverableSchema.parse({
                notes: "Deliverable submitted with zero external links attached."
            });
            assert.deepStrictEqual(parsed.attachmentUrls, []);
        });

        it("3. rejects notes shorter than 10 characters", () => {
            assert.throws(
                () => submitDeliverableSchema.parse({ notes: "Too short" }),
                (err) => err.errors.some((e) => e.path.includes("notes"))
            );
        });

        it("4. rejects notes exceeding 3000 characters", () => {
            assert.throws(
                () => submitDeliverableSchema.parse({ notes: "a".repeat(3001) }),
                (err) => err.errors.some((e) => e.path.includes("notes"))
            );
        });

        it("5. rejects non-http/https attachment URLs", () => {
            assert.throws(
                () =>
                    submitDeliverableSchema.parse({
                        notes: "Valid deliverable notes describing the work done.",
                        attachmentUrls: ["javascript:alert(1)"]
                    }),
                (err) => err.errors.some((e) => e.path.includes("attachmentUrls"))
            );
        });

        it("6. rejects more than 5 attachment URLs", () => {
            assert.throws(
                () =>
                    submitDeliverableSchema.parse({
                        notes: "Valid deliverable notes describing the work done.",
                        attachmentUrls: [
                            "https://example.com/1",
                            "https://example.com/2",
                            "https://example.com/3",
                            "https://example.com/4",
                            "https://example.com/5",
                            "https://example.com/6"
                        ]
                    }),
                (err) => err.errors.some((e) => e.path.includes("attachmentUrls"))
            );
        });

        it("7. rejects unknown fields strictly", () => {
            assert.throws(
                () =>
                    submitDeliverableSchema.parse({
                        notes: "Valid deliverable notes describing work.",
                        extraField: "hacker"
                    }),
                (err) => err.errors.some((e) => e.code === "unrecognized_keys")
            );
        });
    });

    describe("requestRevisionSchema", () => {
        it("8. accepts valid revision feedback", () => {
            const parsed = requestRevisionSchema.parse({
                feedback: "Please fix the mobile layout responsiveness on the navigation bar."
            });
            assert.strictEqual(
                parsed.feedback,
                "Please fix the mobile layout responsiveness on the navigation bar."
            );
        });

        it("9. rejects feedback shorter than 10 characters", () => {
            assert.throws(
                () => requestRevisionSchema.parse({ feedback: "Fix this" }),
                (err) => err.errors.some((e) => e.path.includes("feedback"))
            );
        });

        it("10. rejects feedback exceeding 1000 characters", () => {
            assert.throws(
                () => requestRevisionSchema.parse({ feedback: "a".repeat(1001) }),
                (err) => err.errors.some((e) => e.path.includes("feedback"))
            );
        });

        it("11. rejects unknown fields strictly", () => {
            assert.throws(
                () =>
                    requestRevisionSchema.parse({
                        feedback: "Please fix the responsiveness on mobile.",
                        injected: true
                    }),
                (err) => err.errors.some((e) => e.code === "unrecognized_keys")
            );
        });
    });

    describe("queryContractsSchema", () => {
        it("12. parses pagination defaults correctly", () => {
            const parsed = queryContractsSchema.parse({});
            assert.strictEqual(parsed.page, 1);
            assert.strictEqual(parsed.limit, 10);
            assert.strictEqual(parsed.status, undefined);
        });

        it("13. accepts valid contract status filter", () => {
            const parsed = queryContractsSchema.parse({ status: "active", page: "2", limit: "25" });
            assert.strictEqual(parsed.status, "active");
            assert.strictEqual(parsed.page, 2);
            assert.strictEqual(parsed.limit, 25);
        });

        it("14. rejects invalid contract status enum", () => {
            assert.throws(
                () => queryContractsSchema.parse({ status: "invalid_status" }),
                (err) => err.errors.some((e) => e.path.includes("status"))
            );
        });
    });
});
