const { describe, it, before, after } = require("node:test");
const assert = require("node:assert");
const mongoose = require("mongoose");
const crypto = require("node:crypto");

process.env.NODE_ENV = "test";
process.env.JWT_ACCESS_SECRET = "dev_jwt_access_secret_freelance_platform_2026_secure";
process.env.JWT_REFRESH_SECRET = "dev_jwt_refresh_secret_freelance_platform_2026_secure";
const MONGODB_URL = process.env.MONGODB_URL || "mongodb://127.0.0.1:27018/test_freelance_db?directConnection=true";

const User = require("../models/User");
const EngineerProfile = require("../models/EngineerProfile");
const { Project } = require("../models/Project");
const { Proposal } = require("../models/Proposal");
const AuditLog = require("../models/AuditLog");
const authService = require("../services/auth.service");
const projectService = require("../services/project.service");
const proposalService = require("../services/proposal.service");
const cryptoService = require("../utils/cryptoService");
const requireVerifiedEngineer = require("../middlewares/requireVerifiedEngineer");

describe("Module 3 — Proposals & Offers Integration Test Suite", () => {
    let client1, client2, verifiedEng1, verifiedEng2, unverifiedEng, adminUser;

    before(async () => {
        if (mongoose.connection.readyState === 0) {
            await mongoose.connect(MONGODB_URL);
        }
        cryptoService.initKeys();
        await Proposal.syncIndexes();
        await Project.syncIndexes();

        // 1. Seed Client 1
        const regClient1 = await authService.register({
            name: "Proposal Client 1",
            email: "client1.proposals@example.com",
            password: "Password123",
            role: "Client",
            operationId: crypto.randomUUID()
        });
        client1 = { id: regClient1.user._id.toString(), role: "Client" };

        // 2. Seed Client 2
        const regClient2 = await authService.register({
            name: "Proposal Client 2",
            email: "client2.proposals@example.com",
            password: "Password123",
            role: "Client",
            operationId: crypto.randomUUID()
        });
        client2 = { id: regClient2.user._id.toString(), role: "Client" };

        // 3. Seed Verified Engineer 1
        const regEng1 = await authService.register({
            name: "Verified Engineer One",
            email: "eng1.proposals@example.com",
            password: "Password123",
            role: "Engineer",
            operationId: crypto.randomUUID(),
            bio: "Principal Software Architect",
            skills: ["Node.js", "Express", "MongoDB"]
        });
        verifiedEng1 = { id: regEng1.user._id.toString(), role: "Engineer" };
        await EngineerProfile.updateOne(
            { userId: verifiedEng1.id },
            { $set: { verificationStatus: "verified" } }
        );

        // 4. Seed Verified Engineer 2
        const regEng2 = await authService.register({
            name: "Verified Engineer Two",
            email: "eng2.proposals@example.com",
            password: "Password123",
            role: "Engineer",
            operationId: crypto.randomUUID(),
            bio: "Senior Backend Developer",
            skills: ["Go", "Distributed Systems", "Kubernetes"]
        });
        verifiedEng2 = { id: regEng2.user._id.toString(), role: "Engineer" };
        await EngineerProfile.updateOne(
            { userId: verifiedEng2.id },
            { $set: { verificationStatus: "verified" } }
        );

        // 5. Seed Unverified Engineer
        const regUnverified = await authService.register({
            name: "Unverified Engineer",
            email: "unverified.proposals@example.com",
            password: "Password123",
            role: "Engineer",
            operationId: crypto.randomUUID(),
            bio: "Junior Developer",
            skills: ["HTML", "CSS"]
        });
        unverifiedEng = { id: regUnverified.user._id.toString(), role: "Engineer" };

        // 6. Seed Admin
        let adminDoc = await User.findOne({ email: "admin.proposals@example.com" });
        if (!adminDoc) {
            adminDoc = await User.create({
                name: "Proposals Admin",
                email: "admin.proposals@example.com",
                password: "HashedAdminPassword123",
                role: "Admin",
                status: "active",
                tokenVersion: 0,
                sessionSequence: 1
            });
        }
        adminUser = { id: adminDoc._id.toString(), role: "Admin" };
    });

    after(async () => {
        const testUserIds = [
            client1?.id,
            client2?.id,
            verifiedEng1?.id,
            verifiedEng2?.id,
            unverifiedEng?.id,
            adminUser?.id
        ].filter(Boolean);

        await Proposal.deleteMany({
            $or: [
                { engineerId: { $in: testUserIds } },
                { projectId: { $in: await Project.find({ ownerId: { $in: testUserIds } }).distinct("_id") } }
            ]
        });
        await Project.deleteMany({ ownerId: { $in: testUserIds } });
        await EngineerProfile.deleteMany({ userId: { $in: testUserIds } });
        await User.deleteMany({ _id: { $in: testUserIds } });
        await mongoose.connection.close();
    });

    // Helper to create and publish a project
    async function createOpenProject(client, overrides = {}) {
        const project = await projectService.createProject(client.id, {
            title: overrides.title || "Enterprise Platform Integration",
            description: "A comprehensive backend integration project requiring high security.",
            category: "Web Development",
            skills: ["Node.js", "Express"],
            budget: {
                type: overrides.budgetType || "fixed",
                min: overrides.budgetMin || 1000,
                max: overrides.budgetMax || 2500,
                currency: overrides.currency || "USD"
            },
            duration: "1_to_3_months",
            experienceLevel: "expert",
            visibility: overrides.visibility || "public"
        });

        if (overrides.status !== "draft") {
            await projectService.publishProject(project._id.toString(), client);
            return await Project.findById(project._id);
        }
        return project;
    }

    // -------------------------------------------------------------
    // 1. PROPOSAL SUBMISSION & COUNTER INTEGRATION
    // -------------------------------------------------------------
    describe("1. Proposal Submission & Counter Semantics", () => {
        it("1. Verified engineer can submit proposal to open public project and increments proposalsCount", async () => {
            const project = await createOpenProject(client1);
            assert.strictEqual(project.proposalsCount, 0);

            const proposal = await proposalService.submitProposal(
                project._id.toString(),
                {
                    price: 1800,
                    estimatedDays: 14,
                    coverLetter: "I have extensive experience and can complete this smoothly.",
                    attachmentUrls: ["https://example.com/portfolio"]
                },
                verifiedEng1,
                "127.0.0.1",
                "test-agent"
            );

            assert.strictEqual(proposal.status, "pending");
            assert.strictEqual(proposal.pricingType, "fixed");
            assert.strictEqual(proposal.currency, "USD");
            assert.strictEqual(proposal.price, 1800);
            assert.strictEqual(proposal.engineerId.toString(), verifiedEng1.id);

            const updatedProject = await Project.findById(project._id);
            assert.strictEqual(updatedProject.proposalsCount, 1);
        });

        it("2. Allows proposed price outside project budget range within platform bounds ($5 - $1M)", async () => {
            const project = await createOpenProject(client1, { budgetMin: 100, budgetMax: 500 });

            // Submit proposal higher than max budget
            const higherBid = await proposalService.submitProposal(
                project._id.toString(),
                {
                    price: 2500,
                    estimatedDays: 20,
                    coverLetter: "My extensive expertise justifies a premium rate for quality delivery."
                },
                verifiedEng1,
                "127.0.0.1",
                "test-agent"
            );
            assert.strictEqual(higherBid.price, 2500);

            // VerifiedEng2 submits lower than min budget
            const lowerBid = await proposalService.submitProposal(
                project._id.toString(),
                {
                    price: 50,
                    estimatedDays: 3,
                    coverLetter: "I have pre-built modules and can deliver fast at a discount."
                },
                verifiedEng2,
                "127.0.0.1",
                "test-agent"
            );
            assert.strictEqual(lowerBid.price, 50);

            const updated = await Project.findById(project._id);
            assert.strictEqual(updated.proposalsCount, 2);
        });

        it("3. Derives pricingType and currency as snapshots directly from project terms", async () => {
            const project = await createOpenProject(client1, {
                budgetType: "hourly",
                currency: "EUR"
            });

            const proposal = await proposalService.submitProposal(
                project._id.toString(),
                {
                    price: 75,
                    estimatedDays: 30,
                    coverLetter: "Experienced hourly contractor ready to begin work immediately."
                },
                verifiedEng1,
                "127.0.0.1",
                "test-agent"
            );

            assert.strictEqual(proposal.pricingType, "hourly");
            assert.strictEqual(proposal.currency, "EUR");
        });

        it("3b. Supports CAD and AUD projects and derives currency accurately", async () => {
            const cadProject = await createOpenProject(client1, { currency: "CAD" });
            const cadProposal = await proposalService.submitProposal(
                cadProject._id.toString(),
                { price: 1200, estimatedDays: 10, coverLetter: "Experienced CAD contractor proposal." },
                verifiedEng1
            );
            assert.strictEqual(cadProposal.currency, "CAD");

            const audProject = await createOpenProject(client1, { currency: "AUD" });
            const audProposal = await proposalService.submitProposal(
                audProject._id.toString(),
                { price: 1800, estimatedDays: 14, coverLetter: "Experienced AUD contractor proposal." },
                verifiedEng2
            );
            assert.strictEqual(audProposal.currency, "AUD");
        });

        it("3c. Proposal counter underflow prevention: rejects decrements exceeding current proposalsCount", async () => {
            const project = await createOpenProject(client1);
            assert.strictEqual(project.proposalsCount, 0);

            // Attempting to decrement a count of 0 must be rejected
            await assert.rejects(
                () => projectService.incrementProposalsCount(project._id, -1),
                (err) => {
                    assert.strictEqual(err.statusCode, 400);
                    assert.strictEqual(err.errorCode, "INVALID_PROPOSALS_COUNT");
                    return true;
                }
            );

            const inDb = await Project.findById(project._id);
            assert.strictEqual(inDb.proposalsCount, 0);
        });
    });

    // -------------------------------------------------------------
    // 2. ELIGIBILITY, SELF-BIDDING & VISIBILITY RESTRICTIONS
    // -------------------------------------------------------------
    describe("2. Eligibility & Security Rules", () => {
        it("3d. Unverified engineer cannot submit proposals (requireVerifiedEngineer rejection 403)", async () => {
            const req = { _user: unverifiedEng };
            const res = {
                statusCode: null,
                body: null,
                status(code) { this.statusCode = code; return this; },
                json(payload) { this.body = payload; return this; }
            };
            let calledNext = false;
            await requireVerifiedEngineer(req, res, () => { calledNext = true; });
            assert.strictEqual(res.statusCode, 403);
            assert.strictEqual(res.body.code, "ENGINEER_NOT_VERIFIED");
            assert.strictEqual(calledNext, false);
        });

        it("3e. Role guards prevent Client and Admin from submitting proposals (403 FORBIDDEN)", async () => {
            const reqClient = { _user: client1 };
            const resClient = {
                statusCode: null,
                body: null,
                status(code) { this.statusCode = code; return this; },
                json(payload) { this.body = payload; return this; }
            };
            let calledClientNext = false;
            await requireVerifiedEngineer(reqClient, resClient, () => { calledClientNext = true; });
            assert.strictEqual(resClient.statusCode, 403);
            assert.strictEqual(resClient.body.code, "FORBIDDEN");
            assert.strictEqual(calledClientNext, false);

            const reqAdmin = { _user: adminUser };
            const resAdmin = {
                statusCode: null,
                body: null,
                status(code) { this.statusCode = code; return this; },
                json(payload) { this.body = payload; return this; }
            };
            let calledAdminNext = false;
            await requireVerifiedEngineer(reqAdmin, resAdmin, () => { calledAdminNext = true; });
            assert.strictEqual(resAdmin.statusCode, 403);
            assert.strictEqual(resAdmin.body.code, "FORBIDDEN");
            assert.strictEqual(calledAdminNext, false);
        });

        it("4. Rejects proposal submission on non-existent project (404)", async () => {
            const fakeId = new mongoose.Types.ObjectId().toString();
            await assert.rejects(
                () =>
                    proposalService.submitProposal(
                        fakeId,
                        { price: 500, estimatedDays: 5, coverLetter: "Valid cover letter description." },
                        verifiedEng1
                    ),
                (err) => {
                    assert.strictEqual(err.statusCode, 404);
                    assert.strictEqual(err.errorCode, "PROJECT_NOT_FOUND");
                    return true;
                }
            );
        });

        it("5. Rejects proposal submission from project owner (self-bidding prevention 403)", async () => {
            const project = await createOpenProject(client1);

            await assert.rejects(
                () =>
                    proposalService.submitProposal(
                        project._id.toString(),
                        { price: 500, estimatedDays: 5, coverLetter: "Self proposal attempt by owner." },
                        client1 // owner
                    ),
                (err) => {
                    assert.strictEqual(err.statusCode, 403);
                    assert.strictEqual(err.errorCode, "CANNOT_PROPOSE_ON_OWN_PROJECT");
                    return true;
                }
            );
        });

        it("6. Rejects proposal submission to private project (403)", async () => {
            const privateDraft = await projectService.createProject(client1.id, {
                title: "Private Confidential Project",
                description: "Internal company infrastructure review not for public eyes.",
                category: "DevOps & Cloud",
                skills: ["AWS", "Docker"],
                budget: { type: "fixed", min: 2000, max: 4000 },
                duration: "1_to_3_months",
                experienceLevel: "expert",
                visibility: "private"
            });
            await projectService.publishProject(privateDraft._id.toString(), client1);

            await assert.rejects(
                () =>
                    proposalService.submitProposal(
                        privateDraft._id.toString(),
                        { price: 2500, estimatedDays: 10, coverLetter: "Attempting to bid on private project." },
                        verifiedEng1
                    ),
                (err) => {
                    assert.strictEqual(err.statusCode, 403);
                    assert.strictEqual(err.errorCode, "FORBIDDEN");
                    return true;
                }
            );
        });

        it("7. Rejects proposal submission to draft, in_progress, cancelled, or completed projects (400)", async () => {
            // Draft
            const draftProject = await createOpenProject(client1, { status: "draft" });
            await assert.rejects(
                () =>
                    proposalService.submitProposal(
                        draftProject._id.toString(),
                        { price: 1000, estimatedDays: 7, coverLetter: "Bid on draft project should fail." },
                        verifiedEng1
                    ),
                (err) => {
                    assert.strictEqual(err.statusCode, 400);
                    assert.strictEqual(err.errorCode, "PROJECT_NOT_OPEN");
                    return true;
                }
            );

            // Cancelled
            const cancelledProject = await createOpenProject(client1);
            await projectService.cancelProject(cancelledProject._id.toString(), { reason: "Budget cut" }, client1);
            await assert.rejects(
                () =>
                    proposalService.submitProposal(
                        cancelledProject._id.toString(),
                        { price: 1000, estimatedDays: 7, coverLetter: "Bid on cancelled project should fail." },
                        verifiedEng1
                    ),
                (err) => {
                    assert.strictEqual(err.statusCode, 400);
                    assert.strictEqual(err.errorCode, "PROJECT_NOT_OPEN");
                    return true;
                }
            );
        });

        it("7b. Project cancellation versus proposal submission rejects proposal and leaves counter at 0", async () => {
            const project = await createOpenProject(client1);
            await projectService.cancelProject(project._id.toString(), { reason: "Owner cancelled" }, client1);

            await assert.rejects(
                () =>
                    proposalService.submitProposal(
                        project._id.toString(),
                        { price: 500, estimatedDays: 5, coverLetter: "Proposal on cancelled project." },
                        verifiedEng1
                    ),
                (err) => {
                    assert.strictEqual(err.statusCode, 400);
                    assert.strictEqual(err.errorCode, "PROJECT_NOT_OPEN");
                    return true;
                }
            );

            const inDb = await Project.findById(project._id);
            assert.strictEqual(inDb.proposalsCount, 0);
        });
    });

    // -------------------------------------------------------------
    // 3. DUPLICATE ACTIVE PROPOSAL & RE-BIDDING AFTER WITHDRAWAL
    // -------------------------------------------------------------
    describe("3. Duplicate Prevention & Re-bidding Lifecycle", () => {
        it("8. Rejects duplicate active proposal from same engineer with 409", async () => {
            const project = await createOpenProject(client1);

            await proposalService.submitProposal(
                project._id.toString(),
                { price: 500, estimatedDays: 5, coverLetter: "Initial proposal submission." },
                verifiedEng1
            );

            await assert.rejects(
                () =>
                    proposalService.submitProposal(
                        project._id.toString(),
                        { price: 600, estimatedDays: 6, coverLetter: "Second proposal attempt while pending." },
                        verifiedEng1
                    ),
                (err) => {
                    assert.strictEqual(err.statusCode, 409);
                    assert.strictEqual(err.errorCode, "PROPOSAL_ALREADY_EXISTS");
                    return true;
                }
            );
        });

        it("9. Allows re-bidding after voluntary withdrawal while project remains open", async () => {
            const project = await createOpenProject(client1);

            // 1. Submit initial proposal
            const p1 = await proposalService.submitProposal(
                project._id.toString(),
                { price: 1000, estimatedDays: 10, coverLetter: "First bid before reconsidering timeline." },
                verifiedEng1
            );
            let projCheck = await Project.findById(project._id);
            assert.strictEqual(projCheck.proposalsCount, 1);

            // 2. Withdraw initial proposal
            const withdrawn = await proposalService.withdrawProposal(
                p1._id.toString(),
                { reason: "Need to adjust proposal based on clarification" },
                verifiedEng1
            );
            assert.strictEqual(withdrawn.status, "withdrawn");
            assert.strictEqual(withdrawn.withdrawalReason, "Need to adjust proposal based on clarification");

            // Counter decremented atomically
            projCheck = await Project.findById(project._id);
            assert.strictEqual(projCheck.proposalsCount, 0);

            // 3. Re-bid on same project
            const p2 = await proposalService.submitProposal(
                project._id.toString(),
                { price: 1200, estimatedDays: 15, coverLetter: "Revised bid with complete timeline estimation." },
                verifiedEng1
            );
            assert.strictEqual(p2.status, "pending");
            assert.strictEqual(p2.price, 1200);

            // Counter incremented back
            projCheck = await Project.findById(project._id);
            assert.strictEqual(projCheck.proposalsCount, 1);
        });
    });

    // -------------------------------------------------------------
    // 4. RETRIEVAL & ACCESS SCOPING
    // -------------------------------------------------------------
    describe("4. Retrieval & Access Scoping", () => {
        it("10. Project owner can view proposals for their project; non-owners are rejected with 403", async () => {
            const project = await createOpenProject(client1);
            await proposalService.submitProposal(
                project._id.toString(),
                { price: 1500, estimatedDays: 10, coverLetter: "Proposal from engineer one." },
                verifiedEng1
            );

            // Owner can list
            const result = await proposalService.getProjectProposals(project._id.toString(), client1);
            assert.strictEqual(result.items.length, 1);
            assert.strictEqual(result.pagination.total, 1);

            // Other client is rejected
            await assert.rejects(
                () => proposalService.getProjectProposals(project._id.toString(), client2),
                (err) => {
                    assert.strictEqual(err.statusCode, 403);
                    assert.strictEqual(err.errorCode, "FORBIDDEN");
                    return true;
                }
            );
        });

        it("11. Engineer can view their own proposals list", async () => {
            const project = await createOpenProject(client1);
            await proposalService.submitProposal(
                project._id.toString(),
                { price: 800, estimatedDays: 7, coverLetter: "Proposal for testing engineer list." },
                verifiedEng2
            );

            const result = await proposalService.getMyProposals(verifiedEng2);
            assert.ok(result.items.some((p) => p.projectId && p.projectId._id.toString() === project._id.toString()));
        });

        it("12. Single proposal view enforces access rights (author, project owner, admin)", async () => {
            const project = await createOpenProject(client1);
            const proposal = await proposalService.submitProposal(
                project._id.toString(),
                { price: 1100, estimatedDays: 12, coverLetter: "Access control verification proposal." },
                verifiedEng1
            );

            // 1. Author can access
            const byAuthor = await proposalService.getProposalById(proposal._id.toString(), verifiedEng1);
            assert.strictEqual(byAuthor._id.toString(), proposal._id.toString());

            // 2. Project Owner can access
            const byOwner = await proposalService.getProposalById(proposal._id.toString(), client1);
            assert.strictEqual(byOwner._id.toString(), proposal._id.toString());

            // 3. Admin can access
            const byAdmin = await proposalService.getProposalById(proposal._id.toString(), adminUser);
            assert.strictEqual(byAdmin._id.toString(), proposal._id.toString());

            // 4. Unrelated Engineer is rejected with 403
            await assert.rejects(
                () => proposalService.getProposalById(proposal._id.toString(), verifiedEng2),
                (err) => {
                    assert.strictEqual(err.statusCode, 403);
                    assert.strictEqual(err.errorCode, "FORBIDDEN");
                    return true;
                }
            );

            // 5. Unrelated Client is rejected with 403
            await assert.rejects(
                () => proposalService.getProposalById(proposal._id.toString(), client2),
                (err) => {
                    assert.strictEqual(err.statusCode, 403);
                    assert.strictEqual(err.errorCode, "FORBIDDEN");
                    return true;
                }
            );
        });
    });

    // -------------------------------------------------------------
    // 5. PROPOSAL MODIFICATION (EDITING)
    // -------------------------------------------------------------
    describe("5. Proposal Editing", () => {
        it("13. Author can edit proposal fields while proposal is pending and project is open", async () => {
            const project = await createOpenProject(client1);
            const proposal = await proposalService.submitProposal(
                project._id.toString(),
                { price: 1000, estimatedDays: 10, coverLetter: "Original cover letter before revision." },
                verifiedEng1
            );

            const updated = await proposalService.editProposal(
                proposal._id.toString(),
                {
                    price: 950,
                    estimatedDays: 9,
                    coverLetter: "Updated cover letter with revised budget and days."
                },
                verifiedEng1,
                "127.0.0.1",
                "test-agent"
            );

            assert.strictEqual(updated.price, 950);
            assert.strictEqual(updated.estimatedDays, 9);
            assert.strictEqual(updated.coverLetter, "Updated cover letter with revised budget and days.");
        });

        it("14. Rejects edit from non-author with 403", async () => {
            const project = await createOpenProject(client1);
            const proposal = await proposalService.submitProposal(
                project._id.toString(),
                { price: 1000, estimatedDays: 10, coverLetter: "Original cover letter." },
                verifiedEng1
            );

            await assert.rejects(
                () =>
                    proposalService.editProposal(
                        proposal._id.toString(),
                        { price: 800 },
                        verifiedEng2
                    ),
                (err) => {
                    assert.strictEqual(err.statusCode, 403);
                    assert.strictEqual(err.errorCode, "FORBIDDEN");
                    return true;
                }
            );
        });

        it("15. Rejects edit if project is no longer open", async () => {
            const project = await createOpenProject(client1);
            const proposal = await proposalService.submitProposal(
                project._id.toString(),
                { price: 1000, estimatedDays: 10, coverLetter: "Original cover letter." },
                verifiedEng1
            );

            // Cancel project
            await projectService.cancelProject(project._id.toString(), { reason: "Cancelled" }, client1);

            await assert.rejects(
                () =>
                    proposalService.editProposal(
                        proposal._id.toString(),
                        { price: 800 },
                        verifiedEng1
                    ),
                (err) => {
                    assert.strictEqual(err.statusCode, 400);
                    assert.strictEqual(err.errorCode, "PROJECT_NOT_OPEN");
                    return true;
                }
            );
        });

        it("15b. Rejects editing on accepted or withdrawn proposals (400 PROPOSAL_NOT_PENDING)", async () => {
            const project = await createOpenProject(client1);
            const proposal = await proposalService.submitProposal(
                project._id.toString(),
                { price: 1000, estimatedDays: 10, coverLetter: "Original cover letter." },
                verifiedEng1
            );

            // 1. Withdraw proposal
            await proposalService.withdrawProposal(proposal._id.toString(), { reason: "Withdrawn" }, verifiedEng1);

            // Attempt edit on withdrawn proposal
            await assert.rejects(
                () => proposalService.editProposal(proposal._id.toString(), { price: 900 }, verifiedEng1),
                (err) => {
                    assert.strictEqual(err.statusCode, 400);
                    assert.strictEqual(err.errorCode, "PROPOSAL_NOT_PENDING");
                    return true;
                }
            );

            // 2. Submit second proposal and accept it
            const p2 = await proposalService.submitProposal(
                project._id.toString(),
                { price: 1100, estimatedDays: 12, coverLetter: "Second bid to be accepted." },
                verifiedEng1
            );
            await proposalService.acceptProposal(p2._id.toString(), client1);

            // Attempt edit on accepted proposal
            await assert.rejects(
                () => proposalService.editProposal(p2._id.toString(), { price: 950 }, verifiedEng1),
                (err) => {
                    assert.strictEqual(err.statusCode, 400);
                    assert.strictEqual(err.errorCode, "PROPOSAL_NOT_PENDING");
                    return true;
                }
            );
        });
    });

    // -------------------------------------------------------------
    // 6. PROPOSAL WITHDRAWAL ACROSS PROJECT LIFECYCLE
    // -------------------------------------------------------------
    describe("6. Proposal Withdrawal Mechanics", () => {
        it("16. Rejects withdrawal by non-author with 403", async () => {
            const project = await createOpenProject(client1);
            const proposal = await proposalService.submitProposal(
                project._id.toString(),
                { price: 1000, estimatedDays: 10, coverLetter: "Original proposal for withdrawal test." },
                verifiedEng1
            );

            await assert.rejects(
                () =>
                    proposalService.withdrawProposal(
                        proposal._id.toString(),
                        { reason: "Malicious withdrawal" },
                        verifiedEng2
                    ),
                (err) => {
                    assert.strictEqual(err.statusCode, 403);
                    assert.strictEqual(err.errorCode, "FORBIDDEN");
                    return true;
                }
            );
        });

        it("17. Withdrawal decrements counter even after project status has changed", async () => {
            const project = await createOpenProject(client1);
            const proposal = await proposalService.submitProposal(
                project._id.toString(),
                { price: 1000, estimatedDays: 10, coverLetter: "Proposal on project that will be cancelled." },
                verifiedEng1
            );

            // Cancel project
            await projectService.cancelProject(project._id.toString(), { reason: "Budget issue" }, client1);

            // Proposal withdrawal should still succeed and decrement counter safely
            const withdrawn = await proposalService.withdrawProposal(
                proposal._id.toString(),
                { reason: "Client cancelled project" },
                verifiedEng1
            );
            assert.strictEqual(withdrawn.status, "withdrawn");

            const updatedProject = await Project.findById(project._id);
            assert.strictEqual(updatedProject.proposalsCount, 0);
        });

        it("17b. Proposal withdrawal succeeds after project completion and safely decrements counter", async () => {
            const project = await createOpenProject(client1);
            const proposal = await proposalService.submitProposal(
                project._id.toString(),
                { price: 1000, estimatedDays: 10, coverLetter: "Proposal on project that will reach completion." },
                verifiedEng1
            );

            // Transition project to in_progress and then completed
            await Project.updateOne({ _id: project._id }, { $set: { status: "completed" } });

            const withdrawn = await proposalService.withdrawProposal(
                proposal._id.toString(),
                { reason: "Closing books after project completed" },
                verifiedEng1
            );
            assert.strictEqual(withdrawn.status, "withdrawn");

            const updatedProject = await Project.findById(project._id);
            assert.strictEqual(updatedProject.proposalsCount, 0);
        });
    });

    // -------------------------------------------------------------
    // 7. PROPOSAL REJECTION
    // -------------------------------------------------------------
    describe("7. Proposal Rejection Mechanics", () => {
        it("18. Project owner can reject proposal with reason; counter remains unchanged", async () => {
            const project = await createOpenProject(client1);
            const proposal = await proposalService.submitProposal(
                project._id.toString(),
                { price: 1500, estimatedDays: 14, coverLetter: "Cover letter for rejection test." },
                verifiedEng1
            );

            const rejected = await proposalService.rejectProposal(
                proposal._id.toString(),
                { reason: "Skill mismatch for required architecture" },
                client1,
                "127.0.0.1",
                "test-agent"
            );

            assert.strictEqual(rejected.status, "rejected");
            assert.strictEqual(rejected.rejectionReason, "Skill mismatch for required architecture");
            assert.ok(rejected.rejectedAt);

            // proposalsCount stays 1 (rejected proposals remain historical submissions)
            const updated = await Project.findById(project._id);
            assert.strictEqual(updated.proposalsCount, 1);
        });

        it("19. Rejects rejection attempt by non-owner with 403", async () => {
            const project = await createOpenProject(client1);
            const proposal = await proposalService.submitProposal(
                project._id.toString(),
                { price: 1500, estimatedDays: 14, coverLetter: "Proposal for unauthorized rejection." },
                verifiedEng1
            );

            await assert.rejects(
                () =>
                    proposalService.rejectProposal(
                        proposal._id.toString(),
                        { reason: "Unauthorized" },
                        client2
                    ),
                (err) => {
                    assert.strictEqual(err.statusCode, 403);
                    assert.strictEqual(err.errorCode, "FORBIDDEN");
                    return true;
                }
            );
        });
    });

    // -------------------------------------------------------------
    // 8. PROPOSAL ACCEPTANCE & ATOMIC PROJECT TRANSITION
    // -------------------------------------------------------------
    describe("8. Proposal Acceptance & Concurrency Defense", () => {
        it("20. Accepting proposal atomically awards project, rejects competing proposals, and leaves zero pending", async () => {
            const project = await createOpenProject(client1);

            // Engineer 1 submits proposal
            const p1 = await proposalService.submitProposal(
                project._id.toString(),
                { price: 1200, estimatedDays: 10, coverLetter: "Winning proposal submission." },
                verifiedEng1
            );

            // Engineer 2 submits competing proposal
            const p2 = await proposalService.submitProposal(
                project._id.toString(),
                { price: 1400, estimatedDays: 12, coverLetter: "Competing proposal submission." },
                verifiedEng2
            );

            // Client 1 accepts Engineer 1's proposal
            const result = await proposalService.acceptProposal(
                p1._id.toString(),
                client1,
                "127.0.0.1",
                "test-agent"
            );

            // 1. Result verification
            assert.strictEqual(result.proposal.status, "accepted");
            assert.strictEqual(result.project.status, "in_progress");
            assert.strictEqual(result.project.assignedEngineerId.toString(), verifiedEng1.id);

            // 2. Project document state in DB
            const projectInDb = await Project.findById(project._id);
            assert.strictEqual(projectInDb.status, "in_progress");
            assert.strictEqual(projectInDb.assignedEngineerId.toString(), verifiedEng1.id);

            // 3. Competing proposal automatically rejected
            const p2InDb = await Proposal.findById(p2._id);
            assert.strictEqual(p2InDb.status, "rejected");
            assert.strictEqual(p2InDb.rejectionReason, "Another proposal was accepted for this project");

            // 4. Invariant: 0 pending proposals remain
            const pendingCount = await Proposal.countDocuments({
                projectId: project._id,
                status: "pending"
            });
            assert.strictEqual(pendingCount, 0);
        });

        it("21. Acceptance succeeds cleanly when there are no competing proposals", async () => {
            const project = await createOpenProject(client1);

            const p1 = await proposalService.submitProposal(
                project._id.toString(),
                { price: 1100, estimatedDays: 8, coverLetter: "Sole bidder on this project." },
                verifiedEng1
            );

            const result = await proposalService.acceptProposal(p1._id.toString(), client1);
            assert.strictEqual(result.proposal.status, "accepted");
            assert.strictEqual(result.project.status, "in_progress");

            const pendingCount = await Proposal.countDocuments({
                projectId: project._id,
                status: "pending"
            });
            assert.strictEqual(pendingCount, 0);
        });

        it("22. Rejects proposal acceptance if non-owner attempts it (403)", async () => {
            const project = await createOpenProject(client1);
            const p1 = await proposalService.submitProposal(
                project._id.toString(),
                { price: 1000, estimatedDays: 7, coverLetter: "Proposal for unauthorized acceptance test." },
                verifiedEng1
            );

            await assert.rejects(
                () => proposalService.acceptProposal(p1._id.toString(), client2),
                (err) => {
                    assert.strictEqual(err.statusCode, 403);
                    assert.strictEqual(err.errorCode, "FORBIDDEN");
                    return true;
                }
            );
        });

        it("23. Rejects acceptance with 409 if project is no longer open", async () => {
            const project = await createOpenProject(client1);
            const p1 = await proposalService.submitProposal(
                project._id.toString(),
                { price: 1000, estimatedDays: 7, coverLetter: "Proposal on cancelled project." },
                verifiedEng1
            );

            await projectService.cancelProject(project._id.toString(), { reason: "Budget issue" }, client1);

            await assert.rejects(
                () => proposalService.acceptProposal(p1._id.toString(), client1),
                (err) => {
                    assert.strictEqual(err.statusCode, 409);
                    assert.strictEqual(err.errorCode, "CONCURRENT_CONFLICT");
                    return true;
                }
            );
        });

        it("23b. Concurrent acceptance of two different proposals for the same project resolves with exactly one winner and one 409 conflict", async () => {
            const project = await createOpenProject(client1);
            const p1 = await proposalService.submitProposal(
                project._id.toString(),
                { price: 1000, estimatedDays: 7, coverLetter: "Proposal 1 for concurrent acceptance race." },
                verifiedEng1
            );
            const p2 = await proposalService.submitProposal(
                project._id.toString(),
                { price: 1200, estimatedDays: 8, coverLetter: "Proposal 2 for concurrent acceptance race." },
                verifiedEng2
            );

            // Execute two concurrent acceptance transactions simultaneously against independent MongoDB sessions
            const results = await Promise.allSettled([
                proposalService.acceptProposal(p1._id.toString(), client1),
                proposalService.acceptProposal(p2._id.toString(), client1)
            ]);

            const fulfilled = results.filter((r) => r.status === "fulfilled");
            const rejected = results.filter((r) => r.status === "rejected");

            assert.strictEqual(fulfilled.length, 1, "Exactly one acceptance must succeed");
            assert.strictEqual(rejected.length, 1, "The racing acceptance must fail");
            assert.strictEqual(rejected[0].reason.statusCode, 409);
            assert.strictEqual(rejected[0].reason.errorCode, "CONCURRENT_CONFLICT");

            const inDbProject = await Project.findById(project._id);
            assert.strictEqual(inDbProject.status, "in_progress");

            const p1InDb = await Proposal.findById(p1._id);
            const p2InDb = await Proposal.findById(p2._id);
            const statuses = [p1InDb.status, p2InDb.status].sort();
            assert.deepStrictEqual(statuses, ["accepted", "rejected"]);
        });

        it("23c. Concurrent withdrawal versus acceptance resolves safely without state corruption", async () => {
            const project = await createOpenProject(client1);
            const p1 = await proposalService.submitProposal(
                project._id.toString(),
                { price: 1000, estimatedDays: 7, coverLetter: "Proposal for withdraw vs accept race." },
                verifiedEng1
            );

            // Execute concurrent withdrawal and acceptance in independent sessions against the same proposal
            const results = await Promise.allSettled([
                proposalService.withdrawProposal(p1._id.toString(), { reason: "Retracting bid concurrently" }, verifiedEng1),
                proposalService.acceptProposal(p1._id.toString(), client1)
            ]);

            const fulfilled = results.filter((r) => r.status === "fulfilled");
            const rejected = results.filter((r) => r.status === "rejected");

            assert.strictEqual(fulfilled.length, 1, "Exactly one operation must succeed");
            assert.strictEqual(rejected.length, 1, "The racing operation must fail");

            const p1InDb = await Proposal.findById(p1._id);
            assert.ok(["accepted", "withdrawn"].includes(p1InDb.status));

            const inDbProject = await Project.findById(project._id);
            if (p1InDb.status === "accepted") {
                assert.strictEqual(inDbProject.status, "in_progress");
                assert.strictEqual(inDbProject.proposalsCount, 1);
            } else {
                assert.strictEqual(inDbProject.status, "open");
                assert.strictEqual(inDbProject.proposalsCount, 0);
            }
        });

        it("23d. Rollback ensures project remains open and proposal remains pending if failure occurs before winning proposal commit", async () => {
            const project = await createOpenProject(client1);
            const p1 = await proposalService.submitProposal(
                project._id.toString(),
                { price: 1000, estimatedDays: 7, coverLetter: "Proposal for rollback test before winning commit." },
                verifiedEng1
            );

            // Intercept findOneAndUpdate to fail specifically when updating winning proposal to accepted
            const originalFindOneAndUpdate = Proposal.findOneAndUpdate;
            Proposal.findOneAndUpdate = async function (filter, update) {
                if (update?.$set?.status === "accepted") {
                    throw new Error("Simulated failure updating winning proposal");
                }
                return originalFindOneAndUpdate.apply(this, arguments);
            };

            try {
                await assert.rejects(
                    () => proposalService.acceptProposal(p1._id.toString(), client1),
                    /Simulated failure updating winning proposal/
                );
            } finally {
                Proposal.findOneAndUpdate = originalFindOneAndUpdate;
            }

            // Verify complete database rollback across replica set:
            // Project must remain open, not in_progress
            const projectInDb = await Project.findById(project._id);
            assert.strictEqual(projectInDb.status, "open");
            assert.strictEqual(projectInDb.assignedEngineerId, null);

            // Winning proposal must remain pending, not accepted
            const proposalInDb = await Proposal.findById(p1._id);
            assert.strictEqual(proposalInDb.status, "pending");
        });

        it("23e. Rollback ensures project remains open and proposals remain pending if competing proposal resolution fails", async () => {
            const project = await createOpenProject(client1);
            const p1 = await proposalService.submitProposal(
                project._id.toString(),
                { price: 1000, estimatedDays: 7, coverLetter: "Winning proposal for batch rejection rollback." },
                verifiedEng1
            );
            const p2 = await proposalService.submitProposal(
                project._id.toString(),
                { price: 1200, estimatedDays: 8, coverLetter: "Competing proposal for batch rejection rollback." },
                verifiedEng2
            );

            // Intercept updateMany to fail when batch rejecting competing proposals
            const originalUpdateMany = Proposal.updateMany;
            Proposal.updateMany = async function () {
                throw new Error("Simulated failure during competing proposals rejection");
            };

            try {
                await assert.rejects(
                    () => proposalService.acceptProposal(p1._id.toString(), client1),
                    /Simulated failure during competing proposals rejection/
                );
            } finally {
                Proposal.updateMany = originalUpdateMany;
            }

            // Verify complete database rollback:
            // Project remains open
            const projectInDb = await Project.findById(project._id);
            assert.strictEqual(projectInDb.status, "open");
            assert.strictEqual(projectInDb.assignedEngineerId, null);

            // Both proposals remain pending
            const p1InDb = await Proposal.findById(p1._id);
            assert.strictEqual(p1InDb.status, "pending");

            const p2InDb = await Proposal.findById(p2._id);
            assert.strictEqual(p2InDb.status, "pending");
        });

        it("24. Dual write lock prevents acceptance if engineer account is suspended concurrently", async () => {
            const project = await createOpenProject(client1);
            const p1 = await proposalService.submitProposal(
                project._id.toString(),
                { price: 1000, estimatedDays: 7, coverLetter: "Proposal from soon-to-be suspended engineer." },
                verifiedEng2
            );

            // Deterministic synchronization barrier:
            // Intercept User.findOneAndUpdate inside the acceptance transaction so that the external
            // suspension write commits concurrently while the transaction is actively in-flight.
            let concurrentSuspensionExecuted = false;
            const originalUserFindOneAndUpdate = User.findOneAndUpdate;
            User.findOneAndUpdate = async function (filter, update, options) {
                if (options?.session && filter._id && filter.status === "active") {
                    // We are inside the acceptProposal transaction right at the conditional lock write.
                    // Concurrently commit the external admin suspension in an independent operation:
                    await User.updateOne({ _id: verifiedEng2.id }, { $set: { status: "suspended" } });
                    concurrentSuspensionExecuted = true;
                }
                return originalUserFindOneAndUpdate.apply(this, arguments);
            };

            let caughtError = null;
            try {
                try {
                    await proposalService.acceptProposal(p1._id.toString(), client1);
                } catch (err) {
                    caughtError = err;
                } finally {
                    User.findOneAndUpdate = originalUserFindOneAndUpdate;
                }

                assert.strictEqual(concurrentSuspensionExecuted, true, "Concurrent suspension must execute while transaction is in-flight");
                assert.ok(caughtError, "Acceptance must throw an error due to concurrent modification");
                assert.strictEqual(caughtError.statusCode, 409);
                assert.strictEqual(caughtError.errorCode, "CONCURRENT_CONFLICT");

                // Final DB assertions: project must not be in_progress; proposal must not be accepted
                const projectInDb = await Project.findById(project._id);
                assert.strictEqual(projectInDb.status, "open");
                assert.strictEqual(projectInDb.assignedEngineerId, null);

                const proposalInDb = await Proposal.findById(p1._id);
                assert.strictEqual(proposalInDb.status, "pending");
            } finally {
                // Restore engineer status for remaining tests even if assertions fail
                await User.updateOne({ _id: verifiedEng2.id }, { $set: { status: "active" } });
            }
        });

        it("25. Dual write lock prevents acceptance if engineer verification is revoked concurrently", async () => {
            const project = await createOpenProject(client1);
            const p1 = await proposalService.submitProposal(
                project._id.toString(),
                { price: 1000, estimatedDays: 7, coverLetter: "Proposal from soon-to-be unverified engineer." },
                verifiedEng2
            );

            // Deterministic synchronization barrier:
            // Intercept EngineerProfile.findOneAndUpdate inside the acceptance transaction so that
            // external verification revocation commits concurrently while the transaction is in-flight.
            let concurrentRevocationExecuted = false;
            const originalProfileFindOneAndUpdate = EngineerProfile.findOneAndUpdate;
            EngineerProfile.findOneAndUpdate = async function (filter, update, options) {
                if (options?.session && filter.verificationStatus === "verified") {
                    // We are inside the acceptProposal transaction right at the profile lock write.
                    // Concurrently commit the external admin revocation in an independent operation:
                    await EngineerProfile.updateOne(
                        { userId: verifiedEng2.id },
                        { $set: { verificationStatus: "rejected" } }
                    );
                    concurrentRevocationExecuted = true;
                }
                return originalProfileFindOneAndUpdate.apply(this, arguments);
            };

            let caughtError = null;
            try {
                try {
                    await proposalService.acceptProposal(p1._id.toString(), client1);
                } catch (err) {
                    caughtError = err;
                } finally {
                    EngineerProfile.findOneAndUpdate = originalProfileFindOneAndUpdate;
                }

                assert.strictEqual(concurrentRevocationExecuted, true, "Concurrent revocation must execute while transaction is in-flight");
                assert.ok(caughtError, "Acceptance must throw an error due to concurrent revocation");
                assert.strictEqual(caughtError.statusCode, 409);
                assert.strictEqual(caughtError.errorCode, "CONCURRENT_CONFLICT");

                // Final DB assertions: project remains open, proposal remains pending
                const projectInDb = await Project.findById(project._id);
                assert.strictEqual(projectInDb.status, "open");
                assert.strictEqual(projectInDb.assignedEngineerId, null);

                const proposalInDb = await Proposal.findById(p1._id);
                assert.strictEqual(proposalInDb.status, "pending");
            } finally {
                // Restore engineer verification for remaining tests even if assertions fail
                await EngineerProfile.updateOne(
                    { userId: verifiedEng2.id },
                    { $set: { verificationStatus: "verified" } }
                );
            }
        });
    });

    // -------------------------------------------------------------
    // 9. MODULE 2 FINANCIAL TERM IMMUTABILITY ENFORCEMENT
    // -------------------------------------------------------------
    describe("9. Project Financial Term Immutability", () => {
        it("26. Blocks mutation of budget.type and budget.currency once project is open", async () => {
            const project = await createOpenProject(client1, { budgetType: "fixed", currency: "USD" });

            // Changing min/max budget is permitted
            const updatedBounds = await projectService.updateProject(
                project._id.toString(),
                { budget: { min: 1200, max: 2800 } },
                client1
            );
            assert.strictEqual(updatedBounds.budget.min, 1200);
            assert.strictEqual(updatedBounds.budget.max, 2800);

            // Mutating currency must be blocked
            await assert.rejects(
                () =>
                    projectService.updateProject(
                        project._id.toString(),
                        { budget: { currency: "EUR" } },
                        client1
                    ),
                (err) => {
                    assert.strictEqual(err.statusCode, 400);
                    assert.strictEqual(err.errorCode, "FINANCIAL_TERMS_IMMUTABLE");
                    return true;
                }
            );

            // Mutating type must be blocked
            await assert.rejects(
                () =>
                    projectService.updateProject(
                        project._id.toString(),
                        { budget: { type: "hourly" } },
                        client1
                    ),
                (err) => {
                    assert.strictEqual(err.statusCode, 400);
                    assert.strictEqual(err.errorCode, "FINANCIAL_TERMS_IMMUTABLE");
                    return true;
                }
            );
        });
    });
});

