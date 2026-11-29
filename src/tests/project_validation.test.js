const { describe, it } = require("node:test");
const assert = require("node:assert");
const {
    createProjectSchema,
    updateProjectSchema,
    cancelProjectSchema,
    moderateProjectSchema,
    queryProjectsSchema,
    queryMyProjectsSchema
} = require("../validation/project.validate");

describe("Module 2 — Project Validation Unit Tests", () => {
    it("1. accepts valid project creation payload and deduplicates skills", () => {
        const payload = {
            title: "Full-Stack Node.js & React Platform",
            description: "We are building an enterprise-grade freelance platform and require an experienced developer.",
            category: "Web Development",
            skills: ["Node.js", "React", "MongoDB", "Node.js", "TypeScript"],
            budget: {
                type: "fixed",
                min: 1500,
                max: 3000,
                currency: "USD"
            },
            duration: "1_to_3_months",
            experienceLevel: "expert",
            visibility: "public",
            attachmentUrls: ["https://example.com/spec.pdf", "https://github.com/project/brief"]
        };

        const parsed = createProjectSchema.parse(payload);
        assert.strictEqual(parsed.title, payload.title);
        assert.strictEqual(parsed.skills.length, 4, "Duplicate 'Node.js' must be deduplicated");
        assert.deepStrictEqual(parsed.skills, ["Node.js", "React", "MongoDB", "TypeScript"]);
        assert.strictEqual(parsed.budget.min, 1500);
        assert.strictEqual(parsed.budget.max, 3000);
        assert.strictEqual(parsed.status, "draft");
    });

    it("2. rejects title shorter than 5 characters or longer than 120 characters", () => {
        assert.throws(() => {
            createProjectSchema.parse({
                title: "Fix",
                description: "This is a valid length description with more than twenty characters.",
                category: "Web Development",
                skills: ["React"],
                budget: { type: "fixed", min: 50, max: 100 }
            });
        }, /Title must be at least 5 characters/);

        assert.throws(() => {
            createProjectSchema.parse({
                title: "A".repeat(121),
                description: "This is a valid length description with more than twenty characters.",
                category: "Web Development",
                skills: ["React"],
                budget: { type: "fixed", min: 50, max: 100 }
            });
        }, /Title must not exceed 120 characters/);
    });

    it("3. rejects description shorter than 20 characters or longer than 5000 characters", () => {
        assert.throws(() => {
            createProjectSchema.parse({
                title: "Valid Project Title",
                description: "Too short",
                category: "Web Development",
                skills: ["React"],
                budget: { type: "fixed", min: 50, max: 100 }
            });
        }, /Description must be at least 20 characters/);

        assert.throws(() => {
            createProjectSchema.parse({
                title: "Valid Project Title",
                description: "A".repeat(5001),
                category: "Web Development",
                skills: ["React"],
                budget: { type: "fixed", min: 50, max: 100 }
            });
        }, /Description must not exceed 5000 characters/);
    });

    it("4. rejects invalid category", () => {
        assert.throws(() => {
            createProjectSchema.parse({
                title: "Valid Project Title",
                description: "This is a valid length description with more than twenty characters.",
                category: "Cooking & Baking",
                skills: ["React"],
                budget: { type: "fixed", min: 50, max: 100 }
            });
        }, /Invalid project category/);
    });

    it("5. rejects empty skills array or exceeding 20 skills", () => {
        assert.throws(() => {
            createProjectSchema.parse({
                title: "Valid Project Title",
                description: "This is a valid length description with more than twenty characters.",
                category: "Web Development",
                skills: [],
                budget: { type: "fixed", min: 50, max: 100 }
            });
        }, /At least one skill is required/);

        const twentyOneSkills = Array.from({ length: 21 }, (_, i) => `Skill${i}`);
        assert.throws(() => {
            createProjectSchema.parse({
                title: "Valid Project Title",
                description: "This is a valid length description with more than twenty characters.",
                category: "Web Development",
                skills: twentyOneSkills,
                budget: { type: "fixed", min: 50, max: 100 }
            });
        }, /Cannot specify more than 20 skills/);
    });

    it("6. budget validation enforces max >= min and numeric limits", () => {
        // max < min
        assert.throws(() => {
            createProjectSchema.parse({
                title: "Valid Project Title",
                description: "This is a valid length description with more than twenty characters.",
                category: "Web Development",
                skills: ["React"],
                budget: { type: "fixed", min: 500, max: 100 }
            });
        }, /Maximum budget must be greater than or equal to minimum budget/);

        // min below minimum threshold
        assert.throws(() => {
            createProjectSchema.parse({
                title: "Valid Project Title",
                description: "This is a valid length description with more than twenty characters.",
                category: "Web Development",
                skills: ["React"],
                budget: { type: "fixed", min: 2, max: 100 }
            });
        }, /Minimum budget must be at least 5/);
    });

    it("7. validates external attachment URLs and rejects unsafe protocols", () => {
        // javascript: protocol
        assert.throws(() => {
            createProjectSchema.parse({
                title: "Valid Project Title",
                description: "This is a valid length description with more than twenty characters.",
                category: "Web Development",
                skills: ["React"],
                budget: { type: "fixed", min: 50, max: 100 },
                attachmentUrls: ["javascript:alert(1)"]
            });
        }, /Invalid URL format|Attachment URL must use http or https protocol/);

        // file: protocol
        assert.throws(() => {
            createProjectSchema.parse({
                title: "Valid Project Title",
                description: "This is a valid length description with more than twenty characters.",
                category: "Web Development",
                skills: ["React"],
                budget: { type: "fixed", min: 50, max: 100 },
                attachmentUrls: ["file:///etc/passwd"]
            });
        }, /Attachment URL must use http or https protocol/);

        // more than 5 attachments
        assert.throws(() => {
            createProjectSchema.parse({
                title: "Valid Project Title",
                description: "This is a valid length description with more than twenty characters.",
                category: "Web Development",
                skills: ["React"],
                budget: { type: "fixed", min: 50, max: 100 },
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

    it("8. query validation parses safe filters and rejects maxBudget < minBudget", () => {
        const validQuery = {
            page: "2",
            limit: "25",
            category: "DevOps & Cloud",
            budgetType: "hourly",
            minBudget: "30",
            maxBudget: "100",
            sortBy: "budget_desc"
        };

        const parsed = queryProjectsSchema.parse(validQuery);
        assert.strictEqual(parsed.page, 2);
        assert.strictEqual(parsed.limit, 25);
        assert.strictEqual(parsed.minBudget, 30);
        assert.strictEqual(parsed.maxBudget, 100);

        // Invalid: maxBudget < minBudget
        assert.throws(() => {
            queryProjectsSchema.parse({
                minBudget: "500",
                maxBudget: "100"
            });
        }, /maxBudget must be greater than or equal to minBudget/);
    });

    it("9. moderateProjectSchema validates action and requires reason", () => {
        assert.throws(() => {
            moderateProjectSchema.parse({
                action: "delete",
                reason: "Valid reason"
            });
        }, /Action must be either cancel or reopen/);

        assert.throws(() => {
            moderateProjectSchema.parse({
                action: "cancel",
                reason: "bad"
            });
        }, /Reason must be at least 5 characters/);

        const valid = moderateProjectSchema.parse({
            action: "cancel",
            reason: "Violation of platform guidelines"
        });
        assert.strictEqual(valid.action, "cancel");
    });

    it("10. cancelProjectSchema validates cancellation reason length bounds", () => {
        assert.throws(() => {
            cancelProjectSchema.parse({
                reason: "A".repeat(501)
            });
        }, /Cancellation reason must not exceed 500 characters/);

        const valid = cancelProjectSchema.parse({
            reason: "Client no longer requires services"
        });
        assert.strictEqual(valid.reason, "Client no longer requires services");
    });

    it("11. queryMyProjectsSchema strictly bounds pagination and status filter", () => {
        const valid = queryMyProjectsSchema.parse({ page: "1", limit: "20", status: "draft" });
        assert.strictEqual(valid.page, 1);
        assert.strictEqual(valid.limit, 20);
        assert.strictEqual(valid.status, "draft");

        // Limit exceeding 50
        assert.throws(() => {
            queryMyProjectsSchema.parse({ limit: "51" });
        });

        // Unknown status
        assert.throws(() => {
            queryMyProjectsSchema.parse({ status: "invalid_status" });
        });

        // Unknown fields rejected via .strict()
        assert.throws(() => {
            queryMyProjectsSchema.parse({ foo: "bar" });
        });
    });

    it("12. queryProjectsSchema validates currency and rejects operator injection parameters", () => {
        const valid = queryProjectsSchema.parse({ currency: "USD", minBudget: "100" });
        assert.strictEqual(valid.currency, "USD");
        assert.strictEqual(valid.minBudget, 100);

        // Unknown currency
        assert.throws(() => {
            queryProjectsSchema.parse({ currency: "BITCOIN" });
        });

        // Strict rejection of MongoDB operator fields (e.g. $where, $gt)
        assert.throws(() => {
            queryProjectsSchema.parse({ "$where": "sleep(5000)" });
        });
    });
});

