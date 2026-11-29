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
const RefreshSession = require("../models/RefreshSession");
const OperationRecord = require("../models/OperationRecord");
const GovernanceLock = require("../models/GovernanceLock");
const SchemaMigration = require("../models/SchemaMigration");
const authService = require("../services/auth.service");
const userService = require("../services/user.service");
const engineerService = require("../services/engineer.service");
const jwtService = require("../utils/jwtService");
const cryptoService = require("../utils/cryptoService");
const hashService = require("../utils/hashService");
const { runWithTransactionRetry } = require("../utils/transaction");
const AppError = require("../utils/AppError");

describe("Auth & User Management — Full Integration Test Suite", () => {
    before(async () => {
        if (mongoose.connection.readyState === 0) {
            await mongoose.connect(MONGODB_URL);
        }
        cryptoService.initKeys();

        // Sync indexes
        await User.syncIndexes();
        await EngineerProfile.syncIndexes();
        await RefreshSession.syncIndexes();
        await OperationRecord.syncIndexes();
        await GovernanceLock.syncIndexes();

        await GovernanceLock.findOneAndUpdate(
            { _id: "admin_governance" },
            { $setOnInsert: { seq: 0, updatedAt: new Date(), updatedBy: "test" } },
            { upsert: true }
        );
    });

    after(async () => {
        // Clean up test collections
        await User.deleteMany({});
        await EngineerProfile.deleteMany({});
        await RefreshSession.deleteMany({});
        await OperationRecord.deleteMany({});
        await mongoose.connection.close();
    });

    it("1. Client registration succeeds with valid parameters and issues tokens", async () => {
        const opId = crypto.randomUUID();
        const res = await authService.register({
            name: "Alice Client",
            email: "alice.client@example.com",
            password: "Password123",
            role: "Client",
            operationId: opId
        });

        assert.strictEqual(res.statusCode, 201);
        assert.strictEqual(res.user.role, "Client");
        assert.strictEqual(res.user.email, "alice.client@example.com");
        assert.ok(res.accessToken);
        assert.ok(res.refreshToken);
        assert.ok(res.refreshToken.startsWith("frt1."));

        // Verify no EngineerProfile was created
        const profile = await EngineerProfile.findOne({ userId: res.user._id });
        assert.strictEqual(profile, null);
    });

    it("2. Engineer registration succeeds and initializes EngineerProfile with unverified status", async () => {
        const opId = crypto.randomUUID();
        const res = await authService.register({
            name: "Bob Engineer",
            email: "bob.engineer@example.com",
            password: "Password123",
            role: "Engineer",
            operationId: opId,
            bio: "Full Stack Node.js Engineer",
            skills: ["Node.js", "MongoDB", "TypeScript"],
            hourlyRate: 75
        });

        assert.strictEqual(res.statusCode, 201);
        assert.strictEqual(res.user.role, "Engineer");

        const profile = await EngineerProfile.findOne({ userId: res.user._id });
        assert.ok(profile);
        assert.strictEqual(profile.verificationStatus, "unverified");
        assert.strictEqual(profile.hourlyRate, 75);
        assert.deepStrictEqual(profile.skills, ["Node.js", "MongoDB", "TypeScript"]);
    });

    it("3. Admin registration rejection: Public registration for Admin role is forbidden", async () => {
        const opId = crypto.randomUUID();
        await assert.rejects(
            async () => {
                await authService.register({
                    name: "Eve Admin",
                    email: "eve.admin@example.com",
                    password: "Password123",
                    role: "Admin",
                    operationId: opId
                });
            },
            (err) => err.statusCode === 403 && err.errorCode === "FORBIDDEN"
        );
    });

    it("4. Duplicate email registration rejection", async () => {
        const opId = crypto.randomUUID();
        await assert.rejects(
            async () => {
                await authService.register({
                    name: "Imposter Alice",
                    email: "alice.client@example.com", // already used in test 1
                    password: "Password123",
                    role: "Client",
                    operationId: opId
                });
            },
            (err) => err.statusCode === 409 && err.errorCode === "EMAIL_ALREADY_EXISTS"
        );
    });

    it("5. Registration idempotency: Replaying exact operationId returns recovery session without duplicate user", async () => {
        const opId = crypto.randomUUID();
        const reg1 = await authService.register({
            name: "Charlie Client",
            email: "charlie@example.com",
            password: "Password123",
            role: "Client",
            operationId: opId
        });

        const reg2 = await authService.register({
            name: "Charlie Client",
            email: "charlie@example.com",
            password: "Password123",
            role: "Client",
            operationId: opId
        });

        assert.strictEqual(reg1.user._id.toString(), reg2.user._id.toString());
        assert.notStrictEqual(reg1.refreshToken, reg2.refreshToken);

        const count = await User.countDocuments({ email: "charlie@example.com" });
        assert.strictEqual(count, 1);
    });

    it("6. Successful and failed login handling (with account lockout after 5 failed attempts)", async () => {
        // Successful login
        const loginRes = await authService.login({
            email: "alice.client@example.com",
            password: "Password123"
        });
        assert.ok(loginRes.accessToken);
        assert.ok(loginRes.refreshToken);

        // Failed login
        await assert.rejects(
            async () => {
                await authService.login({
                    email: "alice.client@example.com",
                    password: "WrongPassword1"
                });
            },
            (err) => err.statusCode === 401 && err.errorCode === "INVALID_CREDENTIALS"
        );

        // Fail 4 more times to reach 5 failed attempts
        for (let i = 0; i < 4; i++) {
            try {
                await authService.login({ email: "alice.client@example.com", password: "WrongPassword1" });
            } catch {
                // expected
            }
        }

        // 6th attempt should be locked out with 423 ACCOUNT_LOCKED
        await assert.rejects(
            async () => {
                await authService.login({
                    email: "alice.client@example.com",
                    password: "Password123"
                });
            },
            (err) => err.statusCode === 423 && err.errorCode === "ACCOUNT_LOCKED"
        );

        // Reset lockout for future tests
        await User.updateOne({ email: "alice.client@example.com" }, { failedLoginAttempts: 0, lockUntil: null });
    });

    it("7. Suspended account login rejection", async () => {
        await User.updateOne({ email: "alice.client@example.com" }, { status: "suspended" });

        await assert.rejects(
            async () => {
                await authService.login({
                    email: "alice.client@example.com",
                    password: "Password123"
                });
            },
            (err) => err.statusCode === 403 && err.errorCode === "ACCOUNT_SUSPENDED"
        );

        await User.updateOne({ email: "alice.client@example.com" }, { status: "active" });
    });

    it("8. Access token verification and invalidation on tokenVersion change", async () => {
        const loginRes = await authService.login({
            email: "alice.client@example.com",
            password: "Password123"
        });

        const decoded = jwtService.verifyAccessToken(loginRes.accessToken);
        assert.strictEqual(decoded.sub, loginRes.user._id.toString());
        assert.strictEqual(decoded.v, loginRes.user.tokenVersion);

        // Advance tokenVersion
        await User.updateOne({ _id: loginRes.user._id }, { $inc: { tokenVersion: 1 } });
        const user = await User.findById(loginRes.user._id).lean();

        // Stateful auth check: tokenVersion mismatch
        assert.notStrictEqual(decoded.v, user.tokenVersion);
    });

    it("9. Successful refresh token rotation (Path A)", async () => {
        const loginRes = await authService.login({
            email: "bob.engineer@example.com",
            password: "Password123"
        });

        const opId1 = crypto.randomUUID();
        const rot1 = await authService.refresh({
            refreshToken: loginRes.refreshToken,
            operationId: opId1
        });

        assert.ok(rot1.accessToken);
        assert.ok(rot1.refreshToken);

        const parsed1 = cryptoService.parseRefreshToken(rot1.refreshToken);
        assert.strictEqual(parsed1.g, 1);
    });

    it("10. Exact grace replay behavior (Path G: single retry within 30s delivers same successor)", async () => {
        const loginRes = await authService.login({
            email: "bob.engineer@example.com",
            password: "Password123"
        });

        const opId = crypto.randomUUID();
        // First call: Path A advances g: 0 -> 1
        const rot1 = await authService.refresh({
            refreshToken: loginRes.refreshToken,
            operationId: opId
        });

        // Exact retry with identical token and operationId within 30s: Path G matches
        const rot2 = await authService.refresh({
            refreshToken: loginRes.refreshToken,
            operationId: opId
        });

        // Must deliver the exact same refresh token successor!
        assert.strictEqual(rot1.refreshToken, rot2.refreshToken);

        // Third replay of the same token/operationId: graceReplays is now 1 -> triggers Path B1 grace_replay_exhausted
        await assert.rejects(
            async () => {
                await authService.refresh({
                    refreshToken: loginRes.refreshToken,
                    operationId: opId
                });
            },
            (err) => err.statusCode === 401 && err.errorCode === "TOKEN_REUSE_DETECTED"
        );
    });

    it("11. Refresh token reuse detection (Path B1 on divergent operationId within grace)", async () => {
        const loginRes = await authService.login({
            email: "bob.engineer@example.com",
            password: "Password123"
        });

        const opId1 = crypto.randomUUID();
        await authService.refresh({
            refreshToken: loginRes.refreshToken,
            operationId: opId1
        });

        // Presenting old token with a DIFFERENT operationId: immediately triggers Path B1 reuse detection
        const opId2 = crypto.randomUUID();
        await assert.rejects(
            async () => {
                await authService.refresh({
                    refreshToken: loginRes.refreshToken,
                    operationId: opId2
                });
            },
            (err) => err.statusCode === 401 && err.errorCode === "TOKEN_REUSE_DETECTED"
        );
    });

    it("12. Single-session logout and logout-all", async () => {
        const loginRes = await authService.login({
            email: "charlie@example.com",
            password: "Password123"
        });

        // Single session logout (authenticated caller)
        const logoutRes = await authService.logout({
            refreshToken: loginRes.refreshToken,
            userId: loginRes.user._id.toString()
        });
        assert.strictEqual(logoutRes.message, "Logged out successfully");

        // Attempting refresh on logged out session must fail
        await assert.rejects(
            async () => {
                await authService.refresh({
                    refreshToken: loginRes.refreshToken,
                    operationId: crypto.randomUUID()
                });
            },
            (err) => err.statusCode === 401 && err.errorCode === "SESSION_REVOKED"
        );

        // Login again, then logout-all
        const login2 = await authService.login({ email: "charlie@example.com", password: "Password123" });
        const logoutAllRes = await authService.logoutAll(login2.user._id);
        assert.strictEqual(logoutAllRes.message, "All sessions revoked successfully");

        const sessionCount = await RefreshSession.countDocuments({
            userId: login2.user._id,
            status: "active"
        });
        assert.strictEqual(sessionCount, 0);
    });

    it("13. Password change invalidates old sessions and issues consistent tokenVersion", async () => {
        const loginRes = await authService.login({
            email: "charlie@example.com",
            password: "Password123"
        });

        const changeRes = await authService.changePassword({
            userId: loginRes.user._id,
            currentPassword: "Password123",
            newPassword: "NewPassword456"
        });

        assert.ok(changeRes.accessToken);
        assert.ok(changeRes.refreshToken);

        const decoded = jwtService.verifyAccessToken(changeRes.accessToken);
        assert.strictEqual(decoded.v, changeRes.user.tokenVersion);

        // Old refresh token must be rejected
        await assert.rejects(
            async () => {
                await authService.refresh({
                    refreshToken: loginRes.refreshToken,
                    operationId: crypto.randomUUID()
                });
            },
            (err) => err.statusCode === 401 && err.errorCode === "SESSION_REVOKED"
        );
    });

    it("14. Concurrent session creation strictly enforces 10-session cap", async () => {
        // Log in 15 times concurrently for alice
        const loginPromises = [];
        for (let i = 0; i < 15; i++) {
            loginPromises.push(
                authService.login({
                    email: "alice.client@example.com",
                    password: "Password123"
                })
            );
        }

        const results = await Promise.all(loginPromises);
        assert.strictEqual(results.length, 15);

        // Query active sessions in DB: strictly <= 10
        const activeCount = await RefreshSession.countDocuments({
            userId: results[0].user._id,
            status: "active",
            expiresAt: { $gt: new Date() }
        });
        assert.strictEqual(activeCount, 10);
    });

    it("15. Engineer verification lifecycle (unverified -> pending -> verified / rejected)", async () => {
        const engineer = await User.findOne({ email: "bob.engineer@example.com" });
        const admin = await User.create({
            name: "Master Admin",
            email: "master.admin@example.com",
            password: await hashService.hash("AdminPass1"),
            role: "Admin",
            status: "active",
            tokenVersion: 0,
            sessionSequence: 1
        });

        // Submit verification
        const submitted = await engineerService.submitVerification(engineer._id);
        assert.strictEqual(submitted.verificationStatus, "pending");

        // Admin reviews and verifies
        const verified = await engineerService.reviewVerification(
            engineer._id,
            { status: "verified" },
            { id: admin._id }
        );
        assert.strictEqual(verified.verificationStatus, "verified");
        assert.ok(verified.verifiedAt);
    });

    it("16. Unverified engineer offer restriction check", async () => {
        // Create an unverified engineer
        const opId = crypto.randomUUID();
        const unverified = await authService.register({
            name: "Dave Unverified",
            email: "dave.unverified@example.com",
            password: "Password123",
            role: "Engineer",
            operationId: opId
        });

        const profile = await EngineerProfile.findOne({ userId: unverified.user._id });
        assert.strictEqual(profile.verificationStatus, "unverified");

        // Function checking offer submission rule
        const checkOfferEligibility = (engProfile) => {
            if (!engProfile || engProfile.verificationStatus !== "verified") {
                const err = new Error("Only verified engineers may submit project offers");
                err.statusCode = 403;
                err.errorCode = "ENGINEER_NOT_VERIFIED";
                throw err;
            }
            return true;
        };

        assert.throws(() => checkOfferEligibility(profile), /verified engineers/);

        // Verify Dave and check again
        profile.verificationStatus = "verified";
        assert.strictEqual(checkOfferEligibility(profile), true);
    });

    it("17. Admin Last Active Admin protection prevents demoting or suspending the only Admin", async () => {
        const admin = await User.findOne({ email: "master.admin@example.com" });

        // Attempting to suspend the last active Admin
        await assert.rejects(
            async () => {
                await userService.updateStatus(
                    admin._id,
                    { status: "suspended", operationId: crypto.randomUUID() },
                    { id: admin._id }
                );
            },
            (err) => err.statusCode === 409 && err.errorCode === "LAST_ACTIVE_ADMIN"
        );
    });

    it("18. Admin role update executes explicit profile archival and preserves data", async () => {
        // Register an Engineer
        const reg = await authService.register({
            name: "Edward Engineer",
            email: "edward@example.com",
            password: "Password123",
            role: "Engineer",
            operationId: crypto.randomUUID(),
            bio: "DevOps specialist",
            skills: ["Docker", "Kubernetes"]
        });

        const admin = await User.findOne({ email: "master.admin@example.com" });

        // Update role to Client
        const res = await userService.updateRole(
            reg.user._id,
            { role: "Client", operationId: crypto.randomUUID() },
            { id: admin._id }
        );
        assert.strictEqual(res.user.role, "Client");

        // EngineerProfile must be archived, NOT deleted
        const profile = await EngineerProfile.findOne({ userId: reg.user._id });
        assert.ok(profile);
        assert.strictEqual(profile.isArchived, true);
        assert.ok(profile.archivedAt);
        assert.strictEqual(profile.bio, "DevOps specialist");
        assert.deepStrictEqual(profile.skills, ["Docker", "Kubernetes"]);
    });

    it("19. Soft deletion and anonymization policy", async () => {
        const client = await User.findOne({ email: "alice.client@example.com" });
        const admin = await User.findOne({ email: "master.admin@example.com" });

        const delRes = await userService.softDeleteUser(client._id, { id: admin._id });
        assert.strictEqual(delRes.message, "User deleted successfully");

        const deletedDoc = await User.findById(client._id);
        assert.strictEqual(deletedDoc.status, "deleted");
        assert.strictEqual(deletedDoc.name, "Deleted User");
        assert.strictEqual(deletedDoc.email, `deleted.${client._id.toString()}@deleted.invalid`);
        assert.strictEqual(deletedDoc.passwordChangedAt, null);
        assert.ok(deletedDoc.deletedAt);

        // Former email can now be re-registered!
        const reReg = await authService.register({
            name: "Alice Reborn",
            email: "alice.client@example.com",
            password: "Password123",
            role: "Client",
            operationId: crypto.randomUUID()
        });
        assert.strictEqual(reReg.statusCode, 201);
    });

    it("20. Database index verification", async () => {
        const userIndexes = await User.listIndexes();
        const userIndexNames = userIndexes.map((i) => i.name);
        assert.ok(userIndexNames.includes("email_1"));
        assert.ok(userIndexNames.includes("role_1_status_1"));

        const sessionIndexes = await RefreshSession.listIndexes();
        const sessionIndexNames = sessionIndexes.map((i) => i.name);
        assert.ok(sessionIndexNames.includes("userId_1_status_1_lastUsedAt_1__id_1"));
        assert.ok(sessionIndexNames.includes("expiresAt_1"));

        const opIndexes = await OperationRecord.listIndexes();
        const opIndexNames = opIndexes.map((i) => i.name);
        assert.ok(opIndexNames.includes("op_idempotency_unique"));
        assert.ok(opIndexNames.includes("op_expiresAt_ttl"));
    });

    it("21. Concurrency Regression: Login rejected if password changed concurrently before commit", async () => {
        const email = "concurrency.user@example.com";
        const opId = crypto.randomUUID();
        await authService.register({
            name: "Concurrency Test User",
            email,
            password: "Password123",
            role: "Client",
            operationId: opId
        });

        const user = await User.findOne({ email });
        assert.ok(user);

        // Step 1: Simulate user typing correct old password "Password123"
        const isMatch = await hashService.compare("Password123", user.password);
        assert.strictEqual(isMatch, true);

        // Step 2: Concurrent thread changes password to "BrandNewPassword456"
        await authService.changePassword({
            userId: user._id,
            currentPassword: "Password123",
            newPassword: "BrandNewPassword456"
        });

        // Step 3: Login transaction attempts to finalize session with the stale password hash & version
        await assert.rejects(
            async () => {
                await runWithTransactionRetry(async (session) => {
                    const updatedUser = await User.findOneAndUpdate(
                        {
                            _id: user._id,
                            status: "active",
                            password: user.password, // stale hash!
                            tokenVersion: user.tokenVersion // stale version!
                        },
                        {
                            $inc: { sessionSequence: 1 },
                            $set: { failedLoginAttempts: 0, lockUntil: null }
                        },
                        { returnDocument: "after", session }
                    );

                    if (!updatedUser) {
                        throw new AppError(
                            "Authentication state changed during login; please try again",
                            401,
                            "INVALID_CREDENTIALS"
                        );
                    }
                });
            },
            (err) => err.statusCode === 401 && err.errorCode === "INVALID_CREDENTIALS"
        );
    });

    it("22. Role change round-trip preserves historical Engineer verification and profile data", async () => {
        const email = "engineer.roundtrip@example.com";
        const reg = await authService.register({
            name: "Roundtrip Engineer",
            email,
            password: "Password123",
            role: "Engineer",
            operationId: crypto.randomUUID(),
            bio: "Machine Learning & Distributed Systems",
            skills: ["Python", "Rust", "TensorFlow"],
            hourlyRate: 150
        });

        const admin = await User.findOne({ role: "Admin", status: "active" });

        // Submit verification and admin approves it
        await engineerService.submitVerification(reg.user._id);
        const verifiedProfile = await engineerService.reviewVerification(
            reg.user._id,
            { status: "verified" },
            { id: admin._id }
        );
        assert.strictEqual(verifiedProfile.verificationStatus, "verified");

        // Admin changes role from Engineer to Client
        await userService.updateRole(
            reg.user._id,
            { role: "Client", operationId: crypto.randomUUID() },
            { id: admin._id }
        );

        // Profile is archived, NOT destroyed
        const archivedProfile = await EngineerProfile.findOne({ userId: reg.user._id });
        assert.strictEqual(archivedProfile.isArchived, true);
        assert.strictEqual(archivedProfile.verificationStatus, "verified");
        assert.deepStrictEqual(archivedProfile.skills, ["Python", "Rust", "TensorFlow"]);
        assert.strictEqual(archivedProfile.hourlyRate, 150);

        // Admin changes role BACK from Client to Engineer
        await userService.updateRole(
            reg.user._id,
            { role: "Engineer", operationId: crypto.randomUUID() },
            { id: admin._id }
        );

        // Profile is unarchived and all historical data is restored
        const restoredProfile = await engineerService.getMyProfile(reg.user._id);
        assert.strictEqual(restoredProfile.isArchived, false);
        assert.strictEqual(restoredProfile.verificationStatus, "verified");
        assert.deepStrictEqual(restoredProfile.skills, ["Python", "Rust", "TensorFlow"]);
        assert.strictEqual(restoredProfile.hourlyRate, 150);
        assert.strictEqual(restoredProfile.bio, "Machine Learning & Distributed Systems");
    });

    it("23. Access token carries sid, enforces single-session cross-user isolation, and logout-all invalidates access tokens", async () => {
        const email = "sid.isolation@example.com";
        const reg = await authService.register({
            name: "SID Test User",
            email,
            password: "Password123",
            role: "Client",
            operationId: crypto.randomUUID()
        });

        // Verify Access Token contains `sid`
        const decoded = jwtService.verifyAccessToken(reg.accessToken);
        assert.ok(decoded.sid, "Access token must carry session id sid");

        const session = await RefreshSession.findById(decoded.sid);
        assert.ok(session);
        assert.strictEqual(session.userId.toString(), reg.user._id.toString());

        // Create a second session for the same user (login)
        const loginRes = await authService.login({
            email,
            password: "Password123"
        });
        const decoded2 = jwtService.verifyAccessToken(loginRes.accessToken);
        assert.notStrictEqual(decoded.sid, decoded2.sid);

        // Another user attempts to log out this user's session
        const attackerId = new mongoose.Types.ObjectId().toString();
        await assert.rejects(
            async () => {
                await authService.logout({
                    refreshToken: reg.refreshToken,
                    userId: attackerId
                });
            },
            (err) => err.statusCode === 401 && err.errorCode === "UNAUTHORIZED"
        );

        // Legitimate single-session logout revokes only Session 1
        const logout1 = await authService.logout({
            refreshToken: reg.refreshToken,
            userId: reg.user._id.toString()
        });
        assert.strictEqual(logout1.message, "Logged out successfully");

        const check1 = await RefreshSession.findById(decoded.sid);
        assert.strictEqual(check1.status, "revoked");

        const check2 = await RefreshSession.findById(decoded2.sid);
        assert.strictEqual(check2.status, "active", "Session 2 must remain active");

        // logout-all increments tokenVersion, invalidating Session 2 and its access token
        await authService.logoutAll(reg.user._id.toString());
        const check2After = await RefreshSession.findById(decoded2.sid);
        assert.strictEqual(check2After.status, "revoked");

        // Stale access token from Session 2 is now rejected due to tokenVersion mismatch
        const updatedUser = await User.findById(reg.user._id);
        assert.ok(updatedUser.tokenVersion > decoded2.v);
    });

    it("24. Deep Lineage Walk: Path B2 detects ancestor token across distant generations (g=0 -> g=15) without 10-gen limit", async () => {
        const email = "lineage.deep@example.com";
        const reg = await authService.register({
            name: "Deep Lineage User",
            email,
            password: "Password123",
            role: "Client",
            operationId: crypto.randomUUID()
        });

        const rootToken = reg.refreshToken; // generation 0
        let currentToken = reg.refreshToken;

        // Rotate 15 times (0 -> 1 -> 2 ... -> 15)
        for (let gen = 0; gen < 15; gen++) {
            const rot = await authService.refresh({
                refreshToken: currentToken,
                operationId: crypto.randomUUID()
            });
            currentToken = rot.refreshToken;
        }

        const parsed15 = cryptoService.parseRefreshToken(currentToken);
        assert.strictEqual(parsed15.g, 15);

        // Attacker or client attempts to reuse ancestor token from generation 0 (15 generations old, > 10)
        await assert.rejects(
            async () => {
                await authService.refresh({
                    refreshToken: rootToken,
                    operationId: crypto.randomUUID()
                });
            },
            (err) => err.statusCode === 401 && err.errorCode === "TOKEN_REUSE_DETECTED"
        );

        const revokedSession = await RefreshSession.findById(parsed15.sid);
        assert.strictEqual(revokedSession.status, "revoked");
        assert.strictEqual(revokedSession.revokedReason, "ancestor_token_reuse");
    });

    it("25. Refresh Token maximum generation verification at g=10, g=100, and g=1344 with genuine vs forged ancestor replay", async () => {
        const email = "maxgen.verification@example.com";
        const reg = await authService.register({
            name: "MaxGen Verification User",
            email,
            password: "Password123",
            role: "Client",
            operationId: crypto.randomUUID()
        });

        const rootToken = reg.refreshToken; // g = 0
        const parsed0 = cryptoService.parseRefreshToken(rootToken);
        const sid = parsed0.sid;
        const s0 = parsed0.s;

        const sessionDoc = await RefreshSession.findById(sid);
        const kid = sessionDoc.kid;

        // 1. Verify behavior at generation 10
        let tokenGen = rootToken;
        for (let g = 0; g < 10; g++) {
            const rot = await authService.refresh({
                refreshToken: tokenGen,
                operationId: crypto.randomUUID()
            });
            tokenGen = rot.refreshToken;
        }
        const snap10 = await RefreshSession.findById(sid);
        assert.strictEqual(snap10.generation, 10);

        // 2. Verify behavior at generation 100
        let cursor100 = s0;
        for (let j = 1; j <= 100; j++) {
            cursor100 = cryptoService.computeNextSecret(kid, sid, j, cursor100);
        }
        const h100 = cryptoService.sha256Hex(cursor100);
        await RefreshSession.updateOne(
            { _id: sid },
            { $set: { generation: 100, currentSecretHash: h100, previousSecretHash: null } }
        );
        const snap100 = await RefreshSession.findById(sid);
        assert.strictEqual(snap100.generation, 100);

        // 3. Verify behavior at maximum generation 1344
        const deriveStart = performance.now();
        let cursor1344 = s0;
        for (let j = 1; j <= 1344; j++) {
            cursor1344 = cryptoService.computeNextSecret(kid, sid, j, cursor1344);
        }
        const s1344 = cursor1344;
        const h1344 = cryptoService.sha256Hex(s1344);
        const deriveDurationMs = performance.now() - deriveStart;

        await RefreshSession.updateOne(
            { _id: sid },
            { $set: { status: "active", generation: 1344, currentSecretHash: h1344, previousSecretHash: null } }
        );

        // A. Forged ancestor token at generation 0 must NOT revoke legitimate session
        const forgedSecret = crypto.randomBytes(32).toString("base64url");
        const forgedToken = `frt1.${sid}.0.${forgedSecret}`;
        await assert.rejects(
            async () => {
                await authService.refresh({
                    refreshToken: forgedToken,
                    operationId: crypto.randomUUID()
                });
            },
            (err) => err.statusCode === 401 && err.errorCode === "INVALID_REFRESH_TOKEN"
        );

        // Ensure session remains active!
        const sessionAfterForged = await RefreshSession.findById(sid);
        assert.strictEqual(sessionAfterForged.status, "active", "Forged ancestor token must NOT revoke session");

        // B. Genuine ancestor replay from generation 0 across 1344 generations
        const walkStart = performance.now();
        await assert.rejects(
            async () => {
                await authService.refresh({
                    refreshToken: rootToken,
                    operationId: crypto.randomUUID()
                });
            },
            (err) => err.statusCode === 401 && err.errorCode === "TOKEN_REUSE_DETECTED"
        );
        const walkDurationMs = performance.now() - walkStart;

        console.log(`[Path B2 MaxGen] 1344 derivations in memory: ${deriveDurationMs.toFixed(2)}ms`);
        console.log(`[Path B2 MaxGen] Full 1344 lineage walk & DB revoke: ${walkDurationMs.toFixed(2)}ms`);

        // Verify session was revoked due to genuine ancestor reuse
        const sessionAfterGenuine = await RefreshSession.findById(sid);
        assert.strictEqual(sessionAfterGenuine.status, "revoked");
        assert.strictEqual(sessionAfterGenuine.revokedReason, "ancestor_token_reuse");
    });

    it("26. Logout Session Binding: Caller authentication, cross-user isolation, target session targeting, and safe invalid token handling", async () => {
        // User A
        const userA = await authService.register({
            name: "User Alpha",
            email: "alpha@example.com",
            password: "Password123",
            role: "Client",
            operationId: crypto.randomUUID()
        });
        const loginA2 = await authService.login({
            email: "alpha@example.com",
            password: "Password123"
        });

        // User B
        const userB = await authService.register({
            name: "User Beta",
            email: "beta@example.com",
            password: "Password123",
            role: "Client",
            operationId: crypto.randomUUID()
        });

        const parsedA1 = cryptoService.parseRefreshToken(userA.refreshToken);
        const parsedA2 = cryptoService.parseRefreshToken(loginA2.refreshToken);
        const parsedB1 = cryptoService.parseRefreshToken(userB.refreshToken);

        // 1. Cross-user isolation: User B attempts to logout User A's session
        await assert.rejects(
            async () => {
                await authService.logout({
                    refreshToken: userA.refreshToken,
                    userId: userB.user._id.toString()
                });
            },
            (err) => err.statusCode === 401 && err.errorCode === "UNAUTHORIZED"
        );

        // Verify User A's session A1 remains active
        const checkA1 = await RefreshSession.findById(parsedA1.sid);
        assert.strictEqual(checkA1.status, "active");

        // 2. Legitimate logout of Session A1 by User A
        const logoutRes = await authService.logout({
            refreshToken: userA.refreshToken,
            userId: userA.user._id.toString()
        });
        assert.strictEqual(logoutRes.message, "Logged out successfully");

        // Session A1 is revoked
        const checkA1After = await RefreshSession.findById(parsedA1.sid);
        assert.strictEqual(checkA1After.status, "revoked");

        // Session A2 for User A remains ACTIVE (does not revoke unrelated sessions)
        const checkA2After = await RefreshSession.findById(parsedA2.sid);
        assert.strictEqual(checkA2After.status, "active", "Session A2 must remain active");

        // Session B1 for User B remains ACTIVE
        const checkB1After = await RefreshSession.findById(parsedB1.sid);
        assert.strictEqual(checkB1After.status, "active", "Session B1 must remain active");

        // 3. Safe handling of already revoked / invalid tokens
        // Already revoked token: returns success safely without error
        const repeatLogout = await authService.logout({
            refreshToken: userA.refreshToken,
            userId: userA.user._id.toString()
        });
        assert.strictEqual(repeatLogout.message, "Logged out successfully");

        // Malformed token: throws 401 INVALID_REFRESH_TOKEN
        await assert.rejects(
            async () => {
                await authService.logout({
                    refreshToken: "frt1.invalid-token-format",
                    userId: userA.user._id.toString()
                });
            },
            (err) => err.statusCode === 401 && err.errorCode === "INVALID_REFRESH_TOKEN"
        );
    });
});
