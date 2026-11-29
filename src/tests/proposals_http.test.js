const { describe, it, before, after } = require("node:test");
const assert = require("node:assert");
const crypto = require("node:crypto");
const mongoose = require("mongoose");
const { HttpTestClient } = require("./http_helpers");
const User = require("../models/User");
const EngineerProfile = require("../models/EngineerProfile");
const { Project } = require("../models/Project");
const { Proposal } = require("../models/Proposal");
const { Contract } = require("../models/Contract");
const AuditLog = require("../models/AuditLog");
const jwtService = require("../utils/jwtService");
const hashService = require("../utils/hashService");

describe("HTTP Integration Test Suite — Proposals & Offers Management", () => {
    let client;
    const testTimestamp = Date.now();

    // User identities
    let adminUser = null;
    let client1User = null;
    let client2User = null;
    let verifiedEng1User = null;
    let verifiedEng2User = null;
    let unverifiedEngUser = null;

    let adminToken = null;
    let client1Token = null;
    let client2Token = null;
    let verifiedEng1Token = null;
    let verifiedEng2Token = null;
    let unverifiedEngToken = null;

    function generateAccessToken(user) {
        return jwtService.signAccessToken({
            sub: user._id.toString(),
            role: user.role,
            v: user.tokenVersion,
            sid: new mongoose.Types.ObjectId().toString()
        });
    }

    // Helper for valid project payload
    function getValidProjectPayload(overrides = {}) {
        return {
            title: `Enterprise Portal Solution ${Date.now()}_${Math.floor(Math.random() * 1000)}`,
            description: "A comprehensive enterprise portal built with Node.js and React with high availability.",
            category: "Web Development",
            skills: ["Node.js", "React", "MongoDB"],
            budget: {
                type: "fixed",
                min: 500,
                max: 2000,
                currency: "USD"
            },
            duration: "1_to_3_months",
            experienceLevel: "intermediate",
            visibility: "public",
            status: "open",
            ...overrides
        };
    }

    // Helper for valid proposal payload
    function getValidProposalPayload(overrides = {}) {
        return {
            price: 750,
            estimatedDays: 14,
            coverLetter: "I have extensive production experience building full-stack platforms and can deliver this reliably.",
            attachmentUrls: ["https://example.com/portfolio-demo.pdf"],
            ...overrides
        };
    }

    before(async () => {
        if (mongoose.connection.readyState !== 1) {
            await mongoose.connect(
                process.env.MONGODB_URL || "mongodb://127.0.0.1:27018/test_freelance_db?directConnection=true"
            );
        }

        client = new HttpTestClient();
        await client.start();

        // Ensure indexes are active
        await Proposal.syncIndexes();
        await Project.syncIndexes();
        await Contract.syncIndexes();

        const hashedPassword = await hashService.hash("TestPass123!");

        // 1. Admin
        adminUser = await User.create({
            name: "Proposal Admin",
            email: `admin.prop.${testTimestamp}@example.com`,
            password: hashedPassword,
            role: "Admin",
            status: "active",
            tokenVersion: 0,
            sessionSequence: 0
        });
        adminToken = generateAccessToken(adminUser);

        // 2. Client 1 (Primary Project Owner)
        client1User = await User.create({
            name: "Primary Proposal Client",
            email: `client1.prop.${testTimestamp}@example.com`,
            password: hashedPassword,
            role: "Client",
            status: "active",
            tokenVersion: 0,
            sessionSequence: 0
        });
        client1Token = generateAccessToken(client1User);

        // 3. Client 2 (Secondary Client / Non-Owner)
        client2User = await User.create({
            name: "Secondary Proposal Client",
            email: `client2.prop.${testTimestamp}@example.com`,
            password: hashedPassword,
            role: "Client",
            status: "active",
            tokenVersion: 0,
            sessionSequence: 0
        });
        client2Token = generateAccessToken(client2User);

        // 4. Verified Engineer 1 (Primary Bidder)
        verifiedEng1User = await User.create({
            name: "Verified Engineer One",
            email: `eng1.prop.${testTimestamp}@example.com`,
            password: hashedPassword,
            role: "Engineer",
            status: "active",
            tokenVersion: 0,
            sessionSequence: 0
        });
        await EngineerProfile.create({
            userId: verifiedEng1User._id,
            bio: "Principal Full-Stack Engineer with 12+ years experience",
            skills: ["Node.js", "Express", "MongoDB", "React"],
            hourlyRate: 90,
            verificationStatus: "verified"
        });
        verifiedEng1Token = generateAccessToken(verifiedEng1User);

        // 5. Verified Engineer 2 (Competing Bidder)
        verifiedEng2User = await User.create({
            name: "Verified Engineer Two",
            email: `eng2.prop.${testTimestamp}@example.com`,
            password: hashedPassword,
            role: "Engineer",
            status: "active",
            tokenVersion: 0,
            sessionSequence: 0
        });
        await EngineerProfile.create({
            userId: verifiedEng2User._id,
            bio: "Senior Distributed Systems Engineer",
            skills: ["Node.js", "TypeScript", "AWS"],
            hourlyRate: 100,
            verificationStatus: "verified"
        });
        verifiedEng2Token = generateAccessToken(verifiedEng2User);

        // 6. Unverified Engineer
        unverifiedEngUser = await User.create({
            name: "Unverified Engineer",
            email: `unverified.prop.${testTimestamp}@example.com`,
            password: hashedPassword,
            role: "Engineer",
            status: "active",
            tokenVersion: 0,
            sessionSequence: 0
        });
        await EngineerProfile.create({
            userId: unverifiedEngUser._id,
            bio: "Junior Web Developer",
            skills: ["JavaScript", "HTML"],
            hourlyRate: 25,
            verificationStatus: "unverified"
        });
        unverifiedEngToken = generateAccessToken(unverifiedEngUser);
    });

    after(async () => {
        if (client) {
            await client.stop();
        }

        const userIds = [
            adminUser?._id,
            client1User?._id,
            client2User?._id,
            verifiedEng1User?._id,
            verifiedEng2User?._id,
            unverifiedEngUser?._id
        ].filter(Boolean);

        const projectIds = await Project.find({ ownerId: { $in: userIds } }).distinct("_id");

        await Contract.deleteMany({
            $or: [{ clientId: { $in: userIds } }, { engineerId: { $in: userIds } }, { projectId: { $in: projectIds } }]
        });
        await Proposal.deleteMany({
            $or: [{ engineerId: { $in: userIds } }, { projectId: { $in: projectIds } }]
        });
        await Project.deleteMany({ _id: { $in: projectIds } });
        await EngineerProfile.deleteMany({ userId: { $in: userIds } });
        await AuditLog.deleteMany({
            $or: [{ actorId: { $in: userIds } }, { targetUserId: { $in: userIds } }]
        });
        await User.deleteMany({ _id: { $in: userIds } });

        await mongoose.connection.close();
    });

    // =========================================================================
    // SECTION A: Proposal Submission
    // =========================================================================
    describe("Section A: Proposal Submission", () => {
        let openProject = null;
        let draftProject = null;
        let privateProject = null;
        let cancelledProject = null;
        let submittedProposal = null;

        before(async () => {
            // Seed Open Public Project
            const resOpen = await client.post(
                "/projects",
                getValidProjectPayload({ title: `Open Public Target ${Date.now()}` }),
                { token: client1Token }
            );
            openProject = resOpen.body.data.project;

            // Seed Draft Project
            const resDraft = await client.post(
                "/projects",
                getValidProjectPayload({ title: `Draft Target ${Date.now()}`, status: "draft" }),
                { token: client1Token }
            );
            draftProject = resDraft.body.data.project;

            // Seed Private Project
            const resPrivate = await client.post(
                "/projects",
                getValidProjectPayload({ title: `Private Target ${Date.now()}`, visibility: "private" }),
                { token: client1Token }
            );
            privateProject = resPrivate.body.data.project;

            // Seed Cancelled Project
            const resCancelled = await client.post(
                "/projects",
                getValidProjectPayload({ title: `Cancelled Target ${Date.now()}` }),
                { token: client1Token }
            );
            cancelledProject = resCancelled.body.data.project;
            await client.post(`/projects/${cancelledProject._id}/cancel`, { reason: "Initial cancellation" }, { token: client1Token });
        });

        it("1. Verified Engineer submits valid proposal to open public project (HTTP 201)", async () => {
            const payload = getValidProposalPayload({ price: 800 });
            const res = await client.post(`/projects/${openProject._id}/proposals`, payload, {
                token: verifiedEng1Token
            });

            assert.strictEqual(res.status, 201);
            assert.strictEqual(res.body.success, true);
            assert.strictEqual(res.body.message, "Proposal submitted successfully");

            const prop = res.body.data.proposal;
            assert.ok(prop._id);
            assert.strictEqual(prop.projectId, openProject._id);
            assert.strictEqual(prop.engineerId, verifiedEng1User._id.toString());
            assert.strictEqual(prop.price, 800);
            assert.strictEqual(prop.pricingType, openProject.budget.type);
            assert.strictEqual(prop.currency, openProject.budget.currency);
            assert.strictEqual(prop.status, "pending");
            assert.deepStrictEqual(prop.attachmentUrls, payload.attachmentUrls);

            submittedProposal = prop;
        });

        it("2. Database persistence verification for submitted proposal", async () => {
            assert.ok(submittedProposal);
            const dbProp = await Proposal.findById(submittedProposal._id);
            assert.ok(dbProp);
            assert.strictEqual(dbProp.engineerId.toString(), verifiedEng1User._id.toString());
            assert.strictEqual(dbProp.projectId.toString(), openProject._id);
            assert.strictEqual(dbProp.status, "pending");
            assert.strictEqual(dbProp.price, 800);
            assert.strictEqual(dbProp.pricingType, "fixed");
            assert.strictEqual(dbProp.currency, "USD");
        });

        it("3. Project proposalsCount increments atomically", async () => {
            const dbProject = await Project.findById(openProject._id);
            assert.strictEqual(dbProject.proposalsCount, 1);
        });

        it("4. Audit log verification for proposal submission", async () => {
            const log = await AuditLog.findOne({
                action: "proposal.submitted",
                "metadata.proposalId": new mongoose.Types.ObjectId(submittedProposal._id)
            });
            assert.ok(log);
            assert.strictEqual(log.actorId.toString(), verifiedEng1User._id.toString());
            assert.strictEqual(log.targetUserId.toString(), client1User._id.toString());
            assert.strictEqual(log.metadata.price, 800);
        });

        it("5. Guest cannot submit proposal (HTTP 401 UNAUTHORIZED)", async () => {
            const res = await client.post(`/projects/${openProject._id}/proposals`, getValidProposalPayload());
            assert.strictEqual(res.status, 401);
            assert.strictEqual(res.body.success, false);
            assert.strictEqual(res.body.code, "UNAUTHORIZED");
        });

        it("6. Client cannot submit proposal (HTTP 403 Forbidden)", async () => {
            const res = await client.post(
                `/projects/${openProject._id}/proposals`,
                getValidProposalPayload(),
                { token: client2Token }
            );
            assert.strictEqual(res.status, 403);
            assert.strictEqual(res.body.success, false);
            assert.ok(res.body.message.includes("Forbidden"));
        });

        it("7. Unverified Engineer cannot submit proposal (HTTP 403 ENGINEER_NOT_VERIFIED)", async () => {
            const res = await client.post(
                `/projects/${openProject._id}/proposals`,
                getValidProposalPayload(),
                { token: unverifiedEngToken }
            );
            assert.strictEqual(res.status, 403);
            assert.strictEqual(res.body.success, false);
            assert.strictEqual(res.body.code, "ENGINEER_NOT_VERIFIED");
            assert.strictEqual(res.body.verificationStatus, "unverified");
        });

        it("8. Suspended Engineer is rejected (HTTP 401 UNAUTHORIZED)", async () => {
            // Temporarily suspend verifiedEng2User
            await User.updateOne({ _id: verifiedEng2User._id }, { $set: { status: "suspended", tokenVersion: 1 } });

            const res = await client.post(
                `/projects/${openProject._id}/proposals`,
                getValidProposalPayload(),
                { token: verifiedEng2Token } // uses tokenVersion 0
            );
            assert.strictEqual(res.status, 401);
            assert.strictEqual(res.body.success, false);

            // Restore verifiedEng2User
            await User.updateOne({ _id: verifiedEng2User._id }, { $set: { status: "active", tokenVersion: 0 } });
        });

        it("9. Second pending proposal by same engineer is rejected (HTTP 409 PROPOSAL_ALREADY_EXISTS)", async () => {
            const res = await client.post(
                `/projects/${openProject._id}/proposals`,
                getValidProposalPayload({ price: 950 }),
                { token: verifiedEng1Token }
            );
            assert.strictEqual(res.status, 409);
            assert.strictEqual(res.body.success, false);
            assert.strictEqual(res.body.code, "PROPOSAL_ALREADY_EXISTS");
        });

        it("10. Proposal to draft project is rejected (HTTP 400 PROJECT_NOT_OPEN)", async () => {
            const res = await client.post(
                `/projects/${draftProject._id}/proposals`,
                getValidProposalPayload(),
                { token: verifiedEng2Token }
            );
            assert.strictEqual(res.status, 400);
            assert.strictEqual(res.body.success, false);
            assert.strictEqual(res.body.code, "PROJECT_NOT_OPEN");
        });

        it("11. Proposal to private project is rejected (HTTP 403 FORBIDDEN)", async () => {
            const res = await client.post(
                `/projects/${privateProject._id}/proposals`,
                getValidProposalPayload(),
                { token: verifiedEng2Token }
            );
            assert.strictEqual(res.status, 403);
            assert.strictEqual(res.body.success, false);
            assert.strictEqual(res.body.code, "FORBIDDEN");
        });

        it("12. Proposal to cancelled project is rejected (HTTP 400 PROJECT_NOT_OPEN)", async () => {
            const res = await client.post(
                `/projects/${cancelledProject._id}/proposals`,
                getValidProposalPayload(),
                { token: verifiedEng2Token }
            );
            assert.strictEqual(res.status, 400);
            assert.strictEqual(res.body.success, false);
            assert.strictEqual(res.body.code, "PROJECT_NOT_OPEN");
        });

        it("13. Validation: Price less than $5 returns HTTP 400", async () => {
            const res = await client.post(
                `/projects/${openProject._id}/proposals`,
                getValidProposalPayload({ price: 2 }),
                { token: verifiedEng2Token }
            );
            assert.strictEqual(res.status, 400);
            assert.strictEqual(res.body.success, false);
        });

        it("14. Validation: Estimated days not integer or <= 0 returns HTTP 400", async () => {
            const res = await client.post(
                `/projects/${openProject._id}/proposals`,
                getValidProposalPayload({ estimatedDays: 0 }),
                { token: verifiedEng2Token }
            );
            assert.strictEqual(res.status, 400);
            assert.strictEqual(res.body.success, false);
        });

        it("15. Validation: Cover letter shorter than 20 characters returns HTTP 400", async () => {
            const res = await client.post(
                `/projects/${openProject._id}/proposals`,
                getValidProposalPayload({ coverLetter: "Too short cover" }),
                { token: verifiedEng2Token }
            );
            assert.strictEqual(res.status, 400);
            assert.strictEqual(res.body.success, false);
        });

        it("16. Validation: Non-http/https attachment URLs returns HTTP 400", async () => {
            const res = await client.post(
                `/projects/${openProject._id}/proposals`,
                getValidProposalPayload({ attachmentUrls: ["ftp://invalid-url.com"] }),
                { token: verifiedEng2Token }
            );
            assert.strictEqual(res.status, 400);
            assert.strictEqual(res.body.success, false);
        });

        it("17. Validation: Unknown fields rejected by strict schema (HTTP 400)", async () => {
            const res = await client.post(
                `/projects/${openProject._id}/proposals`,
                getValidProposalPayload({ injectedCurrency: "EUR" }),
                { token: verifiedEng2Token }
            );
            assert.strictEqual(res.status, 400);
            assert.strictEqual(res.body.success, false);
        });
    });

    // =========================================================================
    // SECTION B: Proposal Listing and Access
    // =========================================================================
    describe("Section B: Proposal Listing and Access", () => {
        let listingProject = null;
        let proposalA = null;
        let proposalB = null;

        before(async () => {
            // Seed Project for listing tests
            const resProject = await client.post(
                "/projects",
                getValidProjectPayload({ title: `Listing Project Target ${Date.now()}` }),
                { token: client1Token }
            );
            listingProject = resProject.body.data.project;

            // Submit proposal A by Engineer 1
            const resA = await client.post(
                `/projects/${listingProject._id}/proposals`,
                getValidProposalPayload({ price: 600, estimatedDays: 10 }),
                { token: verifiedEng1Token }
            );
            proposalA = resA.body.data.proposal;

            // Submit proposal B by Engineer 2
            const resB = await client.post(
                `/projects/${listingProject._id}/proposals`,
                getValidProposalPayload({ price: 900, estimatedDays: 20 }),
                { token: verifiedEng2Token }
            );
            proposalB = resB.body.data.proposal;
        });

        it("18. Project owner lists proposals for project (HTTP 200)", async () => {
            const res = await client.get(`/projects/${listingProject._id}/proposals`, {
                token: client1Token
            });

            assert.strictEqual(res.status, 200);
            assert.strictEqual(res.body.success, true);
            assert.ok(Array.isArray(res.body.data));
            assert.strictEqual(res.body.data.length, 2);
            assert.ok(res.body.pagination);
            assert.strictEqual(res.body.pagination.total, 2);
            assert.strictEqual(res.body.pagination.page, 1);
        });

        it("19. Project owner filters proposals by status (HTTP 200)", async () => {
            const res = await client.get(`/projects/${listingProject._id}/proposals?status=pending`, {
                token: client1Token
            });

            assert.strictEqual(res.status, 200);
            assert.strictEqual(res.body.success, true);
            assert.ok(Array.isArray(res.body.data));
            assert.strictEqual(res.body.data.length, 2);
        });

        it("20. Non-owner Client cannot list project proposals (HTTP 403 FORBIDDEN)", async () => {
            const res = await client.get(`/projects/${listingProject._id}/proposals`, {
                token: client2Token
            });

            assert.strictEqual(res.status, 403);
            assert.strictEqual(res.body.success, false);
            assert.strictEqual(res.body.code, "FORBIDDEN");
        });

        it("21. Engineer cannot list project proposals (HTTP 403 Forbidden)", async () => {
            const res = await client.get(`/projects/${listingProject._id}/proposals`, {
                token: verifiedEng1Token
            });

            assert.strictEqual(res.status, 403);
            assert.strictEqual(res.body.success, false);
            assert.ok(res.body.message.includes("Forbidden"));
        });

        it("22. Guest cannot list project proposals (HTTP 401 UNAUTHORIZED)", async () => {
            const res = await client.get(`/projects/${listingProject._id}/proposals`);
            assert.strictEqual(res.status, 401);
            assert.strictEqual(res.body.success, false);
            assert.strictEqual(res.body.code, "UNAUTHORIZED");
        });

        it("23. Engineer lists their own proposals via GET /api/v1/proposals/my (HTTP 200)", async () => {
            const res = await client.get("/proposals/my", { token: verifiedEng1Token });

            assert.strictEqual(res.status, 200);
            assert.strictEqual(res.body.success, true);
            assert.ok(Array.isArray(res.body.data));
            assert.ok(res.body.data.length >= 1);
            assert.ok(res.body.pagination);

            // Populated project fields check
            const found = res.body.data.find((p) => p._id === proposalA._id);
            assert.ok(found);
            assert.ok(found.projectId.title);
            assert.ok(found.projectId.budget);
        });

        it("24. Client cannot access GET /api/v1/proposals/my (HTTP 403 Forbidden)", async () => {
            const res = await client.get("/proposals/my", { token: client1Token });
            assert.strictEqual(res.status, 403);
            assert.strictEqual(res.body.success, false);
            assert.ok(res.body.message.includes("Forbidden"));
        });

        it("25. Guest cannot access GET /api/v1/proposals/my (HTTP 401 UNAUTHORIZED)", async () => {
            const res = await client.get("/proposals/my");
            assert.strictEqual(res.status, 401);
            assert.strictEqual(res.body.success, false);
            assert.strictEqual(res.body.code, "UNAUTHORIZED");
        });

        it("26. GET /api/v1/proposals/:id returns proposal details for Author (HTTP 200)", async () => {
            const res = await client.get(`/proposals/${proposalA._id}`, { token: verifiedEng1Token });
            assert.strictEqual(res.status, 200);
            assert.strictEqual(res.body.success, true);
            assert.strictEqual(res.body.data.proposal._id, proposalA._id);
            assert.strictEqual(res.body.data.proposal.price, 600);
        });

        it("27. GET /api/v1/proposals/:id returns proposal details for Project Owner (HTTP 200)", async () => {
            const res = await client.get(`/proposals/${proposalA._id}`, { token: client1Token });
            assert.strictEqual(res.status, 200);
            assert.strictEqual(res.body.success, true);
            assert.strictEqual(res.body.data.proposal._id, proposalA._id);
        });

        it("28. GET /api/v1/proposals/:id returns proposal details for Admin (HTTP 200)", async () => {
            const res = await client.get(`/proposals/${proposalA._id}`, { token: adminToken });
            assert.strictEqual(res.status, 200);
            assert.strictEqual(res.body.success, true);
            assert.strictEqual(res.body.data.proposal._id, proposalA._id);
        });

        it("29. GET /api/v1/proposals/:id by unauthorized third-party is rejected (HTTP 403 FORBIDDEN)", async () => {
            // Client2 is neither author nor project owner
            const res = await client.get(`/proposals/${proposalA._id}`, { token: client2Token });
            assert.strictEqual(res.status, 403);
            assert.strictEqual(res.body.success, false);
            assert.strictEqual(res.body.code, "FORBIDDEN");
        });

        it("30. GET /api/v1/proposals/:id by competing Engineer is rejected (HTTP 403 FORBIDDEN)", async () => {
            // Engineer 2 did not author proposalA
            const res = await client.get(`/proposals/${proposalA._id}`, { token: verifiedEng2Token });
            assert.strictEqual(res.status, 403);
            assert.strictEqual(res.body.success, false);
            assert.strictEqual(res.body.code, "FORBIDDEN");
        });

        it("31. GET /api/v1/proposals/:id for non-existent ID returns HTTP 404 PROPOSAL_NOT_FOUND", async () => {
            const fakeId = new mongoose.Types.ObjectId().toString();
            const res = await client.get(`/proposals/${fakeId}`, { token: adminToken });
            assert.strictEqual(res.status, 404);
            assert.strictEqual(res.body.success, false);
            assert.strictEqual(res.body.code, "PROPOSAL_NOT_FOUND");
        });

        it("32. GET /api/v1/proposals/:id with malformed ObjectId returns HTTP 400", async () => {
            const res = await client.get("/proposals/malformed-id-999", { token: adminToken });
            assert.strictEqual(res.status, 400);
            assert.strictEqual(res.body.success, false);
        });
    });

    // =========================================================================
    // SECTION C: Proposal Update and Withdrawal
    // =========================================================================
    describe("Section C: Proposal Update and Withdrawal", () => {
        let lifecycleProject = null;
        let updateTargetProposal = null;
        let withdrawTargetProposal = null;

        before(async () => {
            const resProject = await client.post(
                "/projects",
                getValidProjectPayload({ title: `Lifecycle Target Project ${Date.now()}` }),
                { token: client1Token }
            );
            lifecycleProject = resProject.body.data.project;

            const resUpdateTarget = await client.post(
                `/projects/${lifecycleProject._id}/proposals`,
                getValidProposalPayload({ price: 700, estimatedDays: 14 }),
                { token: verifiedEng1Token }
            );
            updateTargetProposal = resUpdateTarget.body.data.proposal;

            const resWithdrawTarget = await client.post(
                `/projects/${lifecycleProject._id}/proposals`,
                getValidProposalPayload({ price: 1100, estimatedDays: 21 }),
                { token: verifiedEng2Token }
            );
            withdrawTargetProposal = resWithdrawTarget.body.data.proposal;
        });

        it("33. Author updates their own pending proposal (HTTP 200)", async () => {
            const updatedPrice = 750;
            const updatedDays = 12;
            const updatedCover = "Updated proposal cover letter exceeding twenty characters requirement.";

            const res = await client.patch(
                `/proposals/${updateTargetProposal._id}`,
                {
                    price: updatedPrice,
                    estimatedDays: updatedDays,
                    coverLetter: updatedCover
                },
                { token: verifiedEng1Token }
            );

            assert.strictEqual(res.status, 200);
            assert.strictEqual(res.body.success, true);
            assert.strictEqual(res.body.message, "Proposal updated successfully");
            assert.strictEqual(res.body.data.proposal.price, updatedPrice);
            assert.strictEqual(res.body.data.proposal.estimatedDays, updatedDays);

            // Verify in DB
            const dbProp = await Proposal.findById(updateTargetProposal._id);
            assert.strictEqual(dbProp.price, updatedPrice);
            assert.strictEqual(dbProp.estimatedDays, updatedDays);

            // Audit log check
            const log = await AuditLog.findOne({
                action: "proposal.updated",
                "metadata.proposalId": new mongoose.Types.ObjectId(updateTargetProposal._id)
            });
            assert.ok(log);
        });

        it("34. Another Engineer cannot update proposal (HTTP 403 FORBIDDEN)", async () => {
            const res = await client.patch(
                `/proposals/${updateTargetProposal._id}`,
                { price: 650 },
                { token: verifiedEng2Token }
            );
            assert.strictEqual(res.status, 403);
            assert.strictEqual(res.body.success, false);
            assert.strictEqual(res.body.code, "FORBIDDEN");
        });

        it("35. Client cannot update proposal (HTTP 403 Forbidden)", async () => {
            const res = await client.patch(
                `/proposals/${updateTargetProposal._id}`,
                { price: 650 },
                { token: client1Token }
            );
            assert.strictEqual(res.status, 403);
            assert.strictEqual(res.body.success, false);
            assert.ok(res.body.message.includes("Forbidden"));
        });

        it("36. Unauthenticated cannot update proposal (HTTP 401 UNAUTHORIZED)", async () => {
            const res = await client.patch(`/proposals/${updateTargetProposal._id}`, { price: 650 });
            assert.strictEqual(res.status, 401);
            assert.strictEqual(res.body.success, false);
            assert.strictEqual(res.body.code, "UNAUTHORIZED");
        });

        it("37. Validation: Empty update payload is rejected (HTTP 400)", async () => {
            const res = await client.patch(
                `/proposals/${updateTargetProposal._id}`,
                {},
                { token: verifiedEng1Token }
            );
            assert.strictEqual(res.status, 400);
            assert.strictEqual(res.body.success, false);
        });

        it("38. Validation: Invalid price on update is rejected (HTTP 400)", async () => {
            const res = await client.patch(
                `/proposals/${updateTargetProposal._id}`,
                { price: 3 }, // < 5
                { token: verifiedEng1Token }
            );
            assert.strictEqual(res.status, 400);
            assert.strictEqual(res.body.success, false);
        });

        it("39. Non-author Engineer cannot withdraw proposal (HTTP 403 FORBIDDEN)", async () => {
            const res = await client.post(
                `/proposals/${withdrawTargetProposal._id}/withdraw`,
                { reason: "Malicious attempt" },
                { token: verifiedEng1Token }
            );
            assert.strictEqual(res.status, 403);
            assert.strictEqual(res.body.success, false);
            assert.strictEqual(res.body.code, "FORBIDDEN");
        });

        it("40. Client cannot withdraw proposal (HTTP 403 Forbidden)", async () => {
            const res = await client.post(
                `/proposals/${withdrawTargetProposal._id}/withdraw`,
                { reason: "Client attempt" },
                { token: client1Token }
            );
            assert.strictEqual(res.status, 403);
            assert.strictEqual(res.body.success, false);
            assert.ok(res.body.message.includes("Forbidden"));
        });

        it("41. Author withdraws pending proposal (HTTP 200)", async () => {
            const withdrawalReason = "Available capacity exceeded due to new commitments";
            const res = await client.post(
                `/proposals/${withdrawTargetProposal._id}/withdraw`,
                { reason: withdrawalReason },
                { token: verifiedEng2Token }
            );

            assert.strictEqual(res.status, 200);
            assert.strictEqual(res.body.success, true);
            assert.strictEqual(res.body.message, "Proposal withdrawn successfully");
            assert.strictEqual(res.body.data.proposal.status, "withdrawn");
            assert.strictEqual(res.body.data.proposal.withdrawalReason, withdrawalReason);
            assert.ok(res.body.data.proposal.withdrawnAt);

            // Verify in DB
            const dbProp = await Proposal.findById(withdrawTargetProposal._id);
            assert.strictEqual(dbProp.status, "withdrawn");

            // Audit log check
            const log = await AuditLog.findOne({
                action: "proposal.withdrawn",
                "metadata.proposalId": new mongoose.Types.ObjectId(withdrawTargetProposal._id)
            });
            assert.ok(log);
        });

        it("42. Withdrawal decrements project proposalsCount by exactly 1", async () => {
            const dbProject = await Project.findById(lifecycleProject._id);
            // Started with 2 proposals, 1 withdrawn -> proposalsCount must be 1
            assert.strictEqual(dbProject.proposalsCount, 1);
        });

        it("43. Duplicate withdrawal attempt returns HTTP 400 PROPOSAL_NOT_PENDING", async () => {
            const res = await client.post(
                `/proposals/${withdrawTargetProposal._id}/withdraw`,
                { reason: "Duplicate attempt" },
                { token: verifiedEng2Token }
            );
            assert.strictEqual(res.status, 400);
            assert.strictEqual(res.body.success, false);
            assert.strictEqual(res.body.code, "PROPOSAL_NOT_PENDING");
        });

        it("44. Cannot edit a withdrawn proposal (HTTP 400 PROPOSAL_NOT_PENDING)", async () => {
            const res = await client.patch(
                `/proposals/${withdrawTargetProposal._id}`,
                { price: 1000 },
                { token: verifiedEng2Token }
            );
            assert.strictEqual(res.status, 400);
            assert.strictEqual(res.body.success, false);
            assert.strictEqual(res.body.code, "PROPOSAL_NOT_PENDING");
        });

        it("45. Engineer can rebid after withdrawal on open project (HTTP 201)", async () => {
            const rebidPayload = getValidProposalPayload({ price: 1050, estimatedDays: 18 });
            const res = await client.post(
                `/projects/${lifecycleProject._id}/proposals`,
                rebidPayload,
                { token: verifiedEng2Token }
            );

            assert.strictEqual(res.status, 201);
            assert.strictEqual(res.body.success, true);
            assert.strictEqual(res.body.data.proposal.status, "pending");
            assert.strictEqual(res.body.data.proposal.price, 1050);

            // Verify project proposalsCount incremented back to 2
            const dbProject = await Project.findById(lifecycleProject._id);
            assert.strictEqual(dbProject.proposalsCount, 2);
        });

        it("46. Cannot edit proposal when associated project is cancelled (HTTP 400 PROJECT_NOT_OPEN)", async () => {
            // Cancel the project
            await client.post(`/projects/${lifecycleProject._id}/cancel`, { reason: "Closing testing" }, { token: client1Token });

            const res = await client.patch(
                `/proposals/${updateTargetProposal._id}`,
                { price: 800 },
                { token: verifiedEng1Token }
            );
            assert.strictEqual(res.status, 400);
            assert.strictEqual(res.body.success, false);
            assert.strictEqual(res.body.code, "PROJECT_NOT_OPEN");
        });
    });

    // =========================================================================
    // SECTION D: Acceptance and Rejection
    // =========================================================================
    describe("Section D: Acceptance and Rejection", () => {
        let awardProject = null;
        let winningProposal = null;
        let competingProposal = null;
        let rejectTargetProposal = null;
        let preAcceptedContract = null;

        before(async () => {
            // Seed project for acceptance & rejection tests
            const resProject = await client.post(
                "/projects",
                getValidProjectPayload({ title: `Award Target Project ${Date.now()}` }),
                { token: client1Token }
            );
            awardProject = resProject.body.data.project;

            // Seed proposal to be accepted (winning)
            const resWin = await client.post(
                `/projects/${awardProject._id}/proposals`,
                getValidProposalPayload({ price: 850, estimatedDays: 14 }),
                { token: verifiedEng1Token }
            );
            winningProposal = resWin.body.data.proposal;

            // Seed competing proposal to be auto-rejected
            const resComp = await client.post(
                `/projects/${awardProject._id}/proposals`,
                getValidProposalPayload({ price: 1200, estimatedDays: 20 }),
                { token: verifiedEng2Token }
            );
            competingProposal = resComp.body.data.proposal;

            // Seed standalone project & proposal for manual rejection testing
            const resProject2 = await client.post(
                "/projects",
                getValidProjectPayload({ title: `Rejection Project Target ${Date.now()}` }),
                { token: client1Token }
            );
            const rejProject = resProject2.body.data.project;

            const resRej = await client.post(
                `/projects/${rejProject._id}/proposals`,
                getValidProposalPayload({ price: 900 }),
                { token: verifiedEng1Token }
            );
            rejectTargetProposal = resRej.body.data.proposal;
        });

        it("47. Non-owner Client cannot accept proposal (HTTP 403 FORBIDDEN)", async () => {
            const res = await client.post(`/proposals/${winningProposal._id}/accept`, {}, {
                token: client2Token
            });
            assert.strictEqual(res.status, 403);
            assert.strictEqual(res.body.success, false);
            assert.strictEqual(res.body.code, "FORBIDDEN");
        });

        it("48. Engineer cannot accept proposal (HTTP 403 Forbidden)", async () => {
            const res = await client.post(`/proposals/${winningProposal._id}/accept`, {}, {
                token: verifiedEng1Token
            });
            assert.strictEqual(res.status, 403);
            assert.strictEqual(res.body.success, false);
            assert.ok(res.body.message.includes("Forbidden"));
        });

        it("49. Guest cannot accept proposal (HTTP 401 UNAUTHORIZED)", async () => {
            const res = await client.post(`/proposals/${winningProposal._id}/accept`, {});
            assert.strictEqual(res.status, 401);
            assert.strictEqual(res.body.success, false);
            assert.strictEqual(res.body.code, "UNAUTHORIZED");
        });

        it("50. Project Owner accepts winning proposal (HTTP 200)", async () => {
            const res = await client.post(`/proposals/${winningProposal._id}/accept`, {}, {
                token: client1Token
            });

            assert.strictEqual(res.status, 200);
            assert.strictEqual(res.body.success, true);
            assert.strictEqual(res.body.message, "Proposal accepted successfully");

            // Verify payload components
            const data = res.body.data;
            assert.ok(data.proposal);
            assert.strictEqual(data.proposal.status, "accepted");
            assert.ok(data.proposal.acceptedAt);

            assert.ok(data.project);
            assert.strictEqual(data.project.status, "in_progress");
            assert.strictEqual(data.project.assignedEngineerId, verifiedEng1User._id.toString());

            assert.ok(data.contract);
            assert.strictEqual(data.contract.status, "active");
            assert.strictEqual(data.contract.clientId, client1User._id.toString());
            assert.strictEqual(data.contract.engineerId, verifiedEng1User._id.toString());
            assert.strictEqual(data.contract.scopeSnapshot.amount, 850);

            preAcceptedContract = data.contract;
        });

        it("51. Exactly one Contract document created in database", async () => {
            const contracts = await Contract.find({ projectId: awardProject._id });
            assert.strictEqual(contracts.length, 1);
            assert.strictEqual(contracts[0]._id.toString(), preAcceptedContract._id);
        });

        it("52. Project transitions to in_progress in database", async () => {
            const dbProject = await Project.findById(awardProject._id);
            assert.strictEqual(dbProject.status, "in_progress");
            assert.strictEqual(dbProject.assignedEngineerId.toString(), verifiedEng1User._id.toString());
        });

        it("53. Competing proposal is automatically transitioned to rejected", async () => {
            const dbCompeting = await Proposal.findById(competingProposal._id);
            assert.strictEqual(dbCompeting.status, "rejected");
            assert.strictEqual(dbCompeting.rejectionReason, "Another proposal was accepted for this project");
            assert.ok(dbCompeting.rejectedAt);
        });

        it("54. Zero pending proposals remain for awarded project in database", async () => {
            const pendingCount = await Proposal.countDocuments({
                projectId: awardProject._id,
                status: "pending"
            });
            assert.strictEqual(pendingCount, 0);
        });

        it("55. Audit logs generated for proposal.accepted and contract.created", async () => {
            const logProp = await AuditLog.findOne({
                action: "proposal.accepted",
                "metadata.proposalId": new mongoose.Types.ObjectId(winningProposal._id)
            });
            assert.ok(logProp);

            const logContract = await AuditLog.findOne({
                action: "contract.created",
                "metadata.contractId": new mongoose.Types.ObjectId(preAcceptedContract._id)
            });
            assert.ok(logContract);
        });

        it("56. Re-accepting already accepted proposal returns HTTP 409 CONCURRENT_CONFLICT", async () => {
            const res = await client.post(`/proposals/${winningProposal._id}/accept`, {}, {
                token: client1Token
            });
            assert.strictEqual(res.status, 409);
            assert.strictEqual(res.body.success, false);
            assert.strictEqual(res.body.code, "CONCURRENT_CONFLICT");
        });

        it("57. Project owner manually rejects pending proposal (HTTP 200)", async () => {
            const rejectReason = "Rate exceeds target budget threshold";
            const res = await client.post(
                `/proposals/${rejectTargetProposal._id}/reject`,
                { reason: rejectReason },
                { token: client1Token }
            );

            assert.strictEqual(res.status, 200);
            assert.strictEqual(res.body.success, true);
            assert.strictEqual(res.body.message, "Proposal rejected successfully");
            assert.strictEqual(res.body.data.proposal.status, "rejected");
            assert.strictEqual(res.body.data.proposal.rejectionReason, rejectReason);

            // Verify in DB
            const dbProp = await Proposal.findById(rejectTargetProposal._id);
            assert.strictEqual(dbProp.status, "rejected");
            assert.strictEqual(dbProp.rejectionReason, rejectReason);

            // Audit log check
            const log = await AuditLog.findOne({
                action: "proposal.rejected",
                "metadata.proposalId": new mongoose.Types.ObjectId(rejectTargetProposal._id)
            });
            assert.ok(log);
        });

        it("58. Non-owner Client cannot reject proposal (HTTP 403 FORBIDDEN)", async () => {
            const res = await client.post(
                `/proposals/${rejectTargetProposal._id}/reject`,
                { reason: "Malicious rejection" },
                { token: client2Token }
            );
            assert.strictEqual(res.status, 403);
            assert.strictEqual(res.body.success, false);
            assert.strictEqual(res.body.code, "FORBIDDEN");
        });

        it("59. Rejecting already rejected proposal returns HTTP 400 PROPOSAL_NOT_PENDING", async () => {
            const res = await client.post(
                `/proposals/${rejectTargetProposal._id}/reject`,
                { reason: "Second rejection attempt" },
                { token: client1Token }
            );
            assert.strictEqual(res.status, 400);
            assert.strictEqual(res.body.success, false);
            assert.strictEqual(res.body.code, "PROPOSAL_NOT_PENDING");
        });

        it("60. Rejected proposal cannot be modified later (HTTP 400 PROPOSAL_NOT_PENDING)", async () => {
            const res = await client.patch(
                `/proposals/${rejectTargetProposal._id}`,
                { price: 600 },
                { token: verifiedEng1Token }
            );
            assert.strictEqual(res.status, 400);
            assert.strictEqual(res.body.success, false);
            assert.strictEqual(res.body.code, "PROPOSAL_NOT_PENDING");
        });
    });

    // =========================================================================
    // SECTION E: Transaction, Concurrency & Consistency Checks
    // =========================================================================
    describe("Section E: Transaction, Concurrency & Consistency Checks", () => {
        it("61. Acceptance fails safely if winning Engineer is concurrently suspended", async () => {
            // Create project & proposal
            const resProj = await client.post(
                "/projects",
                getValidProjectPayload({ title: `Suspended Test Project ${Date.now()}` }),
                { token: client1Token }
            );
            const proj = resProj.body.data.project;

            const resProp = await client.post(
                `/projects/${proj._id}/proposals`,
                getValidProposalPayload({ price: 900 }),
                { token: verifiedEng1Token }
            );
            const prop = resProp.body.data.proposal;

            // Concurrently suspend winning engineer in DB
            await User.updateOne({ _id: verifiedEng1User._id }, { $set: { status: "suspended" } });

            // Client attempts to accept
            const resAccept = await client.post(`/proposals/${prop._id}/accept`, {}, { token: client1Token });
            assert.strictEqual(resAccept.status, 409);
            assert.strictEqual(resAccept.body.code, "CONCURRENT_CONFLICT");

            // Assert database consistency: Contract must NOT exist, project remains open
            const contractExists = await Contract.findOne({ projectId: proj._id });
            assert.strictEqual(contractExists, null);

            const dbProject = await Project.findById(proj._id);
            assert.strictEqual(dbProject.status, "open");

            // Restore engineer status
            await User.updateOne({ _id: verifiedEng1User._id }, { $set: { status: "active" } });
        });

        it("62. Acceptance fails safely if winning Engineer verification is revoked", async () => {
            // Create project & proposal
            const resProj = await client.post(
                "/projects",
                getValidProjectPayload({ title: `Revoked Verification Project ${Date.now()}` }),
                { token: client1Token }
            );
            const proj = resProj.body.data.project;

            const resProp = await client.post(
                `/projects/${proj._id}/proposals`,
                getValidProposalPayload({ price: 900 }),
                { token: verifiedEng1Token }
            );
            const prop = resProp.body.data.proposal;

            // Revoke engineer verification
            await EngineerProfile.updateOne(
                { userId: verifiedEng1User._id },
                { $set: { verificationStatus: "rejected" } }
            );

            // Client attempts to accept
            const resAccept = await client.post(`/proposals/${prop._id}/accept`, {}, { token: client1Token });
            assert.strictEqual(resAccept.status, 409);
            assert.strictEqual(resAccept.body.code, "CONCURRENT_CONFLICT");

            // Assert database consistency: Contract must NOT exist, project remains open
            const contractExists = await Contract.findOne({ projectId: proj._id });
            assert.strictEqual(contractExists, null);

            const dbProject = await Project.findById(proj._id);
            assert.strictEqual(dbProject.status, "open");

            // Restore engineer verification
            await EngineerProfile.updateOne(
                { userId: verifiedEng1User._id },
                { $set: { verificationStatus: "verified" } }
            );
        });

        it("63. Conflicting concurrent acceptances: exactly ONE contract created and project awards cleanly", async () => {
            // Create project with two competing proposals
            const resProj = await client.post(
                "/projects",
                getValidProjectPayload({ title: `Race Condition Project ${Date.now()}` }),
                { token: client1Token }
            );
            const proj = resProj.body.data.project;

            const resP1 = await client.post(
                `/projects/${proj._id}/proposals`,
                getValidProposalPayload({ price: 800 }),
                { token: verifiedEng1Token }
            );
            const p1 = resP1.body.data.proposal;

            const resP2 = await client.post(
                `/projects/${proj._id}/proposals`,
                getValidProposalPayload({ price: 850 }),
                { token: verifiedEng2Token }
            );
            const p2 = resP2.body.data.proposal;

            // Fire two simultaneous acceptance requests for competing proposals p1 and p2
            const [resAccept1, resAccept2] = await Promise.all([
                client.post(`/proposals/${p1._id}/accept`, {}, { token: client1Token }),
                client.post(`/proposals/${p2._id}/accept`, {}, { token: client1Token })
            ]);

            const statuses = [resAccept1.status, resAccept2.status].sort();
            // Exactly one must succeed (200), and the other must be rejected with 409 CONCURRENT_CONFLICT
            assert.deepStrictEqual(statuses, [200, 409]);

            // Assert database level atomicity and consistency
            const contracts = await Contract.find({ projectId: proj._id });
            assert.strictEqual(contracts.length, 1, "Must create strictly ONE contract");

            const dbProj = await Project.findById(proj._id);
            assert.strictEqual(dbProj.status, "in_progress");

            const dbP1 = await Proposal.findById(p1._id);
            const dbP2 = await Proposal.findById(p2._id);
            const proposalStatuses = [dbP1.status, dbP2.status].sort();
            assert.deepStrictEqual(proposalStatuses, ["accepted", "rejected"]);
        });
    });
});
