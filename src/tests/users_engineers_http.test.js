const { describe, it, before, after } = require("node:test");
const assert = require("node:assert");
const crypto = require("node:crypto");
const mongoose = require("mongoose");
const { HttpTestClient } = require("./http_helpers");
const User = require("../models/User");
const EngineerProfile = require("../models/EngineerProfile");
const RefreshSession = require("../models/RefreshSession");
const AuditLog = require("../models/AuditLog");
const OperationRecord = require("../models/OperationRecord");
const GovernanceLock = require("../models/GovernanceLock");
const jwtService = require("../utils/jwtService");
const hashService = require("../utils/hashService");

describe("HTTP Integration Test Suite — Users, Engineers & Admin Governance", () => {
    let client;
    const testTimestamp = Date.now();

    // User identities for testing
    let adminUser = null;
    let clientUser = null;
    let engineerUser = null;
    let secondEngineerUser = null;
    let governanceTargetUser = null;

    let adminToken = null;
    let clientToken = null;
    let engineerToken = null;
    let secondEngineerToken = null;
    let governanceTargetToken = null;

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

        // 1. Admin user
        adminUser = await User.create({
            name: "Admin User",
            email: `admin.${testTimestamp}@example.com`,
            password: hashedPassword,
            role: "Admin",
            status: "active",
            tokenVersion: 0,
            sessionSequence: 0
        });
        adminToken = generateAccessToken(adminUser);

        // 2. Client user
        clientUser = await User.create({
            name: "Primary Client",
            email: `client.${testTimestamp}@example.com`,
            password: hashedPassword,
            role: "Client",
            status: "active",
            tokenVersion: 0,
            sessionSequence: 0
        });
        clientToken = generateAccessToken(clientUser);

        // 3. Primary Engineer user
        engineerUser = await User.create({
            name: "Primary Engineer",
            email: `engineer.${testTimestamp}@example.com`,
            password: hashedPassword,
            role: "Engineer",
            status: "active",
            tokenVersion: 0,
            sessionSequence: 0
        });
        await EngineerProfile.create({
            userId: engineerUser._id,
            bio: "Experienced Backend Engineer",
            skills: ["Node.js", "Express", "MongoDB"],
            hourlyRate: 85,
            verificationStatus: "unverified"
        });
        engineerToken = generateAccessToken(engineerUser);

        // 4. Second Engineer user (for verification lifecycle)
        secondEngineerUser = await User.create({
            name: "Second Engineer",
            email: `engineer2.${testTimestamp}@example.com`,
            password: hashedPassword,
            role: "Engineer",
            status: "active",
            tokenVersion: 0,
            sessionSequence: 0
        });
        await EngineerProfile.create({
            userId: secondEngineerUser._id,
            bio: "Junior Cloud Developer",
            skills: ["Docker", "Kubernetes"],
            hourlyRate: 60,
            verificationStatus: "unverified"
        });
        secondEngineerToken = generateAccessToken(secondEngineerUser);

        // 5. Governance Target User (for status/role/delete mutations)
        governanceTargetUser = await User.create({
            name: "Target User",
            email: `target.${testTimestamp}@example.com`,
            password: hashedPassword,
            role: "Engineer",
            status: "active",
            tokenVersion: 0,
            sessionSequence: 0
        });
        await EngineerProfile.create({
            userId: governanceTargetUser._id,
            bio: "Target Engineer Bio",
            skills: ["Python", "Flask"],
            hourlyRate: 50,
            verificationStatus: "unverified"
        });
        governanceTargetToken = generateAccessToken(governanceTargetUser);
    });

    after(async () => {
        if (client) {
            await client.stop();
        }

        const userIds = [
            adminUser?._id,
            clientUser?._id,
            engineerUser?._id,
            secondEngineerUser?._id,
            governanceTargetUser?._id
        ].filter(Boolean);

        await User.deleteMany({ _id: { $in: userIds } });
        await EngineerProfile.deleteMany({ userId: { $in: userIds } });
        await RefreshSession.deleteMany({ userId: { $in: userIds } });
        await AuditLog.deleteMany({ targetUserId: { $in: userIds } });
        await OperationRecord.deleteMany({ actorKey: adminUser?._id?.toString() });

        await mongoose.connection.close();
    });

    // =========================================================================
    // SECTION A: User Account Management
    // =========================================================================
    describe("Section A: User Account Management", () => {
        it("1. GET /api/v1/users/me with Client token returns authenticated user profile", async () => {
            const res = await client.get("/users/me", { token: clientToken });
            assert.strictEqual(res.status, 200);
            assert.strictEqual(res.body.success, true);
            assert.strictEqual(res.body.data.user.email, clientUser.email);
            assert.strictEqual(res.body.data.user.name, clientUser.name);
            assert.strictEqual(res.body.data.user.role, "Client");
            assert.strictEqual(res.body.data.user.status, "active");
            assert.strictEqual(res.body.data.user.engineerProfile, undefined);
        });

        it("2. GET /api/v1/users/me with Engineer token returns user profile and engineerProfile", async () => {
            const res = await client.get("/users/me", { token: engineerToken });
            assert.strictEqual(res.status, 200);
            assert.strictEqual(res.body.success, true);
            assert.strictEqual(res.body.data.user.role, "Engineer");
            assert.ok(res.body.data.user.engineerProfile, "Must include engineerProfile for Engineer role");
            assert.strictEqual(res.body.data.user.engineerProfile.hourlyRate, 85);
            assert.deepStrictEqual(res.body.data.user.engineerProfile.skills, ["Node.js", "Express", "MongoDB"]);
        });

        it("3. PATCH /api/v1/users/me with valid name updates user profile", async () => {
            const res = await client.patch(
                "/users/me",
                { name: "Updated Client Name" },
                { token: clientToken }
            );
            assert.strictEqual(res.status, 200);
            assert.strictEqual(res.body.success, true);
            assert.strictEqual(res.body.data.user.name, "Updated Client Name");

            // Database persistence verification
            const updatedUser = await User.findById(clientUser._id);
            assert.strictEqual(updatedUser.name, "Updated Client Name");
        });

        it("4. GET /api/v1/users/me unauthenticated returns HTTP 401 UNAUTHORIZED", async () => {
            const res = await client.get("/users/me");
            assert.strictEqual(res.status, 401);
            assert.strictEqual(res.body.success, false);
            assert.strictEqual(res.body.code, "UNAUTHORIZED");
        });

        it("5. PATCH /api/v1/users/me with empty body returns HTTP 400 validation error", async () => {
            const res = await client.patch("/users/me", {}, { token: clientToken });
            assert.strictEqual(res.status, 400);
            assert.strictEqual(res.body.success, false);
            assert.strictEqual(res.body.message, "Validation failed");
            assert.ok(Array.isArray(res.body.errors));
        });

        it("6. PATCH /api/v1/users/me with short name returns HTTP 400 validation error", async () => {
            const res = await client.patch("/users/me", { name: "X" }, { token: clientToken });
            assert.strictEqual(res.status, 400);
            assert.strictEqual(res.body.success, false);
            assert.strictEqual(res.body.message, "Validation failed");
        });

        it("7. User isolation: Client cannot see or modify Engineer profile via /users/me", async () => {
            const res = await client.get("/users/me", { token: clientToken });
            assert.strictEqual(res.status, 200);
            assert.notStrictEqual(res.body.data.user._id, engineerUser._id.toString());
            assert.strictEqual(res.body.data.user.email, clientUser.email);
        });

        it("8. GET /api/v1/users/:id by Client sanitizes email and status", async () => {
            const res = await client.get(`/users/${engineerUser._id}`, { token: clientToken });
            assert.strictEqual(res.status, 200);
            assert.strictEqual(res.body.success, true);
            assert.strictEqual(res.body.data.user.name, engineerUser.name);
            assert.strictEqual(res.body.data.user.email, undefined, "Email must be sanitized for non-admin");
            assert.strictEqual(res.body.data.user.status, undefined, "Status must be sanitized for non-admin");
        });

        it("9. GET /api/v1/users/:id by Admin includes email and status", async () => {
            const res = await client.get(`/users/${engineerUser._id}`, { token: adminToken });
            assert.strictEqual(res.status, 200);
            assert.strictEqual(res.body.success, true);
            assert.strictEqual(res.body.data.user.email, engineerUser.email);
            assert.strictEqual(res.body.data.user.status, "active");
        });

        it("10. GET /api/v1/users/:id with non-existent id returns HTTP 404 USER_NOT_FOUND", async () => {
            const nonExistentId = new mongoose.Types.ObjectId().toString();
            const res = await client.get(`/users/${nonExistentId}`, { token: clientToken });
            assert.strictEqual(res.status, 404);
            assert.strictEqual(res.body.code, "USER_NOT_FOUND");
        });

        it("11. GET /api/v1/users/:id with invalid id format returns HTTP 400 validation error", async () => {
            const res = await client.get("/users/invalid-id-format", { token: clientToken });
            assert.strictEqual(res.status, 400);
            assert.strictEqual(res.body.success, false);
            assert.strictEqual(res.body.message, "Validation failed");
            assert.strictEqual(res.body.errors[0].field, "id");
        });

        it("12. GET /api/v1/users/:id by unauthenticated guest returns sanitized profile", async () => {
            const res = await client.get(`/users/${engineerUser._id}`);
            assert.strictEqual(res.status, 200);
            assert.strictEqual(res.body.success, true);
            assert.strictEqual(res.body.data.user.name, engineerUser.name);
            assert.strictEqual(res.body.data.user.email, undefined, "Email must be omitted for guest");
            assert.strictEqual(res.body.data.user.status, undefined, "Status must be omitted for guest");
        });

        it("13. GET /api/v1/users/:id for inactive/suspended user by non-admin returns HTTP 404", async () => {
            // Suspend a temporary user to test privacy leak prevention
            const tempUser = await User.create({
                name: "Suspended Test User",
                email: `suspended.${Date.now()}@example.com`,
                password: "hashedPassword123",
                role: "Client",
                status: "suspended"
            });

            const res = await client.get(`/users/${tempUser._id}`, { token: clientToken });
            assert.strictEqual(res.status, 404);
            assert.strictEqual(res.body.code, "USER_NOT_FOUND");

            // But Admin can view inactive/suspended user
            const adminRes = await client.get(`/users/${tempUser._id}`, { token: adminToken });
            assert.strictEqual(adminRes.status, 200);
            assert.strictEqual(adminRes.body.data.user.status, "suspended");

            await User.deleteOne({ _id: tempUser._id });
        });

        it("14. GET /api/v1/users by Admin returns HTTP 200 with paginated user list", async () => {
            const res = await client.get("/users", { token: adminToken });
            assert.strictEqual(res.status, 200);
            assert.strictEqual(res.body.success, true);
            assert.ok(Array.isArray(res.body.data.items), "Items array must be returned");
            assert.ok(Array.isArray(res.body.data.docs), "Docs array must be returned");
            assert.ok(res.body.data.pagination, "Pagination metadata must be returned");
            assert.strictEqual(typeof res.body.data.pagination.total, "number");
            assert.strictEqual(typeof res.body.data.pagination.pages, "number");
            assert.strictEqual(res.body.data.pagination.page, 1);
            assert.strictEqual(res.body.data.pagination.limit, 10);
            assert.ok(res.body.data.items.length >= 4, "Should list created test users");

            // Admin response should include email and status
            const foundAdmin = res.body.data.items.find((u) => u._id === adminUser._id.toString());
            assert.ok(foundAdmin, "Admin user must be in the list");
            assert.strictEqual(foundAdmin.email, adminUser.email);
            assert.strictEqual(foundAdmin.status, "active");
        });

        it("15. GET /api/v1/users by Admin respects specific valid page and limit query parameters", async () => {
            const res = await client.get("/users?page=1&limit=2", { token: adminToken });
            assert.strictEqual(res.status, 200);
            assert.strictEqual(res.body.success, true);
            assert.ok(res.body.data.items.length <= 2, "Items length must not exceed requested limit");
            assert.strictEqual(res.body.data.pagination.page, 1);
            assert.strictEqual(res.body.data.pagination.limit, 2);
        });

        it("16. GET /api/v1/users with invalid pagination values rejects with HTTP 400 validation error", async () => {
            // page < 1
            const resPageZero = await client.get("/users?page=0", { token: adminToken });
            assert.strictEqual(resPageZero.status, 400);
            assert.strictEqual(resPageZero.body.success, false);
            assert.strictEqual(resPageZero.body.message, "Validation failed");
            assert.ok(resPageZero.body.errors.some((e) => e.field === "page"));

            // limit < 1
            const resLimitZero = await client.get("/users?limit=0", { token: adminToken });
            assert.strictEqual(resLimitZero.status, 400);
            assert.strictEqual(resLimitZero.body.success, false);
            assert.strictEqual(resLimitZero.body.message, "Validation failed");
            assert.ok(resLimitZero.body.errors.some((e) => e.field === "limit"));

            // limit > 100
            const resLimitExcess = await client.get("/users?limit=101", { token: adminToken });
            assert.strictEqual(resLimitExcess.status, 400);
            assert.strictEqual(resLimitExcess.body.success, false);
            assert.strictEqual(resLimitExcess.body.message, "Validation failed");
            assert.ok(resLimitExcess.body.errors.some((e) => e.field === "limit"));
        });

        it("17. GET /api/v1/users with unsupported/malformed query values rejects with HTTP 400 validation error", async () => {
            // Invalid role enum
            const resInvalidRole = await client.get("/users?role=SuperAdmin", { token: adminToken });
            assert.strictEqual(resInvalidRole.status, 400);
            assert.strictEqual(resInvalidRole.body.success, false);
            assert.strictEqual(resInvalidRole.body.message, "Validation failed");
            assert.ok(resInvalidRole.body.errors.some((e) => e.field === "role"));

            // Invalid status enum
            const resInvalidStatus = await client.get("/users?status=banned", { token: adminToken });
            assert.strictEqual(resInvalidStatus.status, 400);
            assert.strictEqual(resInvalidStatus.body.success, false);
            assert.strictEqual(resInvalidStatus.body.message, "Validation failed");
            assert.ok(resInvalidStatus.body.errors.some((e) => e.field === "status"));
        });

        it("18. GET /api/v1/users by non-admin (Client / Engineer) returns HTTP 403 Forbidden", async () => {
            const clientRes = await client.get("/users", { token: clientToken });
            assert.strictEqual(clientRes.status, 403);
            assert.strictEqual(clientRes.body.success, false);
            assert.ok(clientRes.body.message.includes("Forbidden"));

            const engineerRes = await client.get("/users", { token: engineerToken });
            assert.strictEqual(engineerRes.status, 403);
            assert.strictEqual(engineerRes.body.success, false);
            assert.ok(engineerRes.body.message.includes("Forbidden"));
        });

        it("19. GET /api/v1/users unauthenticated returns HTTP 401 UNAUTHORIZED", async () => {
            const res = await client.get("/users");
            assert.strictEqual(res.status, 401);
            assert.strictEqual(res.body.success, false);
            assert.strictEqual(res.body.code, "UNAUTHORIZED");
        });
    });

    // =========================================================================
    // SECTION B: Engineer Profile Workflows
    // =========================================================================
    describe("Section B: Engineer Profile Workflows", () => {
        it("20. GET /api/v1/engineers/me with Engineer token returns active engineer profile", async () => {
            const res = await client.get("/engineers/me", { token: engineerToken });
            assert.strictEqual(res.status, 200);
            assert.strictEqual(res.body.success, true);
            assert.strictEqual(res.body.data.profile.userId, engineerUser._id.toString());
            assert.strictEqual(res.body.data.profile.verificationStatus, "unverified");
            assert.strictEqual(res.body.data.profile.hourlyRate, 85);
        });

        it("21. PATCH /api/v1/engineers/me updates bio, skills, and hourlyRate", async () => {
            const updatePayload = {
                bio: "Updated Senior Full-Stack Engineer with 10 years experience",
                skills: ["Node.js", "Express", "TypeScript", "React"],
                hourlyRate: 110
            };
            const res = await client.patch("/engineers/me", updatePayload, { token: engineerToken });
            assert.strictEqual(res.status, 200);
            assert.strictEqual(res.body.success, true);
            assert.strictEqual(res.body.data.profile.bio, updatePayload.bio);
            assert.deepStrictEqual(res.body.data.profile.skills, updatePayload.skills);
            assert.strictEqual(res.body.data.profile.hourlyRate, 110);

            // Database persistence verification
            const profileInDb = await EngineerProfile.findOne({ userId: engineerUser._id });
            assert.strictEqual(profileInDb.bio, updatePayload.bio);
            assert.strictEqual(profileInDb.hourlyRate, 110);
            assert.deepStrictEqual(profileInDb.skills, updatePayload.skills);
        });

        it("22. GET /api/v1/engineers/me with Client token returns HTTP 403 Forbidden", async () => {
            const res = await client.get("/engineers/me", { token: clientToken });
            assert.strictEqual(res.status, 403);
            assert.strictEqual(res.body.success, false);
            assert.ok(res.body.message.includes("Forbidden"));
        });

        it("23. GET /api/v1/engineers/me without token returns HTTP 401 UNAUTHORIZED", async () => {
            const res = await client.get("/engineers/me");
            assert.strictEqual(res.status, 401);
            assert.strictEqual(res.body.code, "UNAUTHORIZED");
        });

        it("24. PATCH /api/v1/engineers/me with empty payload returns HTTP 400 validation error", async () => {
            const res = await client.patch("/engineers/me", {}, { token: engineerToken });
            assert.strictEqual(res.status, 400);
            assert.strictEqual(res.body.success, false);
            assert.strictEqual(res.body.message, "Validation failed");
        });

        it("25. PATCH /api/v1/engineers/me with negative hourlyRate returns HTTP 400 validation error", async () => {
            const res = await client.patch("/engineers/me", { hourlyRate: -10 }, { token: engineerToken });
            assert.strictEqual(res.status, 400);
            assert.strictEqual(res.body.success, false);
            assert.strictEqual(res.body.message, "Validation failed");
        });

        it("26. PATCH /api/v1/engineers/me with hourlyRate > 10000 returns HTTP 400 validation error", async () => {
            const res = await client.patch("/engineers/me", { hourlyRate: 15000 }, { token: engineerToken });
            assert.strictEqual(res.status, 400);
            assert.strictEqual(res.body.success, false);
            assert.strictEqual(res.body.message, "Validation failed");
        });

        it("27. GET /api/v1/engineers/:id (public route) returns public profile with engineerName", async () => {
            const res = await client.get(`/engineers/${engineerUser._id}`);
            assert.strictEqual(res.status, 200);
            assert.strictEqual(res.body.success, true);
            assert.strictEqual(res.body.data.profile.engineerName, engineerUser.name);
            assert.strictEqual(res.body.data.profile.hourlyRate, 110);
            assert.strictEqual(res.body.data.profile.userId, engineerUser._id.toString());
        });

        it("28. GET /api/v1/engineers/:id for non-existent profile returns HTTP 404 PROFILE_NOT_FOUND", async () => {
            const nonExistentId = new mongoose.Types.ObjectId().toString();
            const res = await client.get(`/engineers/${nonExistentId}`);
            assert.strictEqual(res.status, 404);
            assert.strictEqual(res.body.code, "PROFILE_NOT_FOUND");
        });
    });

    // =========================================================================
    // SECTION C: Engineer Verification Lifecycle
    // =========================================================================
    describe("Section C: Engineer Verification Lifecycle", () => {
        it("29. POST /api/v1/engineers/me/verification with Engineer token transitions status to pending", async () => {
            const res = await client.post("/engineers/me/verification", {}, { token: secondEngineerToken });
            assert.strictEqual(res.status, 200);
            assert.strictEqual(res.body.success, true);
            assert.strictEqual(res.body.data.profile.verificationStatus, "pending");
            assert.ok(res.body.data.profile.verificationSubmittedAt);

            // Database persistence verification
            const profileInDb = await EngineerProfile.findOne({ userId: secondEngineerUser._id });
            assert.strictEqual(profileInDb.verificationStatus, "pending");
            assert.ok(profileInDb.verificationSubmittedAt);

            // Audit log verification
            const audit = await AuditLog.findOne({
                action: "engineer.verification_submitted",
                targetUserId: secondEngineerUser._id
            });
            assert.ok(audit, "AuditLog for verification submission must be created");
        });

        it("30. POST /api/v1/engineers/me/verification while pending returns HTTP 400 VERIFICATION_PENDING", async () => {
            const res = await client.post("/engineers/me/verification", {}, { token: secondEngineerToken });
            assert.strictEqual(res.status, 400);
            assert.strictEqual(res.body.code, "VERIFICATION_PENDING");
        });

        it("31. POST /api/v1/engineers/me/verification with Client token returns HTTP 403 Forbidden", async () => {
            const res = await client.post("/engineers/me/verification", {}, { token: clientToken });
            assert.strictEqual(res.status, 403);
            assert.strictEqual(res.body.success, false);
            assert.ok(res.body.message.includes("Forbidden"));
        });

        it("32. POST /api/v1/engineers/offer-test for pending engineer returns HTTP 403 ENGINEER_NOT_VERIFIED", async () => {
            const res = await client.post("/engineers/offer-test", {}, { token: secondEngineerToken });
            assert.strictEqual(res.status, 403);
            assert.strictEqual(res.body.code, "ENGINEER_NOT_VERIFIED");
            assert.strictEqual(res.body.verificationStatus, "pending");
        });

        it("33. PATCH /api/v1/engineers/:id/verification with non-admin token returns HTTP 403 Forbidden", async () => {
            const res = await client.patch(
                `/engineers/${secondEngineerUser._id}/verification`,
                { status: "verified" },
                { token: engineerToken }
            );
            assert.strictEqual(res.status, 403);
            assert.ok(res.body.message.includes("Forbidden"));
        });

        it("34. PATCH /api/v1/engineers/:id/verification with status rejected without reason returns HTTP 400", async () => {
            const res = await client.patch(
                `/engineers/${secondEngineerUser._id}/verification`,
                { status: "rejected" },
                { token: adminToken }
            );
            assert.strictEqual(res.status, 400);
            assert.strictEqual(res.body.success, false);
            assert.strictEqual(res.body.message, "Validation failed");
        });

        it("35. PATCH /api/v1/engineers/:id/verification with Admin token verifies engineer", async () => {
            const res = await client.patch(
                `/engineers/${secondEngineerUser._id}/verification`,
                { status: "verified" },
                { token: adminToken }
            );
            assert.strictEqual(res.status, 200);
            assert.strictEqual(res.body.success, true);
            assert.strictEqual(res.body.data.profile.verificationStatus, "verified");
            assert.ok(res.body.data.profile.verifiedAt);
            assert.strictEqual(res.body.data.profile.verifiedBy, adminUser._id.toString());

            // Database persistence verification
            const profileInDb = await EngineerProfile.findOne({ userId: secondEngineerUser._id });
            assert.strictEqual(profileInDb.verificationStatus, "verified");
            assert.ok(profileInDb.verifiedAt);
            assert.strictEqual(profileInDb.verifiedBy.toString(), adminUser._id.toString());

            // Audit log verification
            const audit = await AuditLog.findOne({
                action: "engineer.verification_verified",
                targetUserId: secondEngineerUser._id
            });
            assert.ok(audit, "AuditLog for verification approval must be created");
        });

        it("36. POST /api/v1/engineers/offer-test for verified engineer returns HTTP 200", async () => {
            const res = await client.post("/engineers/offer-test", {}, { token: secondEngineerToken });
            assert.strictEqual(res.status, 200);
            assert.strictEqual(res.body.success, true);
            assert.strictEqual(res.body.data.verificationStatus, "verified");
            assert.strictEqual(res.body.data.engineerId, secondEngineerUser._id.toString());
        });

        it("37. POST /api/v1/engineers/me/verification after verified returns HTTP 400 ALREADY_VERIFIED", async () => {
            const res = await client.post("/engineers/me/verification", {}, { token: secondEngineerToken });
            assert.strictEqual(res.status, 400);
            assert.strictEqual(res.body.code, "ALREADY_VERIFIED");
        });
    });

    // =========================================================================
    // SECTION D: Admin User Governance Workflows
    // =========================================================================
    describe("Section D: Admin User Governance Workflows", () => {
        let statusOpId;

        it("38. PATCH /api/v1/users/:id/status by non-admin returns HTTP 403 Forbidden", async () => {
            const res = await client.patch(
                `/users/${governanceTargetUser._id}/status`,
                { status: "suspended", operationId: crypto.randomUUID() },
                { token: clientToken }
            );
            assert.strictEqual(res.status, 403);
            assert.ok(res.body.message.includes("Forbidden"));
        });

        it("39. PATCH /api/v1/users/:id/status with Admin token suspends user", async () => {
            statusOpId = crypto.randomUUID();
            const res = await client.patch(
                `/users/${governanceTargetUser._id}/status`,
                { status: "suspended", operationId: statusOpId },
                { token: adminToken }
            );
            assert.strictEqual(res.status, 200);
            assert.strictEqual(res.body.success, true);
            assert.strictEqual(res.body.data.user.status, "suspended");
            assert.strictEqual(res.body.data.replayed, false);

            // Database persistence verification
            const targetInDb = await User.findById(governanceTargetUser._id);
            assert.strictEqual(targetInDb.status, "suspended");
            assert.strictEqual(targetInDb.tokenVersion, 1);
            assert.strictEqual(targetInDb.sessionSequence, 1);

            // Operation record and Audit log verification
            const opRecord = await OperationRecord.findOne({ operationId: statusOpId });
            assert.ok(opRecord, "OperationRecord must be stored");
            assert.strictEqual(opRecord.scope, "admin_status");

            const audit = await AuditLog.findOne({
                action: "user.status_updated",
                targetUserId: governanceTargetUser._id
            });
            assert.ok(audit, "AuditLog for status change must be created");
        });

        it("40. Suspended user's existing token rejected on GET /api/v1/users/me with HTTP 401", async () => {
            const res = await client.get("/users/me", { token: governanceTargetToken });
            assert.strictEqual(res.status, 401);
            assert.strictEqual(res.body.code, "UNAUTHORIZED");
            assert.strictEqual(res.body.message, "Invalid or expired token");
        });

        it("41. Idempotent replay: PATCH /api/v1/users/:id/status with same operationId returns replayed: true", async () => {
            const res = await client.patch(
                `/users/${governanceTargetUser._id}/status`,
                { status: "suspended", operationId: statusOpId },
                { token: adminToken }
            );
            assert.strictEqual(res.status, 200);
            assert.strictEqual(res.body.success, true);
            assert.strictEqual(res.body.data.replayed, true);
        });

        it("42. Conflicting operationId on PATCH /api/v1/users/:id/status returns HTTP 422", async () => {
            const res = await client.patch(
                `/users/${governanceTargetUser._id}/status`,
                { status: "active", operationId: statusOpId }, // different status
                { token: adminToken }
            );
            assert.strictEqual(res.status, 422);
            assert.strictEqual(res.body.code, "OPERATION_ID_CONFLICT");
        });

        it("43. PATCH /api/v1/users/:id/status restores user to active status", async () => {
            const newOpId = crypto.randomUUID();
            const res = await client.patch(
                `/users/${governanceTargetUser._id}/status`,
                { status: "active", operationId: newOpId },
                { token: adminToken }
            );
            assert.strictEqual(res.status, 200);
            assert.strictEqual(res.body.data.user.status, "active");

            const targetInDb = await User.findById(governanceTargetUser._id);
            assert.strictEqual(targetInDb.status, "active");
            assert.strictEqual(targetInDb.tokenVersion, 2);

            // Update local token for subsequent tests
            governanceTargetUser = targetInDb;
            governanceTargetToken = generateAccessToken(governanceTargetUser);
        });

        it("44. Sole active Admin protection: suspending sole Admin returns HTTP 409 LAST_ACTIVE_ADMIN", async () => {
            const otherAdmins = await User.find({ role: "Admin", status: "active", _id: { $ne: adminUser._id } });
            try {
                if (otherAdmins.length > 0) {
                    await User.updateMany({ _id: { $in: otherAdmins.map((a) => a._id) } }, { $set: { status: "suspended" } });
                }
                const res = await client.patch(
                    `/users/${adminUser._id}/status`,
                    { status: "suspended", operationId: crypto.randomUUID() },
                    { token: adminToken }
                );
                assert.strictEqual(res.status, 409);
                assert.strictEqual(res.body.code, "LAST_ACTIVE_ADMIN");
            } finally {
                if (otherAdmins.length > 0) {
                    await User.updateMany({ _id: { $in: otherAdmins.map((a) => a._id) } }, { $set: { status: "active" } });
                }
            }
        });

        it("45. PATCH /api/v1/users/:id/role by non-admin returns HTTP 403 Forbidden", async () => {
            const res = await client.patch(
                `/users/${governanceTargetUser._id}/role`,
                { role: "Client", operationId: crypto.randomUUID() },
                { token: clientToken }
            );
            assert.strictEqual(res.status, 403);
            assert.ok(res.body.message.includes("Forbidden"));
        });

        it("46. Demoting sole active Admin returns HTTP 409 LAST_ACTIVE_ADMIN", async () => {
            const otherAdmins = await User.find({ role: "Admin", status: "active", _id: { $ne: adminUser._id } });
            try {
                if (otherAdmins.length > 0) {
                    await User.updateMany({ _id: { $in: otherAdmins.map((a) => a._id) } }, { $set: { status: "suspended" } });
                }
                const res = await client.patch(
                    `/users/${adminUser._id}/role`,
                    { role: "Client", operationId: crypto.randomUUID() },
                    { token: adminToken }
                );
                assert.strictEqual(res.status, 409);
                assert.strictEqual(res.body.code, "LAST_ACTIVE_ADMIN");
            } finally {
                if (otherAdmins.length > 0) {
                    await User.updateMany({ _id: { $in: otherAdmins.map((a) => a._id) } }, { $set: { status: "active" } });
                }
            }
        });

        it("47. PATCH /api/v1/users/:id/role converts Engineer to Client and archives profile", async () => {
            const roleOpId = crypto.randomUUID();
            const res = await client.patch(
                `/users/${governanceTargetUser._id}/role`,
                { role: "Client", operationId: roleOpId },
                { token: adminToken }
            );
            assert.strictEqual(res.status, 200);
            assert.strictEqual(res.body.success, true);
            assert.strictEqual(res.body.data.user.role, "Client");

            // Database persistence verification
            const targetInDb = await User.findById(governanceTargetUser._id);
            assert.strictEqual(targetInDb.role, "Client");

            // Profile archival verification
            const profile = await EngineerProfile.findOne({ userId: governanceTargetUser._id });
            assert.ok(profile, "Profile document should be preserved");
            assert.strictEqual(profile.isArchived, true, "EngineerProfile must be archived");
            assert.ok(profile.archivedAt, "Archived timestamp must be set");

            // Audit log verification
            const audit = await AuditLog.findOne({
                action: "user.role_updated",
                targetUserId: governanceTargetUser._id
            });
            assert.ok(audit, "AuditLog for role change must be created");
        });

        it("48. DELETE /api/v1/users/:id by non-admin returns HTTP 403 Forbidden", async () => {
            const res = await client.delete(`/users/${governanceTargetUser._id}`, { token: clientToken });
            assert.strictEqual(res.status, 403);
            assert.ok(res.body.message.includes("Forbidden"));
        });

        it("49. Attempting to delete sole active Admin returns HTTP 409 LAST_ACTIVE_ADMIN", async () => {
            const otherAdmins = await User.find({ role: "Admin", status: "active", _id: { $ne: adminUser._id } });
            try {
                if (otherAdmins.length > 0) {
                    await User.updateMany({ _id: { $in: otherAdmins.map((a) => a._id) } }, { $set: { status: "suspended" } });
                }
                const res = await client.delete(`/users/${adminUser._id}`, { token: adminToken });
                assert.strictEqual(res.status, 409);
                assert.strictEqual(res.body.code, "LAST_ACTIVE_ADMIN");
            } finally {
                if (otherAdmins.length > 0) {
                    await User.updateMany({ _id: { $in: otherAdmins.map((a) => a._id) } }, { $set: { status: "active" } });
                }
            }
        });

        it("50. DELETE /api/v1/users/:id with Admin token soft-deletes and anonymizes user", async () => {
            const res = await client.delete(`/users/${governanceTargetUser._id}`, { token: adminToken });
            assert.strictEqual(res.status, 200);
            assert.strictEqual(res.body.success, true);
            assert.strictEqual(res.body.message, "User deleted successfully");

            // Database side effects verification
            const deletedUserInDb = await User.findById(governanceTargetUser._id);
            assert.strictEqual(deletedUserInDb.status, "deleted");
            assert.strictEqual(deletedUserInDb.name, "Deleted User");
            assert.strictEqual(deletedUserInDb.email, `deleted.${governanceTargetUser._id.toString()}@deleted.invalid`);
            assert.ok(deletedUserInDb.deletedAt);

            // Engineer profile purge verification
            const profile = await EngineerProfile.findOne({ userId: governanceTargetUser._id });
            assert.strictEqual(profile, null, "EngineerProfile must be removed on user deletion");

            // Audit log verification
            const audit = await AuditLog.findOne({
                action: "user.deleted",
                targetUserId: governanceTargetUser._id
            });
            assert.ok(audit, "AuditLog for user deletion must be created");
        });

        it("51. Deleted user cannot access /api/v1/users/me (returns HTTP 401 UNAUTHORIZED)", async () => {
            const res = await client.get("/users/me", { token: governanceTargetToken });
            assert.strictEqual(res.status, 401);
            assert.strictEqual(res.body.code, "UNAUTHORIZED");
        });
    });
});
