const { describe, it, before, after } = require("node:test");
const assert = require("node:assert");
const crypto = require("node:crypto");
const mongoose = require("mongoose");
const { HttpTestClient } = require("./http_helpers");
const User = require("../models/User");
const EngineerProfile = require("../models/EngineerProfile");
const { Project } = require("../models/Project");
const { Proposal } = require("../models/Proposal");
const AuditLog = require("../models/AuditLog");
const jwtService = require("../utils/jwtService");
const hashService = require("../utils/hashService");

describe("HTTP Integration Test Suite — Projects Lifecycle & Management", () => {
    let client;
    const testTimestamp = Date.now();

    // User identities
    let adminUser = null;
    let client1User = null;
    let client2User = null;
    let verifiedEngineerUser = null;
    let unverifiedEngineerUser = null;

    let adminToken = null;
    let client1Token = null;
    let client2Token = null;
    let verifiedEngineerToken = null;
    let unverifiedEngineerToken = null;

    function generateAccessToken(user) {
        return jwtService.signAccessToken({
            sub: user._id.toString(),
            role: user.role,
            v: user.tokenVersion,
            sid: new mongoose.Types.ObjectId().toString()
        });
    }

    before(async () => {
        if (mongoose.connection.readyState !== 1) {
            await mongoose.connect(
                process.env.MONGODB_URL || "mongodb://127.0.0.1:27018/test_freelance_db?directConnection=true"
            );
        }

        client = new HttpTestClient();
        await client.start();

        const hashedPassword = await hashService.hash("TestPass123!");

        // 1. Admin
        adminUser = await User.create({
            name: "Project Admin",
            email: `admin.proj.${testTimestamp}@example.com`,
            password: hashedPassword,
            role: "Admin",
            status: "active",
            tokenVersion: 0,
            sessionSequence: 0
        });
        adminToken = generateAccessToken(adminUser);

        // 2. Client 1 (Primary Owner)
        client1User = await User.create({
            name: "Primary Project Client",
            email: `client1.proj.${testTimestamp}@example.com`,
            password: hashedPassword,
            role: "Client",
            status: "active",
            tokenVersion: 0,
            sessionSequence: 0
        });
        client1Token = generateAccessToken(client1User);

        // 3. Client 2 (Secondary Client / Non-Owner)
        client2User = await User.create({
            name: "Secondary Project Client",
            email: `client2.proj.${testTimestamp}@example.com`,
            password: hashedPassword,
            role: "Client",
            status: "active",
            tokenVersion: 0,
            sessionSequence: 0
        });
        client2Token = generateAccessToken(client2User);

        // 4. Verified Engineer
        verifiedEngineerUser = await User.create({
            name: "Verified Engineer",
            email: `eng.verified.${testTimestamp}@example.com`,
            password: hashedPassword,
            role: "Engineer",
            status: "active",
            tokenVersion: 0,
            sessionSequence: 0
        });
        await EngineerProfile.create({
            userId: verifiedEngineerUser._id,
            bio: "Expert Full Stack Architect with 10+ years experience",
            skills: ["Node.js", "TypeScript", "React", "MongoDB"],
            hourlyRate: 85,
            verificationStatus: "verified"
        });
        verifiedEngineerToken = generateAccessToken(verifiedEngineerUser);

        // 5. Unverified Engineer
        unverifiedEngineerUser = await User.create({
            name: "Unverified Engineer",
            email: `eng.unverified.${testTimestamp}@example.com`,
            password: hashedPassword,
            role: "Engineer",
            status: "active",
            tokenVersion: 0,
            sessionSequence: 0
        });
        await EngineerProfile.create({
            userId: unverifiedEngineerUser._id,
            bio: "Junior Developer looking for projects",
            skills: ["JavaScript", "HTML"],
            hourlyRate: 30,
            verificationStatus: "unverified"
        });
        unverifiedEngineerToken = generateAccessToken(unverifiedEngineerUser);
    });

    after(async () => {
        if (client) {
            await client.stop();
        }

        const userIds = [
            adminUser?._id,
            client1User?._id,
            client2User?._id,
            verifiedEngineerUser?._id,
            unverifiedEngineerUser?._id
        ].filter(Boolean);

        await Proposal.deleteMany({
            $or: [
                { engineerId: { $in: userIds } },
                { projectId: { $in: await Project.find({ ownerId: { $in: userIds } }).distinct("_id") } }
            ]
        });
        await Project.deleteMany({ ownerId: { $in: userIds } });
        await EngineerProfile.deleteMany({ userId: { $in: userIds } });
        await AuditLog.deleteMany({
            $or: [{ actorId: { $in: userIds } }, { targetUserId: { $in: userIds } }]
        });
        await User.deleteMany({ _id: { $in: userIds } });

        await mongoose.connection.close();
    });

    // Helper for valid default project payload
    function getValidProjectPayload(overrides = {}) {
        return {
            title: `Enterprise Full Stack Portal ${Date.now()}`,
            description: "A comprehensive enterprise portal built with Node.js and React with high availability.",
            category: "Web Development",
            skills: ["Node.js", "React", "MongoDB"],
            budget: {
                type: "fixed",
                min: 500,
                max: 1500,
                currency: "USD"
            },
            duration: "1_to_3_months",
            experienceLevel: "intermediate",
            visibility: "public",
            ...overrides
        };
    }

    // =========================================================================
    // SECTION A: Project Creation and Validation
    // =========================================================================
    describe("Section A: Project Creation and Validation", () => {
        let createdDraftProject = null;

        it("1. POST /api/v1/projects creates a draft project by default (HTTP 201)", async () => {
            const payload = getValidProjectPayload();
            const res = await client.post("/projects", payload, { token: client1Token });

            assert.strictEqual(res.status, 201);
            assert.strictEqual(res.body.success, true);
            assert.strictEqual(res.body.message, "Project created successfully");

            const proj = res.body.data.project;
            assert.ok(proj._id);
            assert.strictEqual(proj.title, payload.title);
            assert.strictEqual(proj.status, "draft");
            assert.strictEqual(proj.visibility, "public");
            assert.strictEqual(proj.proposalsCount, 0);
            assert.strictEqual(proj.publishedAt, null);
            assert.strictEqual(proj.ownerId, client1User._id.toString());

            createdDraftProject = proj;
        });

        it("2. POST /api/v1/projects can create directly in open status (HTTP 201)", async () => {
            const payload = getValidProjectPayload({
                title: `Open Production Project ${Date.now()}`,
                status: "open"
            });
            const res = await client.post("/projects", payload, { token: client1Token });

            assert.strictEqual(res.status, 201);
            assert.strictEqual(res.body.success, true);
            const proj = res.body.data.project;
            assert.strictEqual(proj.status, "open");
            assert.ok(proj.publishedAt);
            assert.strictEqual(new Date(proj.publishedAt) instanceof Date, true);
        });

        it("3. Database persistence verification for created project", async () => {
            assert.ok(createdDraftProject);
            const dbDoc = await Project.findById(createdDraftProject._id);
            assert.ok(dbDoc);
            assert.strictEqual(dbDoc.ownerId.toString(), client1User._id.toString());
            assert.strictEqual(dbDoc.title, createdDraftProject.title);
            assert.strictEqual(dbDoc.category, "Web Development");
            assert.strictEqual(dbDoc.status, "draft");
            assert.strictEqual(dbDoc.budget.min, 500);
            assert.strictEqual(dbDoc.budget.max, 1500);
            assert.strictEqual(dbDoc.budget.currency, "USD");
            assert.deepStrictEqual(dbDoc.skills, ["Node.js", "React", "MongoDB"]);
        });

        it("4. Audit log verification for project creation", async () => {
            assert.ok(createdDraftProject);
            const log = await AuditLog.findOne({
                action: "project.created",
                "metadata.projectId": new mongoose.Types.ObjectId(createdDraftProject._id)
            });
            assert.ok(log);
            assert.strictEqual(log.actorId.toString(), client1User._id.toString());
            assert.strictEqual(log.targetUserId.toString(), client1User._id.toString());
        });

        it("5. POST /api/v1/projects with Engineer token is rejected (HTTP 403 FORBIDDEN)", async () => {
            const res = await client.post("/projects", getValidProjectPayload(), { token: verifiedEngineerToken });
            assert.strictEqual(res.status, 403);
            assert.strictEqual(res.body.success, false);
            assert.ok(res.body.message.includes("Forbidden"));
        });

        it("6. POST /api/v1/projects unauthenticated is rejected (HTTP 401 UNAUTHORIZED)", async () => {
            const res = await client.post("/projects", getValidProjectPayload());
            assert.strictEqual(res.status, 401);
            assert.strictEqual(res.body.success, false);
            assert.strictEqual(res.body.code, "UNAUTHORIZED");
        });

        it("7. POST /api/v1/projects with Admin token is rejected (HTTP 403 FORBIDDEN)", async () => {
            const res = await client.post("/projects", getValidProjectPayload(), { token: adminToken });
            assert.strictEqual(res.status, 403);
            assert.strictEqual(res.body.success, false);
            assert.ok(res.body.message.includes("Forbidden"));
        });

        it("8. Validation: Title shorter than 5 characters returns HTTP 400", async () => {
            const payload = getValidProjectPayload({ title: "Hi" });
            const res = await client.post("/projects", payload, { token: client1Token });
            assert.strictEqual(res.status, 400);
            assert.strictEqual(res.body.success, false);
        });

        it("9. Validation: Title longer than 120 characters returns HTTP 400", async () => {
            const payload = getValidProjectPayload({ title: "A".repeat(125) });
            const res = await client.post("/projects", payload, { token: client1Token });
            assert.strictEqual(res.status, 400);
            assert.strictEqual(res.body.success, false);
        });

        it("10. Validation: Description shorter than 20 characters returns HTTP 400", async () => {
            const payload = getValidProjectPayload({ description: "Too short" });
            const res = await client.post("/projects", payload, { token: client1Token });
            assert.strictEqual(res.status, 400);
            assert.strictEqual(res.body.success, false);
        });

        it("11. Validation: Invalid category returns HTTP 400", async () => {
            const payload = getValidProjectPayload({ category: "NonExistentCategory" });
            const res = await client.post("/projects", payload, { token: client1Token });
            assert.strictEqual(res.status, 400);
            assert.strictEqual(res.body.success, false);
        });

        it("12. Validation: Empty skills array returns HTTP 400", async () => {
            const payload = getValidProjectPayload({ skills: [] });
            const res = await client.post("/projects", payload, { token: client1Token });
            assert.strictEqual(res.status, 400);
            assert.strictEqual(res.body.success, false);
        });

        it("13. Validation: More than 20 skills returns HTTP 400", async () => {
            const skills = Array.from({ length: 22 }, (_, i) => `Skill${i}`);
            const payload = getValidProjectPayload({ skills });
            const res = await client.post("/projects", payload, { token: client1Token });
            assert.strictEqual(res.status, 400);
            assert.strictEqual(res.body.success, false);
        });

        it("14. Validation: Budget minimum less than 5 returns HTTP 400", async () => {
            const payload = getValidProjectPayload({
                budget: { type: "fixed", min: 3, max: 100, currency: "USD" }
            });
            const res = await client.post("/projects", payload, { token: client1Token });
            assert.strictEqual(res.status, 400);
            assert.strictEqual(res.body.success, false);
        });

        it("15. Validation: Budget maximum less than minimum returns HTTP 400", async () => {
            const payload = getValidProjectPayload({
                budget: { type: "fixed", min: 500, max: 200, currency: "USD" }
            });
            const res = await client.post("/projects", payload, { token: client1Token });
            assert.strictEqual(res.status, 400);
            assert.strictEqual(res.body.success, false);
        });

        it("16. Validation: Invalid currency returns HTTP 400", async () => {
            const payload = getValidProjectPayload({
                budget: { type: "fixed", min: 100, max: 500, currency: "BITCOIN" }
            });
            const res = await client.post("/projects", payload, { token: client1Token });
            assert.strictEqual(res.status, 400);
            assert.strictEqual(res.body.success, false);
        });

        it("17. Validation: Deadline in the past returns HTTP 400", async () => {
            const pastDate = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
            const payload = getValidProjectPayload({ deadline: pastDate });
            const res = await client.post("/projects", payload, { token: client1Token });
            assert.strictEqual(res.status, 400);
            assert.strictEqual(res.body.success, false);
        });

        it("18. Validation: Strict mode rejects unknown payload properties (HTTP 400)", async () => {
            const payload = getValidProjectPayload({ maliciousField: "attack" });
            const res = await client.post("/projects", payload, { token: client1Token });
            assert.strictEqual(res.status, 400);
            assert.strictEqual(res.body.success, false);
        });
    });

    // =========================================================================
    // SECTION B: Project Discovery and Access
    // =========================================================================
    describe("Section B: Project Discovery and Access", () => {
        let publicOpenProject = null;
        let draftProject = null;
        let privateProject = null;

        before(async () => {
            // Seed a designated set of projects for discovery tests
            const resPublic = await client.post(
                "/projects",
                getValidProjectPayload({
                    title: `Discoverable Open Web Project ${Date.now()}`,
                    category: "Web Development",
                    skills: ["Node.js", "Docker"],
                    budget: { type: "fixed", min: 300, max: 800, currency: "USD" },
                    experienceLevel: "intermediate",
                    status: "open",
                    visibility: "public"
                }),
                { token: client1Token }
            );
            publicOpenProject = resPublic.body.data.project;

            const resDraft = await client.post(
                "/projects",
                getValidProjectPayload({
                    title: `Private Hidden Draft Project ${Date.now()}`,
                    status: "draft",
                    visibility: "public"
                }),
                { token: client1Token }
            );
            draftProject = resDraft.body.data.project;

            const resPrivate = await client.post(
                "/projects",
                getValidProjectPayload({
                    title: `Private Visibility Open Project ${Date.now()}`,
                    status: "open",
                    visibility: "private"
                }),
                { token: client1Token }
            );
            privateProject = resPrivate.body.data.project;
        });

        it("19. GET /api/v1/projects returns HTTP 200 with data array and pagination", async () => {
            const res = await client.get("/projects");
            assert.strictEqual(res.status, 200);
            assert.strictEqual(res.body.success, true);
            assert.ok(Array.isArray(res.body.data));
            assert.ok(res.body.pagination);
            assert.strictEqual(typeof res.body.pagination.total, "number");
            assert.strictEqual(typeof res.body.pagination.pages, "number");
            assert.strictEqual(typeof res.body.pagination.page, "number");
        });

        it("20. GET /api/v1/projects excludes draft and private projects from discovery", async () => {
            const res = await client.get("/projects");
            assert.strictEqual(res.status, 200);
            const items = res.body.data;

            const draftFound = items.find((p) => p._id === draftProject._id);
            assert.strictEqual(draftFound, undefined, "Draft project must not appear in public discovery");

            const privateFound = items.find((p) => p._id === privateProject._id);
            assert.strictEqual(privateFound, undefined, "Private project must not appear in public discovery");

            const publicFound = items.find((p) => p._id === publicOpenProject._id);
            assert.ok(publicFound, "Public open project must appear in public discovery");
        });

        it("21. GET /api/v1/projects?category=Web Development filters correctly", async () => {
            const res = await client.get(`/projects?category=${encodeURIComponent("Web Development")}`);
            assert.strictEqual(res.status, 200);
            assert.ok(Array.isArray(res.body.data));
            for (const item of res.body.data) {
                assert.strictEqual(item.category, "Web Development");
            }
        });

        it("22. GET /api/v1/projects?skill=Docker filters correctly", async () => {
            const res = await client.get("/projects?skill=Docker");
            assert.strictEqual(res.status, 200);
            assert.ok(Array.isArray(res.body.data));
            for (const item of res.body.data) {
                assert.ok(item.skills.includes("Docker"));
            }
        });

        it("23. GET /api/v1/projects?experienceLevel=intermediate filters correctly", async () => {
            const res = await client.get("/projects?experienceLevel=intermediate");
            assert.strictEqual(res.status, 200);
            assert.ok(Array.isArray(res.body.data));
            for (const item of res.body.data) {
                assert.strictEqual(item.experienceLevel, "intermediate");
            }
        });

        it("24. GET /api/v1/projects?budgetType=fixed filters correctly", async () => {
            const res = await client.get("/projects?budgetType=fixed");
            assert.strictEqual(res.status, 200);
            assert.ok(Array.isArray(res.body.data));
            for (const item of res.body.data) {
                assert.strictEqual(item.budget.type, "fixed");
            }
        });

        it("25. GET /api/v1/projects?search=... performs case-insensitive title search", async () => {
            const searchKeyword = "Discoverable";
            const res = await client.get(`/projects?search=${searchKeyword}`);
            assert.strictEqual(res.status, 200);
            assert.ok(Array.isArray(res.body.data));
            assert.ok(res.body.data.length >= 1);
            for (const item of res.body.data) {
                assert.ok(item.title.toLowerCase().includes(searchKeyword.toLowerCase()));
            }
        });

        it("26. GET /api/v1/projects?page=1&limit=2 paginates correctly", async () => {
            const res = await client.get("/projects?page=1&limit=2");
            assert.strictEqual(res.status, 200);
            assert.ok(res.body.data.length <= 2);
            assert.strictEqual(res.body.pagination.limit, 2);
            assert.strictEqual(res.body.pagination.page, 1);
        });

        it("27. GET /api/v1/projects/my returns authenticated client's projects", async () => {
            const res = await client.get("/projects/my", { token: client1Token });
            assert.strictEqual(res.status, 200);
            assert.strictEqual(res.body.success, true);
            assert.ok(Array.isArray(res.body.data));
            assert.ok(res.body.data.length >= 2);
            for (const item of res.body.data) {
                assert.strictEqual(item.ownerId, client1User._id.toString());
            }
        });

        it("28. GET /api/v1/projects/my?status=draft filters client's projects by status", async () => {
            const res = await client.get("/projects/my?status=draft", { token: client1Token });
            assert.strictEqual(res.status, 200);
            for (const item of res.body.data) {
                assert.strictEqual(item.status, "draft");
                assert.strictEqual(item.ownerId, client1User._id.toString());
            }
        });

        it("29. GET /api/v1/projects/my with Engineer token returns HTTP 403 FORBIDDEN", async () => {
            const res = await client.get("/projects/my", { token: verifiedEngineerToken });
            assert.strictEqual(res.status, 403);
            assert.strictEqual(res.body.success, false);
            assert.ok(res.body.message.includes("Forbidden"));
        });

        it("30. GET /api/v1/projects/my unauthenticated returns HTTP 401 UNAUTHORIZED", async () => {
            const res = await client.get("/projects/my");
            assert.strictEqual(res.status, 401);
            assert.strictEqual(res.body.success, false);
            assert.strictEqual(res.body.code, "UNAUTHORIZED");
        });

        it("31. GET /api/v1/projects/:id for public open project returns HTTP 200 for Guest", async () => {
            const res = await client.get(`/projects/${publicOpenProject._id}`);
            assert.strictEqual(res.status, 200);
            assert.strictEqual(res.body.success, true);
            assert.strictEqual(res.body.data.project._id, publicOpenProject._id);
        });

        it("32. GET /api/v1/projects/:id for public open project returns HTTP 200 for Engineer", async () => {
            const res = await client.get(`/projects/${publicOpenProject._id}`, { token: verifiedEngineerToken });
            assert.strictEqual(res.status, 200);
            assert.strictEqual(res.body.success, true);
            assert.strictEqual(res.body.data.project._id, publicOpenProject._id);
        });

        it("33. GET /api/v1/projects/:id for draft project returns HTTP 200 for Owner", async () => {
            const res = await client.get(`/projects/${draftProject._id}`, { token: client1Token });
            assert.strictEqual(res.status, 200);
            assert.strictEqual(res.body.success, true);
            assert.strictEqual(res.body.data.project._id, draftProject._id);
        });

        it("34. GET /api/v1/projects/:id for draft project returns HTTP 200 for Admin", async () => {
            const res = await client.get(`/projects/${draftProject._id}`, { token: adminToken });
            assert.strictEqual(res.status, 200);
            assert.strictEqual(res.body.success, true);
            assert.strictEqual(res.body.data.project._id, draftProject._id);
        });

        it("35. GET /api/v1/projects/:id for draft project returns HTTP 403 for non-owner Client", async () => {
            const res = await client.get(`/projects/${draftProject._id}`, { token: client2Token });
            assert.strictEqual(res.status, 403);
            assert.strictEqual(res.body.success, false);
            assert.strictEqual(res.body.code, "FORBIDDEN");
        });

        it("36. GET /api/v1/projects/:id for draft project returns HTTP 401 unauthenticated", async () => {
            const res = await client.get(`/projects/${draftProject._id}`);
            assert.strictEqual(res.status, 401);
            assert.strictEqual(res.body.success, false);
            assert.strictEqual(res.body.code, "UNAUTHORIZED");
        });

        it("37. GET /api/v1/projects/:id for non-existent ObjectId returns HTTP 404 PROJECT_NOT_FOUND", async () => {
            const nonExistentId = new mongoose.Types.ObjectId().toString();
            const res = await client.get(`/projects/${nonExistentId}`);
            assert.strictEqual(res.status, 404);
            assert.strictEqual(res.body.success, false);
            assert.strictEqual(res.body.code, "PROJECT_NOT_FOUND");
        });

        it("38. GET /api/v1/projects/:id with invalid ObjectId format returns HTTP 400", async () => {
            const res = await client.get("/projects/invalid-mongo-id-123");
            assert.strictEqual(res.status, 400);
            assert.strictEqual(res.body.success, false);
        });
    });

    // =========================================================================
    // SECTION C: Project Updates and Lifecycle
    // =========================================================================
    describe("Section C: Project Updates and Lifecycle", () => {
        let editableDraft = null;
        let publishTarget = null;
        let immutabilityTarget = null;
        let cancelTarget = null;
        let deleteTarget = null;
        let adminModerateTarget = null;
        let clientCancelledTarget = null;

        before(async () => {
            // 1. Project for updating fields
            const res1 = await client.post(
                "/projects",
                getValidProjectPayload({ title: `Editable Draft Project ${Date.now()}` }),
                { token: client1Token }
            );
            editableDraft = res1.body.data.project;

            // 2. Project for publish flow
            const res2 = await client.post(
                "/projects",
                getValidProjectPayload({ title: `Publish Target Project ${Date.now()}` }),
                { token: client1Token }
            );
            publishTarget = res2.body.data.project;

            // 3. Project for financial immutability verification (starts open)
            const res3 = await client.post(
                "/projects",
                getValidProjectPayload({
                    title: `Immutability Test Project ${Date.now()}`,
                    status: "open",
                    budget: { type: "fixed", min: 400, max: 900, currency: "USD" }
                }),
                { token: client1Token }
            );
            immutabilityTarget = res3.body.data.project;

            // 4. Project for cancellation flow
            const res4 = await client.post(
                "/projects",
                getValidProjectPayload({
                    title: `Cancellation Test Project ${Date.now()}`,
                    status: "open"
                }),
                { token: client1Token }
            );
            cancelTarget = res4.body.data.project;

            // 5. Project for draft deletion flow
            const res5 = await client.post(
                "/projects",
                getValidProjectPayload({ title: `Deletion Test Project ${Date.now()}` }),
                { token: client1Token }
            );
            deleteTarget = res5.body.data.project;

            // 6. Project for Admin moderation
            const res6 = await client.post(
                "/projects",
                getValidProjectPayload({
                    title: `Admin Moderation Target ${Date.now()}`,
                    status: "open"
                }),
                { token: client1Token }
            );
            adminModerateTarget = res6.body.data.project;

            // 7. Project cancelled by client (to verify admin cannot reopen client-cancelled project)
            const res7 = await client.post(
                "/projects",
                getValidProjectPayload({
                    title: `Client Cancelled Project ${Date.now()}`,
                    status: "open"
                }),
                { token: client1Token }
            );
            clientCancelledTarget = res7.body.data.project;
            await client.post(
                `/projects/${clientCancelledTarget._id}/cancel`,
                { reason: "Owner decided to cancel directly" },
                { token: client1Token }
            );
        });

        it("39. PATCH /api/v1/projects/:id owner updates permitted fields on draft project (HTTP 200)", async () => {
            const updatedTitle = `Updated Draft Title ${Date.now()}`;
            const res = await client.patch(
                `/projects/${editableDraft._id}`,
                {
                    title: updatedTitle,
                    description: "Updated description that exceeds the twenty characters requirement.",
                    experienceLevel: "expert"
                },
                { token: client1Token }
            );

            assert.strictEqual(res.status, 200);
            assert.strictEqual(res.body.success, true);
            assert.strictEqual(res.body.data.project.title, updatedTitle);
            assert.strictEqual(res.body.data.project.experienceLevel, "expert");

            // Verify in DB
            const dbDoc = await Project.findById(editableDraft._id);
            assert.strictEqual(dbDoc.title, updatedTitle);
        });

        it("40. PATCH /api/v1/projects/:id non-owner client cannot update project (HTTP 403 FORBIDDEN)", async () => {
            const res = await client.patch(
                `/projects/${editableDraft._id}`,
                { title: "Hijacked Title Attempt" },
                { token: client2Token }
            );
            assert.strictEqual(res.status, 403);
            assert.strictEqual(res.body.success, false);
            assert.strictEqual(res.body.code, "FORBIDDEN");
        });

        it("41. PATCH /api/v1/projects/:id engineer cannot update project (HTTP 403 FORBIDDEN)", async () => {
            const res = await client.patch(
                `/projects/${editableDraft._id}`,
                { title: "Engineer Update Attempt" },
                { token: verifiedEngineerToken }
            );
            assert.strictEqual(res.status, 403);
            assert.strictEqual(res.body.success, false);
            assert.ok(res.body.message.includes("Forbidden"));
        });

        it("42. PATCH /api/v1/projects/:id unauthenticated cannot update project (HTTP 401 UNAUTHORIZED)", async () => {
            const res = await client.patch(`/projects/${editableDraft._id}`, { title: "Guest Update Attempt" });
            assert.strictEqual(res.status, 401);
            assert.strictEqual(res.body.success, false);
            assert.strictEqual(res.body.code, "UNAUTHORIZED");
        });

        it("43. PATCH /api/v1/projects/:id with invalid field values returns HTTP 400", async () => {
            const res = await client.patch(
                `/projects/${editableDraft._id}`,
                { title: "Bad" }, // too short (<5 chars)
                { token: client1Token }
            );
            assert.strictEqual(res.status, 400);
            assert.strictEqual(res.body.success, false);
        });

        it("44. POST /api/v1/projects/:id/publish owner publishes draft project (HTTP 200)", async () => {
            const res = await client.post(`/projects/${publishTarget._id}/publish`, {}, { token: client1Token });
            assert.strictEqual(res.status, 200);
            assert.strictEqual(res.body.success, true);
            assert.strictEqual(res.body.data.project.status, "open");
            assert.ok(res.body.data.project.publishedAt);

            // Audit log check
            const log = await AuditLog.findOne({
                action: "project.published",
                "metadata.projectId": new mongoose.Types.ObjectId(publishTarget._id)
            });
            assert.ok(log);
        });

        it("45. POST /api/v1/projects/:id/publish publishing already open project returns HTTP 400 ALREADY_PUBLISHED", async () => {
            const res = await client.post(`/projects/${publishTarget._id}/publish`, {}, { token: client1Token });
            assert.strictEqual(res.status, 400);
            assert.strictEqual(res.body.success, false);
            assert.strictEqual(res.body.code, "ALREADY_PUBLISHED");
        });

        it("46. POST /api/v1/projects/:id/publish non-owner client cannot publish (HTTP 403 FORBIDDEN)", async () => {
            const res = await client.post(`/projects/${publishTarget._id}/publish`, {}, { token: client2Token });
            assert.strictEqual(res.status, 403);
            assert.strictEqual(res.body.success, false);
            assert.strictEqual(res.body.code, "FORBIDDEN");
        });

        it("47. Financial terms immutability: changing budget.type on open project returns HTTP 400", async () => {
            const res = await client.patch(
                `/projects/${immutabilityTarget._id}`,
                {
                    budget: {
                        type: "hourly", // original was fixed
                        min: 400,
                        max: 900,
                        currency: "USD"
                    }
                },
                { token: client1Token }
            );

            assert.strictEqual(res.status, 400);
            assert.strictEqual(res.body.success, false);
            assert.strictEqual(res.body.code, "FINANCIAL_TERMS_IMMUTABLE");
        });

        it("48. Financial terms immutability: changing budget.currency on open project returns HTTP 400", async () => {
            const res = await client.patch(
                `/projects/${immutabilityTarget._id}`,
                {
                    budget: {
                        type: "fixed",
                        min: 400,
                        max: 900,
                        currency: "EUR" // original was USD
                    }
                },
                { token: client1Token }
            );

            assert.strictEqual(res.status, 400);
            assert.strictEqual(res.body.success, false);
            assert.strictEqual(res.body.code, "FINANCIAL_TERMS_IMMUTABLE");
        });

        it("49. POST /api/v1/projects/:id/cancel owner cancels open project (HTTP 200)", async () => {
            const cancelReason = "Budget constraints forced project cancellation";
            const res = await client.post(
                `/projects/${cancelTarget._id}/cancel`,
                { reason: cancelReason },
                { token: client1Token }
            );

            assert.strictEqual(res.status, 200);
            assert.strictEqual(res.body.success, true);
            assert.strictEqual(res.body.data.project.status, "cancelled");
            assert.strictEqual(res.body.data.project.cancellationType, "client");
            assert.strictEqual(res.body.data.project.cancellationReason, cancelReason);
            assert.ok(res.body.data.project.cancelledAt);

            // Audit log check
            const log = await AuditLog.findOne({
                action: "project.cancelled",
                "metadata.projectId": new mongoose.Types.ObjectId(cancelTarget._id)
            });
            assert.ok(log);
            assert.strictEqual(log.metadata.cancellationType, "client");
        });

        it("50. POST /api/v1/projects/:id/cancel on already cancelled project returns HTTP 400 ALREADY_CANCELLED", async () => {
            const res = await client.post(
                `/projects/${cancelTarget._id}/cancel`,
                { reason: "Second cancellation attempt" },
                { token: client1Token }
            );

            assert.strictEqual(res.status, 400);
            assert.strictEqual(res.body.success, false);
            assert.strictEqual(res.body.code, "ALREADY_CANCELLED");
        });

        it("51. PATCH /api/v1/projects/:id updating cancelled project returns HTTP 400 PROJECT_LOCKED", async () => {
            const res = await client.patch(
                `/projects/${cancelTarget._id}`,
                { title: "Should Fail Because Locked" },
                { token: client1Token }
            );

            assert.strictEqual(res.status, 400);
            assert.strictEqual(res.body.success, false);
            assert.strictEqual(res.body.code, "PROJECT_LOCKED");
        });

        it("52. POST /api/v1/projects/:id/cancel non-owner client cannot cancel (HTTP 403 FORBIDDEN)", async () => {
            const res = await client.post(
                `/projects/${immutabilityTarget._id}/cancel`,
                { reason: "Malicious cancellation" },
                { token: client2Token }
            );

            assert.strictEqual(res.status, 403);
            assert.strictEqual(res.body.success, false);
            assert.strictEqual(res.body.code, "FORBIDDEN");
        });

        it("53. DELETE /api/v1/projects/:id owner deletes draft project (HTTP 200)", async () => {
            const res = await client.delete(`/projects/${deleteTarget._id}`, { token: client1Token });
            assert.strictEqual(res.status, 200);
            assert.strictEqual(res.body.success, true);
            assert.strictEqual(res.body.message, "Project deleted successfully");

            const dbDoc = await Project.findById(deleteTarget._id);
            assert.strictEqual(dbDoc, null, "Project must be completely deleted from DB");

            // Audit log check
            const log = await AuditLog.findOne({
                action: "project.deleted",
                "metadata.projectId": new mongoose.Types.ObjectId(deleteTarget._id)
            });
            assert.ok(log);
        });

        it("54. DELETE /api/v1/projects/:id deleting non-draft project returns HTTP 400 CANNOT_DELETE_ACTIVE_PROJECT", async () => {
            // immutabilityTarget is open
            const res = await client.delete(`/projects/${immutabilityTarget._id}`, { token: client1Token });
            assert.strictEqual(res.status, 400);
            assert.strictEqual(res.body.success, false);
            assert.strictEqual(res.body.code, "CANNOT_DELETE_ACTIVE_PROJECT");
        });

        it("55. DELETE /api/v1/projects/:id non-owner client cannot delete draft project (HTTP 403 FORBIDDEN)", async () => {
            const newDraft = await client.post(
                "/projects",
                getValidProjectPayload({ title: `Draft For Unauthorized Delete ${Date.now()}` }),
                { token: client1Token }
            );
            const draftId = newDraft.body.data.project._id;

            const res = await client.delete(`/projects/${draftId}`, { token: client2Token });
            assert.strictEqual(res.status, 403);
            assert.strictEqual(res.body.success, false);
            assert.strictEqual(res.body.code, "FORBIDDEN");
        });

        it("56. PATCH /api/v1/projects/:id/moderate Admin cancels project with reason (HTTP 200)", async () => {
            const moderationReason = "Project violated platform terms of service";
            const res = await client.patch(
                `/projects/${adminModerateTarget._id}/moderate`,
                { action: "cancel", reason: moderationReason },
                { token: adminToken }
            );

            assert.strictEqual(res.status, 200);
            assert.strictEqual(res.body.success, true);
            assert.strictEqual(res.body.data.project.status, "cancelled");
            assert.strictEqual(res.body.data.project.cancellationType, "admin");
            assert.strictEqual(res.body.data.project.moderationReason, moderationReason);
            assert.strictEqual(res.body.data.project.moderatedBy, adminUser._id.toString());
            assert.ok(res.body.data.project.moderatedAt);

            // Audit log check
            const log = await AuditLog.findOne({
                action: "project.moderated",
                "metadata.projectId": new mongoose.Types.ObjectId(adminModerateTarget._id)
            });
            assert.ok(log);
            assert.strictEqual(log.actorId.toString(), adminUser._id.toString());
        });

        it("57. PATCH /api/v1/projects/:id/moderate Admin reopens admin-cancelled project (HTTP 200)", async () => {
            const reopenReason = "Owner provided compliance verification documentation";
            const res = await client.patch(
                `/projects/${adminModerateTarget._id}/moderate`,
                { action: "reopen", reason: reopenReason },
                { token: adminToken }
            );

            assert.strictEqual(res.status, 200);
            assert.strictEqual(res.body.success, true);
            assert.strictEqual(res.body.data.project.status, "open");
            assert.strictEqual(res.body.data.project.moderationReason, reopenReason);
            assert.strictEqual(res.body.data.project.cancellationType, null);
        });

        it("58. PATCH /api/v1/projects/:id/moderate Admin cannot reopen client-cancelled project (HTTP 400 INVALID_STATE_TRANSITION)", async () => {
            const res = await client.patch(
                `/projects/${clientCancelledTarget._id}/moderate`,
                { action: "reopen", reason: "Attempting to reopen client-cancelled project" },
                { token: adminToken }
            );

            assert.strictEqual(res.status, 400);
            assert.strictEqual(res.body.success, false);
            assert.strictEqual(res.body.code, "INVALID_STATE_TRANSITION");
        });

        it("59. PATCH /api/v1/projects/:id/moderate non-admin callers return HTTP 403 FORBIDDEN", async () => {
            const resClient = await client.patch(
                `/projects/${adminModerateTarget._id}/moderate`,
                { action: "cancel", reason: "Unauthorized attempt" },
                { token: client1Token }
            );
            assert.strictEqual(resClient.status, 403);
            assert.strictEqual(resClient.body.success, false);
            assert.ok(resClient.body.message.includes("Forbidden"));

            const resEngineer = await client.patch(
                `/projects/${adminModerateTarget._id}/moderate`,
                { action: "cancel", reason: "Unauthorized attempt" },
                { token: verifiedEngineerToken }
            );
            assert.strictEqual(resEngineer.status, 403);
            assert.strictEqual(resEngineer.body.success, false);
            assert.ok(resEngineer.body.message.includes("Forbidden"));
        });
    });

    // =========================================================================
    // SECTION D: Proposal and Contract Integration Boundaries
    // =========================================================================
    describe("Section D: Proposal and Contract Integration Boundaries", () => {
        let proposalOpenProject = null;
        let proposalDraftProject = null;

        before(async () => {
            // Seed open project for proposals
            const resOpen = await client.post(
                "/projects",
                getValidProjectPayload({
                    title: `Project For Proposal Testing ${Date.now()}`,
                    status: "open",
                    visibility: "public",
                    budget: { type: "fixed", min: 500, max: 1200, currency: "USD" }
                }),
                { token: client1Token }
            );
            proposalOpenProject = resOpen.body.data.project;

            // Seed draft project to verify proposals rejected
            const resDraft = await client.post(
                "/projects",
                getValidProjectPayload({
                    title: `Draft Project For Proposals ${Date.now()}`,
                    status: "draft"
                }),
                { token: client1Token }
            );
            proposalDraftProject = resDraft.body.data.project;
        });

        it("60. POST /api/v1/projects/:projectId/proposals verified engineer submits proposal (HTTP 201)", async () => {
            const payload = {
                price: 850,
                estimatedDays: 14,
                coverLetter: "I have extensive experience building scalable Node.js portals and would love to deliver this project."
            };

            const res = await client.post(
                `/projects/${proposalOpenProject._id}/proposals`,
                payload,
                { token: verifiedEngineerToken }
            );

            assert.strictEqual(res.status, 201);
            assert.strictEqual(res.body.success, true);
            assert.strictEqual(res.body.message, "Proposal submitted successfully");

            const prop = res.body.data.proposal;
            assert.ok(prop._id);
            assert.strictEqual(prop.projectId, proposalOpenProject._id);
            assert.strictEqual(prop.engineerId, verifiedEngineerUser._id.toString());
            assert.strictEqual(prop.price, 850);
            assert.strictEqual(prop.status, "pending");

            // Verify project proposalsCount was atomically incremented
            const dbProject = await Project.findById(proposalOpenProject._id);
            assert.strictEqual(dbProject.proposalsCount, 1);
        });

        it("61. POST /api/v1/projects/:projectId/proposals duplicate proposal by same engineer returns HTTP 409", async () => {
            const payload = {
                price: 900,
                estimatedDays: 10,
                coverLetter: "Duplicate proposal attempt on the same open project by the same engineer."
            };

            const res = await client.post(
                `/projects/${proposalOpenProject._id}/proposals`,
                payload,
                { token: verifiedEngineerToken }
            );

            assert.strictEqual(res.status, 409);
            assert.strictEqual(res.body.success, false);
            assert.strictEqual(res.body.code, "PROPOSAL_ALREADY_EXISTS");
        });

        it("62. POST /api/v1/projects/:projectId/proposals submitting proposal to draft project returns HTTP 400 PROJECT_NOT_OPEN", async () => {
            const payload = {
                price: 500,
                estimatedDays: 7,
                coverLetter: "Proposal for draft project which should be rejected immediately."
            };

            const res = await client.post(
                `/projects/${proposalDraftProject._id}/proposals`,
                payload,
                { token: verifiedEngineerToken }
            );

            assert.strictEqual(res.status, 400);
            assert.strictEqual(res.body.success, false);
            assert.strictEqual(res.body.code, "PROJECT_NOT_OPEN");
        });

        it("63. POST /api/v1/projects/:projectId/proposals unverified engineer returns HTTP 403 ENGINEER_NOT_VERIFIED", async () => {
            const payload = {
                price: 600,
                estimatedDays: 12,
                coverLetter: "Unverified engineer attempting to submit proposal to active project."
            };

            const res = await client.post(
                `/projects/${proposalOpenProject._id}/proposals`,
                payload,
                { token: unverifiedEngineerToken }
            );

            assert.strictEqual(res.status, 403);
            assert.strictEqual(res.body.success, false);
            assert.strictEqual(res.body.code, "ENGINEER_NOT_VERIFIED");
        });

        it("64. GET /api/v1/projects/:projectId/proposals Client owner lists proposals (HTTP 200)", async () => {
            const res = await client.get(`/projects/${proposalOpenProject._id}/proposals`, { token: client1Token });
            assert.strictEqual(res.status, 200);
            assert.strictEqual(res.body.success, true);
            assert.ok(Array.isArray(res.body.data));
            assert.strictEqual(res.body.data.length, 1);
            assert.strictEqual(res.body.data[0].engineerId._id || res.body.data[0].engineerId, verifiedEngineerUser._id.toString());
            assert.ok(res.body.pagination);
            assert.strictEqual(res.body.pagination.total, 1);
        });

        it("65. GET /api/v1/projects/:projectId/proposals non-owner Client viewing proposals returns HTTP 403 FORBIDDEN", async () => {
            const res = await client.get(`/projects/${proposalOpenProject._id}/proposals`, { token: client2Token });
            assert.strictEqual(res.status, 403);
            assert.strictEqual(res.body.success, false);
            assert.strictEqual(res.body.code, "FORBIDDEN");
        });
    });
});
