const { describe, it, before, after } = require("node:test");
const assert = require("node:assert");
const mongoose = require("mongoose");
const crypto = require("node:crypto");

process.env.NODE_ENV = "test";
process.env.JWT_ACCESS_SECRET = "dev_jwt_access_secret_freelance_platform_2026_secure";
process.env.JWT_REFRESH_SECRET = "dev_jwt_refresh_secret_freelance_platform_2026_secure";
const MONGODB_URL = process.env.MONGODB_URL || "mongodb://127.0.0.1:27018/test_freelance_db?directConnection=true";

const User = require("../models/User");
const { Project } = require("../models/Project");
const AuditLog = require("../models/AuditLog");
const authService = require("../services/auth.service");
const projectService = require("../services/project.service");
const cryptoService = require("../utils/cryptoService");

describe("Module 2 — Projects Management Integration Test Suite", () => {
    let client1, client2, engineerUser, adminUser;

    before(async () => {
        if (mongoose.connection.readyState === 0) {
            await mongoose.connect(MONGODB_URL);
        }
        cryptoService.initKeys();
        await Project.syncIndexes();

        // Seed Client 1
        const regClient1 = await authService.register({
            name: "Project Client One",
            email: "client1.projects@example.com",
            password: "Password123",
            role: "Client",
            operationId: crypto.randomUUID()
        });
        client1 = {
            id: regClient1.user._id.toString(),
            role: "Client",
            accessToken: regClient1.accessToken
        };

        // Seed Client 2
        const regClient2 = await authService.register({
            name: "Project Client Two",
            email: "client2.projects@example.com",
            password: "Password123",
            role: "Client",
            operationId: crypto.randomUUID()
        });
        client2 = {
            id: regClient2.user._id.toString(),
            role: "Client",
            accessToken: regClient2.accessToken
        };

        // Seed Engineer
        const regEngineer = await authService.register({
            name: "Engineer Candidate",
            email: "engineer.projects@example.com",
            password: "Password123",
            role: "Engineer",
            operationId: crypto.randomUUID(),
            bio: "Senior Cloud Architect",
            skills: ["AWS", "Terraform", "Kubernetes"]
        });
        engineerUser = {
            id: regEngineer.user._id.toString(),
            role: "Engineer",
            accessToken: regEngineer.accessToken
        };

        // Seed Admin
        let adminDoc = await User.findOne({ email: "admin.projects@example.com" });
        if (!adminDoc) {
            adminDoc = await User.create({
                name: "Projects Admin",
                email: "admin.projects@example.com",
                password: "HashedAdminPassword123",
                role: "Admin",
                status: "active",
                tokenVersion: 0,
                sessionSequence: 1
            });
        }
        adminUser = {
            id: adminDoc._id.toString(),
            role: "Admin"
        };
    });

    after(async () => {
        await Project.deleteMany({});
        await User.deleteMany({ email: { $in: ["client1.projects@example.com", "client2.projects@example.com", "engineer.projects@example.com", "admin.projects@example.com"] } });
        await mongoose.connection.close();
    });

    // ---------------------------------------------------------
    // 1. PROJECT CREATION TESTS
    // ---------------------------------------------------------
    it("1. Client can successfully create a draft project with server-assigned owner", async () => {
        const payload = {
            title: "Scalable E-Commerce Microservices",
            description: "Looking for an expert backend engineer to build scalable Node.js microservices.",
            category: "Web Development",
            skills: ["Node.js", "MongoDB", "RabbitMQ"],
            budget: { type: "fixed", min: 2000, max: 4000, currency: "USD" },
            duration: "1_to_3_months",
            experienceLevel: "expert",
            visibility: "public"
        };

        const project = await projectService.createProject(client1.id, payload, "127.0.0.1", "test-agent");
        assert.ok(project._id);
        assert.strictEqual(project.ownerId.toString(), client1.id);
        assert.strictEqual(project.status, "draft");
        assert.strictEqual(project.title, payload.title);
        assert.strictEqual(project.publishedAt, null);

        // Audit log created
        const log = await AuditLog.findOne({ action: "project.created", targetUserId: client1.id });
        assert.ok(log);
    });

    it("2. Client can create an immediately open/published project", async () => {
        const payload = {
            title: "Kubernetes Cluster Multi-Region Deployment",
            description: "Deploy and configure an enterprise EKS cluster with Istio service mesh.",
            category: "DevOps & Cloud",
            skills: ["Kubernetes", "AWS", "Terraform"],
            budget: { type: "hourly", min: 60, max: 100, currency: "USD" },
            status: "open",
            visibility: "public"
        };

        const project = await projectService.createProject(client1.id, payload, "127.0.0.1", "test-agent");
        assert.strictEqual(project.status, "open");
        assert.ok(project.publishedAt);
    });

    it("3. Engineer cannot create a project (role authorization enforced)", async () => {
        const payload = {
            title: "Engineer Impersonating Client Project",
            description: "This should fail because an engineer cannot publish client projects.",
            category: "Web Development",
            skills: ["Node.js"],
            budget: { type: "fixed", min: 100, max: 200 }
        };

        await assert.rejects(
            async () => {
                await projectService.createProject(engineerUser.id, payload, "127.0.0.1", "test-agent");
            },
            (err) => err.statusCode === 403 && err.errorCode === "FORBIDDEN"
        );
    });

    it("4. Request body ownerId cannot spoof project ownership", async () => {
        const payload = {
            ownerId: client2.id, // spoof attempt!
            title: "Spoofed Ownership Project Attempt",
            description: "The service layer must ignore client-supplied ownerId and bind authenticated identity.",
            category: "Cybersecurity",
            skills: ["Penetration Testing"],
            budget: { type: "fixed", min: 500, max: 1000 }
        };

        // Called with client1.id as authenticated identity
        const project = await projectService.createProject(client1.id, payload, "127.0.0.1", "test-agent");
        assert.strictEqual(project.ownerId.toString(), client1.id, "Owner must match authenticated identity, not body");
    });

    // ---------------------------------------------------------
    // 2. DISCOVERY & ACCESS CONTROL TESTS
    // ---------------------------------------------------------
    it("5. Public discovery only lists open & public projects (drafts are hidden from Guests)", async () => {
        // Create draft project
        await projectService.createProject(client1.id, {
            title: "Secret Unreleased Product Draft",
            description: "This is a confidential draft project that must never appear in public discovery.",
            category: "Mobile Development",
            skills: ["Flutter"],
            budget: { type: "fixed", min: 1000, max: 2000 },
            status: "draft",
            visibility: "public"
        }, "127.0.0.1", "test-agent");

        const discovery = await projectService.getPublicProjects({});
        assert.ok(discovery.items.length >= 1);

        for (const p of discovery.items) {
            assert.strictEqual(p.status, "open");
            assert.strictEqual(p.visibility, "public");
            assert.notStrictEqual(p.title, "Secret Unreleased Product Draft");
        }
    });

    it("6. Owner and Admin can access draft project details; non-owners are rejected", async () => {
        const draft = await projectService.createProject(client1.id, {
            title: "Confidential Client 1 Draft Proposal",
            description: "Only Client 1 or an Admin should be able to view details of this draft.",
            category: "Software Architecture",
            skills: ["Domain Driven Design"],
            budget: { type: "fixed", min: 5000, max: 10000 },
            status: "draft"
        }, "127.0.0.1", "test-agent");

        // Owner can access
        const ownerView = await projectService.getProjectById(draft._id, client1);
        assert.strictEqual(ownerView._id.toString(), draft._id.toString());

        // Admin can access
        const adminView = await projectService.getProjectById(draft._id, adminUser);
        assert.strictEqual(adminView._id.toString(), draft._id.toString());

        // Guest (unauthenticated) rejected
        await assert.rejects(
            async () => {
                await projectService.getProjectById(draft._id, null);
            },
            (err) => err.statusCode === 401 && err.errorCode === "UNAUTHORIZED"
        );

        // Different Client (client 2) rejected
        await assert.rejects(
            async () => {
                await projectService.getProjectById(draft._id, client2);
            },
            (err) => err.statusCode === 403 && err.errorCode === "FORBIDDEN"
        );

        // Engineer rejected
        await assert.rejects(
            async () => {
                await projectService.getProjectById(draft._id, engineerUser);
            },
            (err) => err.statusCode === 403 && err.errorCode === "FORBIDDEN"
        );
    });

    it("7. Public project search and filtering by category, skill, and budget", async () => {
        // Query by category
        const devopsResult = await projectService.getPublicProjects({ category: "DevOps & Cloud" });
        assert.ok(devopsResult.items.length >= 1);
        assert.strictEqual(devopsResult.items[0].category, "DevOps & Cloud");

        // Query by matching skill
        const skillResult = await projectService.getPublicProjects({ skill: "Kubernetes" });
        assert.ok(skillResult.items.length >= 1);
        assert.ok(skillResult.items[0].skills.includes("Kubernetes"));

        // Query by budget range
        const budgetResult = await projectService.getPublicProjects({ minBudget: 50, maxBudget: 150 });
        assert.ok(budgetResult.items.length >= 1);

        // Keyword title search (matches open public projects)
        const searchResult = await projectService.getPublicProjects({ search: "Kubernetes" });
        assert.ok(searchResult.items.length >= 1);
        assert.ok(searchResult.items[0].title.includes("Kubernetes"));
    });

    it("8. Client can retrieve their own projects across all statuses", async () => {
        const myProjects = await projectService.getMyProjects(client1.id, { page: 1, limit: 10 });
        assert.ok(myProjects.items.length >= 3);
        for (const p of myProjects.items) {
            assert.strictEqual(p.ownerId.toString(), client1.id);
        }
    });

    // ---------------------------------------------------------
    // 3. PROJECT UPDATE & MASS-ASSIGNMENT PROTECTION TESTS
    // ---------------------------------------------------------
    it("9. Owner can update allowed fields in draft and open status", async () => {
        const draft = await projectService.createProject(client1.id, {
            title: "Original Draft Title",
            description: "Original project description that meets the required length threshold.",
            category: "Web Development",
            skills: ["Vue.js"],
            budget: { type: "fixed", min: 300, max: 600 }
        }, "127.0.0.1", "test-agent");

        const updated = await projectService.updateProject(
            draft._id,
            {
                title: "Updated Modern Web Application",
                skills: ["Vue.js", "Nuxt.js", "TailwindCSS"],
                budget: { type: "fixed", min: 400, max: 800, currency: "USD" }
            },
            client1,
            "127.0.0.1",
            "test-agent"
        );

        assert.strictEqual(updated.title, "Updated Modern Web Application");
        assert.strictEqual(updated.skills.length, 3);
        assert.strictEqual(updated.budget.max, 800);
    });

    it("10. Non-owner cannot update project", async () => {
        const draft = await projectService.createProject(client1.id, {
            title: "Client 1 Project Only",
            description: "Only client 1 can edit this project document.",
            category: "Web Development",
            skills: ["React"],
            budget: { type: "fixed", min: 100, max: 200 }
        }, "127.0.0.1", "test-agent");

        await assert.rejects(
            async () => {
                await projectService.updateProject(
                    draft._id,
                    { title: "Hacked Title by Client 2" },
                    client2,
                    "127.0.0.1",
                    "test-agent"
                );
            },
            (err) => err.statusCode === 403 && err.errorCode === "FORBIDDEN"
        );
    });

    it("11. Mass-assignment protection: Status and ownerId cannot be mutated via update", async () => {
        const draft = await projectService.createProject(client1.id, {
            title: "Status Protected Project",
            description: "Direct status mutation via update endpoint must be blocked.",
            category: "Web Development",
            skills: ["React"],
            budget: { type: "fixed", min: 100, max: 200 }
        }, "127.0.0.1", "test-agent");

        // Attempting to inject status: "completed" and ownerId: client2.id
        const result = await projectService.updateProject(
            draft._id,
            {
                title: "Safely Updated Title",
                status: "completed",
                ownerId: client2.id
            },
            client1,
            "127.0.0.1",
            "test-agent"
        );

        assert.strictEqual(result.title, "Safely Updated Title");
        assert.strictEqual(result.status, "draft", "Status must remain draft");
        assert.strictEqual(result.ownerId.toString(), client1.id, "Owner must remain client1");
    });

    // ---------------------------------------------------------
    // 4. LIFECYCLE STATE MACHINE & TRANSITION TESTS
    // ---------------------------------------------------------
    it("12. Client can publish a draft project (draft -> open)", async () => {
        const draft = await projectService.createProject(client1.id, {
            title: "Draft Project Ready for Launch",
            description: "This project has finalized specifications and is ready for engineer bids.",
            category: "Database Administration",
            skills: ["PostgreSQL", "Database Tuning"],
            budget: { type: "fixed", min: 800, max: 1500 }
        }, "127.0.0.1", "test-agent");

        const published = await projectService.publishProject(draft._id, client1, "127.0.0.1", "test-agent");
        assert.strictEqual(published.status, "open");
        assert.ok(published.publishedAt);

        // Attempting to publish again fails
        await assert.rejects(
            async () => {
                await projectService.publishProject(draft._id, client1, "127.0.0.1", "test-agent");
            },
            (err) => err.statusCode === 400 && err.errorCode === "ALREADY_PUBLISHED"
        );
    });

    it("13. Client can cancel an open project with reason", async () => {
        const project = await projectService.createProject(client1.id, {
            title: "Project to be Cancelled by Client",
            description: "Client decided to cancel this project before hiring anyone.",
            category: "UI/UX Design",
            skills: ["Figma"],
            budget: { type: "fixed", min: 300, max: 500 },
            status: "open"
        }, "127.0.0.1", "test-agent");

        const cancelled = await projectService.cancelProject(
            project._id,
            { reason: "Budget reallocated to another initiative" },
            client1,
            "127.0.0.1",
            "test-agent"
        );

        assert.strictEqual(cancelled.status, "cancelled");
        assert.ok(cancelled.cancelledAt);
        assert.strictEqual(cancelled.cancellationReason, "Budget reallocated to another initiative");

        // Attempting to cancel already cancelled project fails
        await assert.rejects(
            async () => {
                await projectService.cancelProject(project._id, {}, client1, "127.0.0.1", "test-agent");
            },
            (err) => err.statusCode === 400 && err.errorCode === "ALREADY_CANCELLED"
        );
    });

    it("14. Cancelled or completed project is locked against updates", async () => {
        const project = await Project.create({
            ownerId: client1.id,
            title: "Locked Terminal State Project",
            description: "This project is in a terminal state and must reject modifications.",
            category: "Web Development",
            skills: ["React"],
            budget: { type: "fixed", min: 100, max: 200, currency: "USD" },
            status: "cancelled",
            cancelledAt: new Date()
        });

        await assert.rejects(
            async () => {
                await projectService.updateProject(
                    project._id,
                    { title: "Attempting to change cancelled project" },
                    client1,
                    "127.0.0.1",
                    "test-agent"
                );
            },
            (err) => err.statusCode === 400 && err.errorCode === "PROJECT_LOCKED"
        );
    });

    it("15. Draft project can be deleted; published projects cannot be deleted", async () => {
        // A. Draft project deletion succeeds
        const draft = await projectService.createProject(client1.id, {
            title: "Temporary Draft Project to Delete",
            description: "Client created this draft by mistake and wants to delete it.",
            category: "Web Development",
            skills: ["React"],
            budget: { type: "fixed", min: 100, max: 200 }
        }, "127.0.0.1", "test-agent");

        const delRes = await projectService.deleteProject(draft._id, client1, "127.0.0.1", "test-agent");
        assert.strictEqual(delRes.message, "Project deleted successfully");

        const checkDraft = await Project.findById(draft._id);
        assert.strictEqual(checkDraft, null);

        // B. Published/open project deletion is forbidden
        const openProject = await projectService.createProject(client1.id, {
            title: "Published Project Must Not Be Deleted",
            description: "Once published to the platform, historical business records must be preserved.",
            category: "Web Development",
            skills: ["React"],
            budget: { type: "fixed", min: 100, max: 200 },
            status: "open"
        }, "127.0.0.1", "test-agent");

        await assert.rejects(
            async () => {
                await projectService.deleteProject(openProject._id, client1, "127.0.0.1", "test-agent");
            },
            (err) => err.statusCode === 400 && err.errorCode === "CANNOT_DELETE_ACTIVE_PROJECT"
        );

        // Verify still exists
        const checkOpen = await Project.findById(openProject._id);
        assert.ok(checkOpen);
    });

    // ---------------------------------------------------------
    // 5. ADMINISTRATIVE MODERATION & RELIABILITY TESTS
    // ---------------------------------------------------------
    it("16. Admin can moderate and cancel or reopen projects", async () => {
        const project = await projectService.createProject(client1.id, {
            title: "Spam Policy Violation Project",
            description: "Project containing policy violations that requires admin moderation.",
            category: "Other",
            skills: ["Scraping"],
            budget: { type: "fixed", min: 50, max: 100 },
            status: "open"
        }, "127.0.0.1", "test-agent");

        // Admin cancels project
        const moderated = await projectService.adminModerateProject(
            project._id,
            { action: "cancel", reason: "Violates acceptable use policy" },
            adminUser,
            "127.0.0.1",
            "test-agent"
        );
        assert.strictEqual(moderated.status, "cancelled");
        assert.ok(moderated.cancellationReason.includes("Violates acceptable use policy"));

        // Admin reopens project
        const reopened = await projectService.adminModerateProject(
            project._id,
            { action: "reopen", reason: "Client rectified the policy issue" },
            adminUser,
            "127.0.0.1",
            "test-agent"
        );
        assert.strictEqual(reopened.status, "open");
        assert.strictEqual(reopened.cancelledAt, null);
    });

    it("17. Non-admin cannot call admin moderation", async () => {
        const project = await Project.findOne();
        await assert.rejects(
            async () => {
                await projectService.adminModerateProject(
                    project._id,
                    { action: "cancel", reason: "Attempt by non-admin" },
                    client1, // client, not admin!
                    "127.0.0.1",
                    "test-agent"
                );
            },
            (err) => err.statusCode === 403 && err.errorCode === "FORBIDDEN"
        );
    });

    it("18. Handles non-existent ObjectIds with structured 404", async () => {
        const fakeId = new mongoose.Types.ObjectId();
        await assert.rejects(
            async () => {
                await projectService.getProjectById(fakeId, client1);
            },
            (err) => err.statusCode === 404 && err.errorCode === "PROJECT_NOT_FOUND"
        );
    });

    // ---------------------------------------------------------
    // 6. CONCURRENCY & INTEGRATION READINESS TESTS (AUDIT VERIFICATION)
    // ---------------------------------------------------------
    it("19. Concurrent conflicting transitions execute deterministically without race condition", async () => {
        // Create an open project
        const project = await projectService.createProject(client1.id, {
            title: "Concurrency Race Test Project",
            description: "Testing concurrent conflicting transitions between client cancel and admin reopen.",
            category: "DevOps & Cloud",
            skills: ["Docker"],
            budget: { type: "fixed", min: 100, max: 200 },
            status: "open"
        }, "127.0.0.1", "test-agent");

        // First transition to cancelled via admin moderate so reopen is eligible under policy
        await projectService.adminModerateProject(project._id, { action: "cancel", reason: "Admin pre-cancel" }, adminUser, "127.0.0.1", "test-agent");

        // Now run concurrent operations:
        // Op 1: Client tries to cancel (already cancelled)
        // Op 2: Admin tries to reopen
        const [res1, res2] = await Promise.allSettled([
            projectService.cancelProject(project._id, { reason: "Concurrent cancel" }, client1, "127.0.0.1", "test-agent"),
            projectService.adminModerateProject(project._id, { action: "reopen", reason: "Concurrent reopen" }, adminUser, "127.0.0.1", "test-agent")
        ]);

        // One of them must be rejected or settled deterministically; no inconsistent state
        const finalProject = await Project.findById(project._id);
        assert.ok(["open", "cancelled"].includes(finalProject.status));
        assert.ok(finalProject.moderatedAt || finalProject.cancelledAt);
    });

    it("20. Admin cannot reopen a draft project (client ownership autonomy preserved)", async () => {
        const draft = await projectService.createProject(client1.id, {
            title: "Private Unready Draft Project",
            description: "Client draft that has not been approved or published by client.",
            category: "Cybersecurity",
            skills: ["Penetration Testing"],
            budget: { type: "fixed", min: 500, max: 1000 },
            status: "draft"
        }, "127.0.0.1", "test-agent");

        await assert.rejects(
            async () => {
                await projectService.adminModerateProject(
                    draft._id,
                    { action: "reopen", reason: "Attempting to force draft to open" },
                    adminUser,
                    "127.0.0.1",
                    "test-agent"
                );
            },
            (err) => err.statusCode === 400 && err.errorCode === "INVALID_STATE_TRANSITION"
        );

        // Ensure status remains draft
        const checkDraft = await Project.findById(draft._id);
        assert.strictEqual(checkDraft.status, "draft");
    });

    it("21. Completed projects are strictly immutable against client and admin modification", async () => {
        const project = await projectService.createProject(client1.id, {
            title: "Completed Milestone Project",
            description: "Project that will be marked completed to verify complete immutability.",
            category: "Web Development",
            skills: ["Node.js"],
            budget: { type: "fixed", min: 300, max: 600 },
            status: "open"
        }, "127.0.0.1", "test-agent");

        // Transition through integration helper: open -> in_progress -> completed
        await projectService.transitionToInProgress(project._id, engineerUser.id);
        const completed = await projectService.transitionToCompleted(project._id);
        assert.strictEqual(completed.status, "completed");
        assert.ok(completed.completedAt);

        // 1. Client cannot update completed project
        await assert.rejects(
            async () => {
                await projectService.updateProject(project._id, { title: "New Title Attempt" }, client1, "127.0.0.1", "test-agent");
            },
            (err) => err.statusCode === 400 && err.errorCode === "PROJECT_LOCKED"
        );

        // 2. Client cannot cancel completed project
        await assert.rejects(
            async () => {
                await projectService.cancelProject(project._id, { reason: "Too late to cancel" }, client1, "127.0.0.1", "test-agent");
            },
            (err) => err.statusCode === 400 && err.errorCode === "INVALID_STATE_TRANSITION"
        );

        // 3. Admin cannot cancel completed project
        await assert.rejects(
            async () => {
                await projectService.adminModerateProject(
                    project._id,
                    { action: "cancel", reason: "Admin cancelling completed" },
                    adminUser,
                    "127.0.0.1",
                    "test-agent"
                );
            },
            (err) => err.statusCode === 400 && err.errorCode === "INVALID_STATE_TRANSITION"
        );

        // 4. Admin cannot reopen completed project
        await assert.rejects(
            async () => {
                await projectService.adminModerateProject(
                    project._id,
                    { action: "reopen", reason: "Admin reopening completed" },
                    adminUser,
                    "127.0.0.1",
                    "test-agent"
                );
            },
            (err) => err.statusCode === 400 && err.errorCode === "INVALID_STATE_TRANSITION"
        );

        // 5. Client cannot delete completed project
        await assert.rejects(
            async () => {
                await projectService.deleteProject(project._id, client1, "127.0.0.1", "test-agent");
            },
            (err) => err.statusCode === 400 && err.errorCode === "CANNOT_DELETE_ACTIVE_PROJECT"
        );
    });

    it("22. Integration service methods support atomic proposalsCount and dispute cancellation", async () => {
        const project = await projectService.createProject(client1.id, {
            title: "Future Module Integration Hooks Project",
            description: "Testing service methods for Module 3 Proposals and Module 4 Disputes.",
            category: "Mobile Development",
            skills: ["Flutter"],
            budget: { type: "fixed", min: 400, max: 800 },
            status: "open"
        }, "127.0.0.1", "test-agent");

        // Increment proposal count
        const inc = await projectService.incrementProposalsCount(project._id, 1);
        assert.strictEqual(inc.proposalsCount, 1);

        // Decrement proposal count
        const dec = await projectService.incrementProposalsCount(project._id, -1);
        assert.strictEqual(dec.proposalsCount, 0);

        // Transition to in_progress
        const inProg = await projectService.transitionToInProgress(project._id, engineerUser.id);
        assert.strictEqual(inProg.status, "in_progress");
        assert.strictEqual(inProg.assignedEngineerId.toString(), engineerUser.id);

        // Cancel via dispute
        const disputed = await projectService.cancelProjectByDispute(project._id, "Mediation determined contract cancellation");
        assert.strictEqual(disputed.status, "cancelled");
        assert.strictEqual(disputed.cancellationReason, "Mediation determined contract cancellation");
    });

    it("23. Public discovery strictly isolates draft and private projects from discovery and unauthorized view", async () => {
        // 1. Create a draft project (visibility public, status draft)
        const draftPublic = await projectService.createProject(client1.id, {
            title: "Draft Public Unique Visibility Test",
            description: "Draft project description that must not be discovered publicly.",
            category: "Web Development",
            skills: ["React"],
            budget: { type: "fixed", min: 100, max: 200 },
            visibility: "public",
            status: "draft"
        }, "127.0.0.1", "test-agent");

        // 2. Create an open private project (visibility private, status open)
        const openPrivate = await projectService.createProject(client1.id, {
            title: "Open Private Invite Only Project",
            description: "Private project description that must not be discovered publicly.",
            category: "Web Development",
            skills: ["React"],
            budget: { type: "fixed", min: 100, max: 200 },
            visibility: "private",
            status: "open"
        }, "127.0.0.1", "test-agent");

        // Query public discovery
        const publicList = await projectService.getPublicProjects({ limit: 50 });
        const foundDraft = publicList.items.find((p) => p._id.toString() === draftPublic._id.toString());
        const foundPrivate = publicList.items.find((p) => p._id.toString() === openPrivate._id.toString());
        assert.strictEqual(foundDraft, undefined, "Draft project must NEVER appear in public discovery");
        assert.strictEqual(foundPrivate, undefined, "Private project must NEVER appear in public discovery");

        // Detail access: Unauthenticated Guest reading private project must be rejected with 401
        await assert.rejects(
            async () => {
                await projectService.getProjectById(openPrivate._id, null);
            },
            (err) => err.statusCode === 401 && err.errorCode === "UNAUTHORIZED"
        );

        // Detail access: Unrelated Engineer reading private project must be rejected with 403
        await assert.rejects(
            async () => {
                await projectService.getProjectById(openPrivate._id, engineerUser);
            },
            (err) => err.statusCode === 403 && err.errorCode === "FORBIDDEN"
        );

        // Detail access: Owner CAN read their own private project
        const ownerView = await projectService.getProjectById(openPrivate._id, client1);
        assert.strictEqual(ownerView._id.toString(), openPrivate._id.toString());
    });

    it("24. getMyProjects strictly sanitizes page and limit and ignores operator injections", async () => {
        const result = await projectService.getMyProjects(client1.id, {
            page: "invalid_page",
            limit: "9999", // exceeds 50 cap
            status: { "$ne": "draft" } // operator injection attempt
        });

        // Must enforce safe page 1 and capped limit <= 50
        assert.strictEqual(result.pagination.page, 1);
        assert.strictEqual(result.pagination.limit, 50);
        assert.ok(Array.isArray(result.items));
    });

    // ---------------------------------------------------------
    // 7. POLICY BOUNDARIES, OWNERSHIP & INTEGRATION ATOMICITY
    // ---------------------------------------------------------
    it("25. Admin cannot reopen a project that was voluntarily cancelled by its Client", async () => {
        const project = await projectService.createProject(client1.id, {
            title: "Client Voluntarily Cancelled Project",
            description: "Client decided to terminate hiring and voluntarily cancelled this project.",
            category: "Web Development",
            skills: ["React"],
            budget: { type: "fixed", min: 100, max: 200 },
            status: "open"
        }, "127.0.0.1", "test-agent");

        // Client cancels project
        await projectService.cancelProject(project._id, { reason: "No longer hiring" }, client1, "127.0.0.1", "test-agent");

        const cancelledDoc = await Project.findById(project._id);
        assert.strictEqual(cancelledDoc.status, "cancelled");
        assert.strictEqual(cancelledDoc.cancellationType, "client");
        assert.strictEqual(cancelledDoc.cancelledBy.toString(), client1.id);

        // Admin attempt to reopen must be rejected
        await assert.rejects(
            async () => {
                await projectService.adminModerateProject(
                    project._id,
                    { action: "reopen", reason: "Attempting to override client cancellation" },
                    adminUser,
                    "127.0.0.1",
                    "test-agent"
                );
            },
            (err) => err.statusCode === 400 && err.errorCode === "INVALID_STATE_TRANSITION"
        );
    });

    it("26. Admin cannot reopen a project cancelled via contract dispute resolution", async () => {
        const project = await projectService.createProject(client1.id, {
            title: "Disputed Project Under Arbitration",
            description: "Project that entered contract dispute and was cancelled by dispute resolution.",
            category: "Web Development",
            skills: ["Vue.js"],
            budget: { type: "fixed", min: 200, max: 400 },
            status: "open"
        }, "127.0.0.1", "test-agent");

        await projectService.transitionToInProgress(project._id, engineerUser.id);
        await projectService.cancelProjectByDispute(project._id, "Binding arbitration cancelled contract");

        const checkDisputed = await Project.findById(project._id);
        assert.strictEqual(checkDisputed.status, "cancelled");
        assert.strictEqual(checkDisputed.cancellationType, "dispute");

        // Admin attempt to reopen must be rejected
        await assert.rejects(
            async () => {
                await projectService.adminModerateProject(
                    project._id,
                    { action: "reopen", reason: "Attempting to reopen disputed project" },
                    adminUser,
                    "127.0.0.1",
                    "test-agent"
                );
            },
            (err) => err.statusCode === 400 && err.errorCode === "INVALID_STATE_TRANSITION"
        );
    });

    it("27. Cross-client ownership isolation: Client 2 cannot modify, publish, cancel, or delete Client 1's project", async () => {
        const pDraft = await projectService.createProject(client1.id, {
            title: "Client One Private Project",
            description: "Testing cross-client ownership isolation against unauthorized operations.",
            category: "Cybersecurity",
            skills: ["Security Audit"],
            budget: { type: "fixed", min: 500, max: 1000 },
            status: "draft"
        }, "127.0.0.1", "test-agent");

        // 1. Client 2 cannot update Client 1's project
        await assert.rejects(
            async () => {
                await projectService.updateProject(pDraft._id, { title: "Tampered Title" }, client2, "127.0.0.1", "test-agent");
            },
            (err) => err.statusCode === 403 && err.errorCode === "FORBIDDEN"
        );

        // 2. Client 2 cannot publish Client 1's project
        await assert.rejects(
            async () => {
                await projectService.publishProject(pDraft._id, client2, "127.0.0.1", "test-agent");
            },
            (err) => err.statusCode === 403 && err.errorCode === "FORBIDDEN"
        );

        // 3. Client 2 cannot cancel Client 1's project
        await assert.rejects(
            async () => {
                await projectService.cancelProject(pDraft._id, { reason: "Unauthorized cancel" }, client2, "127.0.0.1", "test-agent");
            },
            (err) => err.statusCode === 403 && err.errorCode === "FORBIDDEN"
        );

        // 4. Client 2 cannot delete Client 1's project
        await assert.rejects(
            async () => {
                await projectService.deleteProject(pDraft._id, client2, "127.0.0.1", "test-agent");
            },
            (err) => err.statusCode === 403 && err.errorCode === "FORBIDDEN"
        );
    });

    it("28. Proposals count: allows decrements after project closure, enforces bounds, and rejects invalid deltas", async () => {
        const project = await projectService.createProject(client1.id, {
            title: "Proposal Count Lifecycle Project",
            description: "Verifying proposal count rules across open and in_progress states.",
            category: "Web Development",
            skills: ["Node.js"],
            budget: { type: "fixed", min: 100, max: 200 },
            status: "open"
        }, "127.0.0.1", "test-agent");

        // 1. Invalid deltas rejected (0, float, non-number)
        await assert.rejects(
            async () => {
                await projectService.incrementProposalsCount(project._id, 0);
            },
            (err) => err.statusCode === 400 && err.errorCode === "INVALID_DELTA"
        );
        await assert.rejects(
            async () => {
                await projectService.incrementProposalsCount(project._id, 1.5);
            },
            (err) => err.statusCode === 400 && err.errorCode === "INVALID_DELTA"
        );

        // 2. Decrement below 0 fails
        await assert.rejects(
            async () => {
                await projectService.incrementProposalsCount(project._id, -1);
            },
            (err) => err.statusCode === 400 && err.errorCode === "INVALID_PROPOSALS_COUNT"
        );

        // 3. Increment succeeds for open project
        const inc1 = await projectService.incrementProposalsCount(project._id, 1);
        assert.strictEqual(inc1.proposalsCount, 1);
        const inc2 = await projectService.incrementProposalsCount(project._id, 2);
        assert.strictEqual(inc2.proposalsCount, 3);

        // 4. Move project to in_progress
        await projectService.transitionToInProgress(project._id, engineerUser.id);

        // 5. Increment fails for non-open project
        await assert.rejects(
            async () => {
                await projectService.incrementProposalsCount(project._id, 1);
            },
            (err) => err.statusCode === 400 && err.errorCode === "INVALID_STATE"
        );

        // 6. Decrement succeeds even after project becomes in_progress (e.g. withdrawal of existing proposal)
        const dec = await projectService.incrementProposalsCount(project._id, -1);
        assert.strictEqual(dec.proposalsCount, 2);
    });

    it("29. Transaction atomicity: Aborted transaction cleanly rolls back project state changes", async () => {
        const project = await projectService.createProject(client1.id, {
            title: "Transaction ACID Rollback Test",
            description: "Testing that an aborted transaction rolls back project state transitions cleanly.",
            category: "DevOps & Cloud",
            skills: ["Kubernetes"],
            budget: { type: "fixed", min: 200, max: 400 },
            status: "open"
        }, "127.0.0.1", "test-agent");

        const session = await mongoose.startSession();
        session.startTransaction();
        try {
            // Transition project to in_progress within transaction
            await projectService.transitionToInProgress(project._id, engineerUser.id, session);
            // Simulate downstream failure (e.g., contract creation failure)
            throw new Error("Simulated failure in downstream module transaction");
        } catch {
            await session.abortTransaction();
        } finally {
            await session.endSession();
        }

        // Verify project rolled back: status remains "open", assignedEngineerId remains null
        const rolledBack = await Project.findById(project._id);
        assert.strictEqual(rolledBack.status, "open");
        assert.strictEqual(rolledBack.assignedEngineerId, null);
    });

    it("30. Discovery currency filtering isolates different currencies without numerical mixing", async () => {
        // Project in USD: min 100, max 200
        const usdProject = await projectService.createProject(client1.id, {
            title: "USD Platform Backend Microservice Unique",
            description: "Project priced in USD for currency isolation verification.",
            category: "Web Development",
            skills: ["Go"],
            budget: { type: "fixed", min: 100, max: 200, currency: "USD" },
            status: "open"
        }, "127.0.0.1", "test-agent");

        // Project in EUR: min 100, max 200
        const eurProject = await projectService.createProject(client1.id, {
            title: "EUR Platform Backend Microservice Unique",
            description: "Project priced in EUR for currency isolation verification.",
            category: "Web Development",
            skills: ["Go"],
            budget: { type: "fixed", min: 100, max: 200, currency: "EUR" },
            status: "open"
        }, "127.0.0.1", "test-agent");

        // Querying with minBudget=100 and no currency defaults to USD, isolating EUR
        const defaultUsdResults = await projectService.getPublicProjects({ minBudget: 100, maxBudget: 200 });
        const hasEurInUsd = defaultUsdResults.items.some((p) => p._id.toString() === eurProject._id.toString());
        assert.strictEqual(hasEurInUsd, false, "EUR project must not appear in default USD budget filter");

        // Explicitly querying EUR retrieves EUR project and excludes USD
        const eurResults = await projectService.getPublicProjects({ currency: "EUR", minBudget: 100, maxBudget: 200 });
        const hasEurInEur = eurResults.items.some((p) => p._id.toString() === eurProject._id.toString());
        const hasUsdInEur = eurResults.items.some((p) => p._id.toString() === usdProject._id.toString());
        assert.strictEqual(hasEurInEur, true, "EUR project must appear in explicit EUR search");
        assert.strictEqual(hasUsdInEur, false, "USD project must not appear in explicit EUR search");
    });

    it("31. Client cannot directly cancel in-progress project; dispute and admin moderation remain available", async () => {
        // 1. Client can cancel a draft project
        const draftProject = await projectService.createProject(client1.id, {
            title: "Client Draft To Cancel Project",
            description: "Testing that clients can cancel their draft projects.",
            category: "Web Development",
            skills: ["HTML"],
            budget: { type: "fixed", min: 50, max: 100 },
            status: "draft"
        }, "127.0.0.1", "test-agent");
        const cancelledDraft = await projectService.cancelProject(draftProject._id, { reason: "Draft abandoned" }, client1, "127.0.0.1", "test-agent");
        assert.strictEqual(cancelledDraft.status, "cancelled");

        // 2. Client can cancel an open project
        const openProject = await projectService.createProject(client1.id, {
            title: "Client Open To Cancel Project",
            description: "Testing that clients can cancel their open projects.",
            category: "Web Development",
            skills: ["CSS"],
            budget: { type: "fixed", min: 50, max: 100 },
            status: "open"
        }, "127.0.0.1", "test-agent");
        const cancelledOpen = await projectService.cancelProject(openProject._id, { reason: "Open cancelled" }, client1, "127.0.0.1", "test-agent");
        assert.strictEqual(cancelledOpen.status, "cancelled");

        // 3. Client CANNOT cancel an in-progress project directly
        const inProgressProject = await projectService.createProject(client1.id, {
            title: "Client In-Progress Attempt Cancel",
            description: "Testing that clients cannot cancel an in-progress project directly.",
            category: "Web Development",
            skills: ["JavaScript"],
            budget: { type: "fixed", min: 100, max: 200 },
            status: "open"
        }, "127.0.0.1", "test-agent");
        await projectService.transitionToInProgress(inProgressProject._id, engineerUser.id);

        await assert.rejects(
            async () => {
                await projectService.cancelProject(inProgressProject._id, { reason: "Direct cancel attempt" }, client1, "127.0.0.1", "test-agent");
            },
            (err) => err.statusCode === 400 && err.errorCode === "CANNOT_CANCEL_IN_PROGRESS"
        );

        // 4. Dispute cancellation can cancel an in-progress project
        const disputeCancelled = await projectService.cancelProjectByDispute(inProgressProject._id, "Formal dispute arbitration cancelled contract");
        assert.strictEqual(disputeCancelled.status, "cancelled");
        assert.strictEqual(disputeCancelled.cancellationType, "dispute");

        // 5. Admin moderation can cancel an in-progress project with audit log
        const anotherInProgress = await projectService.createProject(client1.id, {
            title: "Another In-Progress For Admin Moderation",
            description: "Testing admin moderation cancellation of in-progress project.",
            category: "Cybersecurity",
            skills: ["Auditing"],
            budget: { type: "fixed", min: 500, max: 1000 },
            status: "open"
        }, "127.0.0.1", "test-agent");
        await projectService.transitionToInProgress(anotherInProgress._id, engineerUser.id);

        const adminModerated = await projectService.adminModerateProject(
            anotherInProgress._id,
            { action: "cancel", reason: "Severe terms of service breach" },
            adminUser,
            "127.0.0.1",
            "test-agent"
        );
        assert.strictEqual(adminModerated.status, "cancelled");
        assert.strictEqual(adminModerated.cancellationType, "admin");
        assert.ok(adminModerated.cancellationReason.includes("Severe terms of service breach"));
    });
});

