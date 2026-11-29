const User = require("../models/User");
const EngineerProfile = require("../models/EngineerProfile");
const RefreshSession = require("../models/RefreshSession");
const OperationRecord = require("../models/OperationRecord");
const AuditLog = require("../models/AuditLog");
const hashService = require("../utils/hashService");
const jwtService = require("../utils/jwtService");
const cryptoService = require("../utils/cryptoService");
const AppError = require("../utils/AppError");
const { runWithTransactionRetry } = require("../utils/transaction");

const MAX_ACTIVE_SESSIONS = 10;
const AUDIT_RETENTION_MS = 180 * 24 * 60 * 60 * 1000;

class AuthService {
    async register({ name, email, password, role, operationId, bio, skills, hourlyRate, ip, userAgent }) {
        if (role === "Admin") {
            throw new AppError("Public registration for Admin role is forbidden", 403, "FORBIDDEN");
        }

        const canonicalPayload = {
            email,
            name,
            role,
            bio: bio || "",
            skills: skills || [],
            hourlyRate: hourlyRate ?? null
        };
        const canonicalString =
            cryptoService.canonicalJson(canonicalPayload) +
            "\0" +
            operationId.toLowerCase() +
            "\0" +
            password;
        const fingerprint = cryptoService.computeOpFingerprint(cryptoService.activeOpKey, canonicalString);

        // Pre-transaction check: Look up unexpired OperationRecord
        const activeOp = await OperationRecord.findOne({
            scope: "register",
            actorKey: "anon",
            operationId,
            $expr: { $gt: ["$expiresAt", "$$NOW"] }
        })
            .readConcern("majority")
            .lean();

        if (activeOp) {
            const matchesFingerprint = cryptoService.verifyOpFingerprint(activeOp.fingerprint, canonicalString);
            if (!matchesFingerprint) {
                throw new AppError(
                    "Operation ID already used with different registration parameters",
                    422,
                    "OPERATION_ID_CONFLICT"
                );
            }

            // Transaction T2: Registration Recovery
            const { s0, h0 } = cryptoService.generateRootSecret();
            return await runWithTransactionRetry(async (session) => {
                const user = await User.findOne({
                    _id: activeOp.result.user._id,
                    status: "active",
                    tokenVersion: 0,
                    passwordChangedAt: null
                }).session(session);

                if (!user) {
                    throw new AppError(
                        "Account state has already advanced since initial registration; please log in",
                        409,
                        "ACCOUNT_STATE_ADVANCED"
                    );
                }

                // Participate in atomic sessionSequence write for strict session cap serialization
                await User.findOneAndUpdate(
                    { _id: user._id },
                    { $inc: { sessionSequence: 1 } },
                    { session }
                );

                // Enforce session cap
                await this.enforceSessionCap(user._id, session);

                const [newSession] = await RefreshSession.create(
                    [
                        {
                            userId: user._id,
                            userTokenVersion: 0,
                            status: "active",
                            generation: 0,
                            kid: cryptoService.activeRefreshKid,
                            currentSecretHash: h0,
                            previousSecretHash: null,
                            lastOperationIdHash: null,
                            graceReplays: 0,
                            rotatedAt: null,
                            lastUsedAt: new Date(),
                            expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
                            ip: ip || "unknown",
                            userAgent: userAgent || "unknown"
                        }
                    ],
                    { session }
                );

                await AuditLog.create(
                    [
                        {
                            action: "auth.register.recovery_session_issued",
                            actorId: user._id,
                            targetUserId: user._id,
                            ip: ip || "unknown",
                            userAgent: userAgent || "unknown",
                            metadata: { operationId },
                            expiresAt: new Date(Date.now() + AUDIT_RETENTION_MS)
                        }
                    ],
                    { session }
                );

                const accessToken = jwtService.signAccessToken({
                    sub: user._id.toString(),
                    role: user.role,
                    v: 0,
                    sid: newSession._id.toString()
                });

                return {
                    statusCode: 201,
                    user: user.toJSON(),
                    accessToken,
                    refreshToken: `frt1.${newSession._id.toString()}.0.${s0}`
                };
            });
        }

        // Clean up expired OperationRecord outside transaction
        await OperationRecord.deleteOne({
            scope: "register",
            actorKey: "anon",
            operationId,
            $expr: { $lte: ["$expiresAt", "$$NOW"] }
        });

        // Hash password with cost 12
        const passwordHash = await hashService.hash(password);
        const { s0, h0 } = cryptoService.generateRootSecret();

        // Transaction T1: Normal Registration
        try {
            return await runWithTransactionRetry(async (session) => {
                const [user] = await User.create(
                    [
                        {
                            name,
                            email,
                            password: passwordHash,
                            role,
                            status: "active",
                            tokenVersion: 0,
                            sessionSequence: 1,
                            failedLoginAttempts: 0,
                            lockUntil: null,
                            passwordChangedAt: null
                        }
                    ],
                    { session }
                );

                if (role === "Engineer") {
                    await EngineerProfile.create(
                        [
                            {
                                userId: user._id,
                                bio: bio || "",
                                skills: skills || [],
                                hourlyRate: hourlyRate ?? null,
                                verificationStatus: "unverified"
                            }
                        ],
                        { session }
                    );
                }

                const [newSession] = await RefreshSession.create(
                    [
                        {
                            userId: user._id,
                            userTokenVersion: 0,
                            status: "active",
                            generation: 0,
                            kid: cryptoService.activeRefreshKid,
                            currentSecretHash: h0,
                            previousSecretHash: null,
                            lastOperationIdHash: null,
                            graceReplays: 0,
                            rotatedAt: null,
                            lastUsedAt: new Date(),
                            expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
                            ip: ip || "unknown",
                            userAgent: userAgent || "unknown"
                        }
                    ],
                    { session }
                );

                await OperationRecord.create(
                    [
                        {
                            scope: "register",
                            actorKey: "anon",
                            operationId,
                            fingerprint,
                            statusCode: 201,
                            result: { user: user.toJSON() },
                            expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000)
                        }
                    ],
                    { session }
                );

                await AuditLog.create(
                    [
                        {
                            action: "auth.register",
                            actorId: user._id,
                            targetUserId: user._id,
                            ip: ip || "unknown",
                            userAgent: userAgent || "unknown",
                            metadata: { role: user.role, operationId },
                            expiresAt: new Date(Date.now() + AUDIT_RETENTION_MS)
                        }
                    ],
                    { session }
                );

                const accessToken = jwtService.signAccessToken({
                    sub: user._id.toString(),
                    role: user.role,
                    v: 0,
                    sid: newSession._id.toString()
                });

                return {
                    statusCode: 201,
                    user: user.toJSON(),
                    accessToken,
                    refreshToken: `frt1.${newSession._id.toString()}.0.${s0}`
                };
            });
        } catch (error) {
            if (error.code === 11000) {
                // Check if the collision was with an existing operation record
                const opAfter = await OperationRecord.findOne({
                    scope: "register",
                    actorKey: "anon",
                    operationId,
                    $expr: { $gt: ["$expiresAt", "$$NOW"] }
                })
                    .readConcern("majority")
                    .lean();

                if (opAfter) {
                    const matchesFingerprint = cryptoService.verifyOpFingerprint(opAfter.fingerprint, canonicalString);
                    if (!matchesFingerprint) {
                        throw new AppError(
                            "Operation ID already used with different registration parameters",
                            422,
                            "OPERATION_ID_CONFLICT"
                        );
                    }
                    // Run recovery
                    return await this.register({
                        name,
                        email,
                        password,
                        role,
                        operationId,
                        bio,
                        skills,
                        hourlyRate,
                        ip,
                        userAgent
                    });
                }

                throw new AppError("Email is already registered", 409, "EMAIL_ALREADY_EXISTS");
            }
            throw error;
        }
    }

    async login({ email, password, ip, userAgent }) {
        const user = await User.findOne({ email, status: { $ne: "deleted" } }).readConcern("majority");

        if (!user) {
            // Constant-time dummy compare for timing equalization
            await hashService.compare(password, cryptoService.DUMMY_BCRYPT_HASH);
            throw new AppError("Invalid email or password", 401, "INVALID_CREDENTIALS");
        }

        // Compare password first to equalize response timing across account statuses
        const isMatch = await hashService.compare(password, user.password);

        if (user.status === "suspended") {
            throw new AppError("Account has been suspended", 403, "ACCOUNT_SUSPENDED");
        }

        if (user.lockUntil && user.lockUntil > new Date()) {
            throw new AppError(
                "Account is temporarily locked due to multiple failed login attempts",
                423,
                "ACCOUNT_LOCKED"
            );
        }

        if (!isMatch) {
            // Transaction T3: Failed Login Attempt increment
            const newCount = user.failedLoginAttempts + 1;
            const isLocked = newCount >= 5;

            await User.updateOne(
                { _id: user._id },
                {
                    $inc: { failedLoginAttempts: 1 },
                    $set: {
                        lockUntil: isLocked ? new Date(Date.now() + 15 * 60 * 1000) : null
                    }
                }
            );

            await AuditLog.create({
                action: "auth.login.failed",
                actorId: user._id,
                targetUserId: user._id,
                ip: ip || "unknown",
                userAgent: userAgent || "unknown",
                metadata: { email },
                expiresAt: new Date(Date.now() + AUDIT_RETENTION_MS)
            });

            throw new AppError("Invalid email or password", 401, "INVALID_CREDENTIALS");
        }

        // Transaction T4: Successful Login
        // Concurrency Guard: Conditionally bind to exact password hash and tokenVersion observed
        const { s0, h0 } = cryptoService.generateRootSecret();

        return await runWithTransactionRetry(async (session) => {
            const updatedUser = await User.findOneAndUpdate(
                {
                    _id: user._id,
                    status: "active",
                    password: user.password, // EXACT HASH OBSERVED
                    tokenVersion: user.tokenVersion // EXACT VERSION OBSERVED
                },
                {
                    $inc: { sessionSequence: 1 },
                    $set: { failedLoginAttempts: 0, lockUntil: null }
                },
                { returnDocument: "after", session }
            );

            if (!updatedUser) {
                // Credentials or security version changed concurrently
                throw new AppError(
                    "Authentication state changed during login; please try again",
                    401,
                    "INVALID_CREDENTIALS"
                );
            }

            // Enforce strict 10-session cap
            await this.enforceSessionCap(updatedUser._id, session);

            const [newSession] = await RefreshSession.create(
                [
                    {
                        userId: updatedUser._id,
                        userTokenVersion: updatedUser.tokenVersion,
                        status: "active",
                        generation: 0,
                        kid: cryptoService.activeRefreshKid,
                        currentSecretHash: h0,
                        previousSecretHash: null,
                        lastOperationIdHash: null,
                        graceReplays: 0,
                        rotatedAt: null,
                        lastUsedAt: new Date(),
                        expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
                        ip: ip || "unknown",
                        userAgent: userAgent || "unknown"
                    }
                ],
                { session }
            );

            await AuditLog.create(
                [
                    {
                        action: "auth.login.success",
                        actorId: updatedUser._id,
                        targetUserId: updatedUser._id,
                        ip: ip || "unknown",
                        userAgent: userAgent || "unknown",
                        metadata: { sessionId: newSession._id.toString() },
                        expiresAt: new Date(Date.now() + AUDIT_RETENTION_MS)
                    }
                ],
                { session }
            );

            const accessToken = jwtService.signAccessToken({
                sub: updatedUser._id.toString(),
                role: updatedUser.role,
                v: updatedUser.tokenVersion,
                sid: newSession._id.toString()
            });

            return {
                user: updatedUser.toJSON(),
                accessToken,
                refreshToken: `frt1.${newSession._id.toString()}.0.${s0}`
            };
        });
    }

    async refresh({ refreshToken, operationId }) {
        const parsed = cryptoService.parseRefreshToken(refreshToken);
        if (!parsed) {
            throw new AppError("Invalid refresh token", 401, "INVALID_REFRESH_TOKEN");
        }

        const { sid, g, s, h } = parsed;
        const opHash = cryptoService.sha256Hex(operationId.toLowerCase());
        let raceAttempts = 0;

        while (raceAttempts < 2) {
            // STEP 1: Attempt Path A (Atomic Normal Rotation g -> g + 1)
            if (g < 1344) {
                const candidateKids = [cryptoService.activeRefreshKid];
                for (const [kId] of cryptoService.REFRESH_KEY_TABLE.entries()) {
                    if (!candidateKids.includes(kId)) candidateKids.push(kId);
                }

                for (const candidateKid of candidateKids) {
                    let sNext;
                    try {
                        sNext = cryptoService.computeNextSecret(candidateKid, sid, g + 1, s);
                    } catch {
                        continue;
                    }
                    const hNext = cryptoService.sha256Hex(sNext);

                    const rotatedSession = await RefreshSession.findOneAndUpdate(
                        {
                            _id: sid,
                            status: "active",
                            kid: candidateKid,
                            generation: g,
                            currentSecretHash: h,
                            $expr: { $gt: ["$expiresAt", "$$NOW"] }
                        },
                        {
                            $inc: { generation: 1 },
                            $set: {
                                previousSecretHash: h,
                                currentSecretHash: hNext,
                                lastOperationIdHash: opHash,
                                graceReplays: 0,
                                rotatedAt: new Date(),
                                lastUsedAt: new Date()
                            }
                        },
                        { returnDocument: "after", writeConcern: { w: "majority" } }
                    ).lean();

                    if (rotatedSession) {
                        return await this.verifyUserAndMintTokens(rotatedSession, sNext);
                    }
                }
            }

            // STEP 2: Attempt Path G (Operation-Bound Single Grace Replay)
            if (g + 1 <= 1344) {
                const graceKeyBranches = [];
                for (const [kId] of cryptoService.REFRESH_KEY_TABLE.entries()) {
                    try {
                        const sNext = cryptoService.computeNextSecret(kId, sid, g + 1, s);
                        const hNext = cryptoService.sha256Hex(sNext);
                        graceKeyBranches.push({ kId, sNext, hNext });
                    } catch {
                        // ignore
                    }
                }

                if (graceKeyBranches.length > 0) {
                    const graceSession = await RefreshSession.findOneAndUpdate(
                        {
                            _id: sid,
                            status: "active",
                            generation: g + 1,
                            previousSecretHash: h,
                            lastOperationIdHash: opHash,
                            graceReplays: 0,
                            $or: graceKeyBranches.map((b) => ({ kid: b.kId, currentSecretHash: b.hNext })),
                            $expr: {
                                $and: [
                                    { $gt: ["$expiresAt", "$$NOW"] },
                                    { $gt: ["$rotatedAt", { $subtract: ["$$NOW", 30000] }] }
                                ]
                            }
                        },
                        {
                            $inc: { graceReplays: 1 },
                            $set: {
                                lastUsedAt: new Date()
                            }
                        },
                        { returnDocument: "after", writeConcern: { w: "majority" } }
                    ).lean();

                    if (graceSession) {
                        const branch = graceKeyBranches.find((b) => b.kId === graceSession.kid);
                        return await this.verifyUserAndMintTokens(graceSession, branch.sNext);
                    }
                }
            }

            // STEP 3: Fallback Snapshot Inspection & Lineage Walk
            const snap = await RefreshSession.findById(sid).readConcern("majority").lean();

            if (!snap || snap.status === "revoked") {
                throw new AppError("Refresh session is invalid or revoked", 401, "SESSION_REVOKED");
            }

            if (snap.status === "expired" || snap.expiresAt <= new Date()) {
                if (snap.status === "active") {
                    await RefreshSession.updateOne(
                        { _id: sid, status: "active" },
                        { $set: { status: "expired", currentSecretHash: null, previousSecretHash: null } }
                    );
                }
                throw new AppError("Refresh session has expired", 401, "SESSION_EXPIRED");
            }

            if (!cryptoService.REFRESH_KEY_TABLE.has(snap.kid)) {
                await RefreshSession.updateOne(
                    { _id: sid, status: "active" },
                    {
                        $set: {
                            status: "revoked",
                            revokedAt: new Date(),
                            revokedReason: "key_unavailable",
                            currentSecretHash: null,
                            previousSecretHash: null,
                            lastOperationIdHash: null,
                            rotatedAt: null,
                            graceReplays: 0
                        }
                    }
                );
                throw new AppError("Refresh session key is no longer active", 401, "SESSION_REVOKED");
            }

            const G = snap.generation;
            if (g > G) {
                throw new AppError("Invalid refresh token", 401, "INVALID_REFRESH_TOKEN");
            }

            if (g === G) {
                const currentMatches = cryptoService.safeTimingEqualHex(h, snap.currentSecretHash);
                if (!currentMatches) {
                    throw new AppError("Invalid refresh token", 401, "INVALID_REFRESH_TOKEN");
                }
                if (G >= 1344) {
                    await RefreshSession.updateOne(
                        { _id: sid, status: "active" },
                        {
                            $set: {
                                status: "revoked",
                                revokedAt: new Date(),
                                revokedReason: "generation_limit_reached",
                                currentSecretHash: null,
                                previousSecretHash: null
                            }
                        }
                    );
                    throw new AppError("Refresh session reached maximum rotation limit", 401, "SESSION_EXPIRED");
                }
                // Concurrent race: retry Step 1
                raceAttempts++;
                continue;
            }

            // g < G: Cryptographic Lineage Forward Walk
            let cursor = s;
            for (let j = g + 1; j <= G; j++) {
                cursor = cryptoService.computeNextSecret(snap.kid, sid, j, cursor);
            }
            const walkedHash = cryptoService.sha256Hex(cursor);
            const isGenuineLineage = cryptoService.safeTimingEqualHex(walkedHash, snap.currentSecretHash);

            if (!isGenuineLineage) {
                // Unauthenticated forged secret guess
                throw new AppError("Invalid refresh token", 401, "INVALID_REFRESH_TOKEN");
            }

            // Genuine lineage reuse detected
            let reason = "ancestor_token_reuse";
            if (g === G - 1) {
                if (!cryptoService.safeTimingEqualHex(opHash, snap.lastOperationIdHash)) {
                    reason = "operation_id_mismatch";
                } else if (snap.graceReplays >= 1) {
                    reason = "grace_replay_exhausted";
                } else {
                    reason = "grace_window_expired";
                }
            }

            await RefreshSession.updateOne(
                { _id: sid, status: "active" },
                {
                    $set: {
                        status: "revoked",
                        revokedAt: new Date(),
                        revokedReason: reason,
                        currentSecretHash: null,
                        previousSecretHash: null,
                        lastOperationIdHash: null,
                        rotatedAt: null,
                        graceReplays: 0
                    }
                },
                { writeConcern: { w: "majority" } }
            );

            await AuditLog.create({
                action: "auth.refresh.reuse_detected",
                actorId: snap.userId,
                targetUserId: snap.userId,
                ip: "unknown",
                userAgent: "unknown",
                metadata: { sid, presentedGeneration: g, currentGeneration: G, reason },
                expiresAt: new Date(Date.now() + AUDIT_RETENTION_MS)
            });

            throw new AppError("Refresh token reuse detected; session revoked", 401, "TOKEN_REUSE_DETECTED");
        }

        throw new AppError("Concurrent refresh conflict, please retry", 409, "CONCURRENT_REFRESH_CONFLICT");
    }

    async logout({ refreshToken, userId }) {
        const parsed = cryptoService.parseRefreshToken(refreshToken);
        if (!parsed) {
            throw new AppError("Invalid refresh token", 401, "INVALID_REFRESH_TOKEN");
        }

        const { sid, g, s, h } = parsed;
        const snap = await RefreshSession.findById(sid).readConcern("majority").lean();

        if (!snap || snap.status !== "active" || snap.expiresAt <= new Date()) {
            return { message: "Logged out successfully" };
        }

        // Cross-verification: If caller is authenticated via Access Token, verify session ownership
        if (userId && snap.userId.toString() !== userId.toString()) {
            throw new AppError("Refresh token does not belong to the authenticated user", 401, "UNAUTHORIZED");
        }

        if (!cryptoService.REFRESH_KEY_TABLE.has(snap.kid)) {
            await RefreshSession.updateOne(
                { _id: sid, status: "active" },
                { $set: { status: "revoked", revokedAt: new Date(), revokedReason: "key_unavailable" } }
            );
            return { message: "Logged out successfully" };
        }

        if (g > snap.generation) {
            throw new AppError("Invalid refresh token", 401, "INVALID_REFRESH_TOKEN");
        }

        let reason = "user_logout";
        if (g === snap.generation) {
            const matchesCurrent = cryptoService.safeTimingEqualHex(h, snap.currentSecretHash);
            if (!matchesCurrent) {
                throw new AppError("Invalid refresh token", 401, "INVALID_REFRESH_TOKEN");
            }
        } else {
            // Forward walk verification for logout
            let cursor = s;
            for (let j = g + 1; j <= snap.generation; j++) {
                cursor = cryptoService.computeNextSecret(snap.kid, sid, j, cursor);
            }
            const walkedHash = cryptoService.sha256Hex(cursor);
            const isGenuine = cryptoService.safeTimingEqualHex(walkedHash, snap.currentSecretHash);
            if (!isGenuine) {
                throw new AppError("Invalid refresh token", 401, "INVALID_REFRESH_TOKEN");
            }
            reason = g === snap.generation - 1 ? "user_logout" : "logout_with_ancestor";
        }

        await RefreshSession.updateOne(
            { _id: sid, status: "active" },
            {
                $set: {
                    status: "revoked",
                    revokedAt: new Date(),
                    revokedReason: reason,
                    currentSecretHash: null,
                    previousSecretHash: null,
                    lastOperationIdHash: null,
                    rotatedAt: null,
                    graceReplays: 0
                }
            },
            { writeConcern: { w: "majority" } }
        );

        await AuditLog.create({
            action: "auth.logout",
            actorId: snap.userId,
            targetUserId: snap.userId,
            ip: "unknown",
            userAgent: "unknown",
            metadata: { sid, reason },
            expiresAt: new Date(Date.now() + AUDIT_RETENTION_MS)
        });

        return { message: "Logged out successfully" };
    }

    async logoutAll(userId, ip, userAgent) {
        return await runWithTransactionRetry(async (session) => {
            const user = await User.findOneAndUpdate(
                { _id: userId, status: "active" },
                { $inc: { tokenVersion: 1, sessionSequence: 1 } },
                { returnDocument: "after", session }
            );

            if (!user) {
                throw new AppError("User not found or inactive", 401, "UNAUTHORIZED");
            }

            await RefreshSession.updateMany(
                { userId: user._id, status: "active" },
                {
                    $set: {
                        status: "revoked",
                        revokedAt: new Date(),
                        revokedReason: "user_logout_all",
                        currentSecretHash: null,
                        previousSecretHash: null,
                        lastOperationIdHash: null,
                        rotatedAt: null,
                        graceReplays: 0
                    }
                },
                { session }
            );

            await AuditLog.create(
                [
                    {
                        action: "auth.logout_all",
                        actorId: user._id,
                        targetUserId: user._id,
                        ip: ip || "unknown",
                        userAgent: userAgent || "unknown",
                        metadata: { newTokenVersion: user.tokenVersion },
                        expiresAt: new Date(Date.now() + AUDIT_RETENTION_MS)
                    }
                ],
                { session }
            );

            return { message: "All sessions revoked successfully" };
        });
    }

    async changePassword({ userId, currentPassword, newPassword, ip, userAgent }) {
        const user = await User.findById(userId);
        if (!user || user.status !== "active") {
            throw new AppError("User not found or inactive", 401, "UNAUTHORIZED");
        }

        const isMatch = await hashService.compare(currentPassword, user.password);
        if (!isMatch) {
            throw new AppError("Current password is incorrect", 401, "INVALID_CREDENTIALS");
        }

        const newHash = await hashService.hash(newPassword);
        const { s0, h0 } = cryptoService.generateRootSecret();

        // Transaction T5: Password Change
        return await runWithTransactionRetry(async (session) => {
            const updatedUser = await User.findOneAndUpdate(
                {
                    _id: userId,
                    status: "active",
                    password: user.password,
                    tokenVersion: user.tokenVersion
                },
                {
                    $inc: { tokenVersion: 1, sessionSequence: 1 },
                    $set: {
                        password: newHash,
                        passwordChangedAt: new Date(),
                        failedLoginAttempts: 0,
                        lockUntil: null
                    }
                },
                { returnDocument: "after", session }
            );

            if (!updatedUser) {
                throw new AppError("Account credentials or state changed concurrently", 401, "UNAUTHORIZED");
            }

            const newTokenVersion = updatedUser.tokenVersion;

            // Invalidate all old sessions
            await RefreshSession.updateMany(
                { userId: updatedUser._id, status: "active" },
                {
                    $set: {
                        status: "revoked",
                        revokedAt: new Date(),
                        revokedReason: "password_changed",
                        currentSecretHash: null,
                        previousSecretHash: null,
                        lastOperationIdHash: null,
                        rotatedAt: null,
                        graceReplays: 0
                    }
                },
                { session }
            );

            // Create new session bound to newTokenVersion
            const [newSession] = await RefreshSession.create(
                [
                    {
                        userId: updatedUser._id,
                        userTokenVersion: newTokenVersion,
                        status: "active",
                        generation: 0,
                        kid: cryptoService.activeRefreshKid,
                        currentSecretHash: h0,
                        previousSecretHash: null,
                        lastOperationIdHash: null,
                        graceReplays: 0,
                        rotatedAt: null,
                        lastUsedAt: new Date(),
                        expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
                        ip: ip || "unknown",
                        userAgent: userAgent || "unknown"
                    }
                ],
                { session }
            );

            await AuditLog.create(
                [
                    {
                        action: "auth.password_changed",
                        actorId: updatedUser._id,
                        targetUserId: updatedUser._id,
                        ip: ip || "unknown",
                        userAgent: userAgent || "unknown",
                        metadata: { newTokenVersion },
                        expiresAt: new Date(Date.now() + AUDIT_RETENTION_MS)
                    }
                ],
                { session }
            );

            const accessToken = jwtService.signAccessToken({
                sub: updatedUser._id.toString(),
                role: updatedUser.role,
                v: newTokenVersion,
                sid: newSession._id.toString()
            });

            return {
                user: updatedUser.toJSON(),
                accessToken,
                refreshToken: `frt1.${newSession._id.toString()}.0.${s0}`
            };
        });
    }

    async verifyUserAndMintTokens(sessionDoc, successorSecret) {
        const user = await User.findOne({
            _id: sessionDoc.userId,
            status: "active",
            tokenVersion: sessionDoc.userTokenVersion
        })
            .select("_id role status tokenVersion")
            .readConcern("majority")
            .lean();

        if (!user) {
            await RefreshSession.updateOne(
                { _id: sessionDoc._id, status: "active" },
                {
                    $set: {
                        status: "revoked",
                        revokedAt: new Date(),
                        revokedReason: "user_state_invalidated",
                        currentSecretHash: null,
                        previousSecretHash: null,
                        lastOperationIdHash: null,
                        rotatedAt: null,
                        graceReplays: 0
                    }
                },
                { writeConcern: { w: "majority" } }
            );
            throw new AppError("Session invalidated by account state change", 401, "SESSION_REVOKED");
        }

        const accessToken = jwtService.signAccessToken({
            sub: user._id.toString(),
            role: user.role,
            v: user.tokenVersion,
            sid: sessionDoc._id.toString()
        });

        return {
            accessToken,
            refreshToken: `frt1.${sessionDoc._id.toString()}.${sessionDoc.generation}.${successorSecret}`
        };
    }

    async enforceSessionCap(userId, session) {
        const activeSessions = await RefreshSession.find({
            userId,
            status: "active",
            expiresAt: { $gt: new Date() }
        })
            .sort({ lastUsedAt: 1, _id: 1 })
            .session(session);

        if (activeSessions.length >= MAX_ACTIVE_SESSIONS) {
            const evictCount = activeSessions.length - MAX_ACTIVE_SESSIONS + 1;
            const evictIds = activeSessions.slice(0, evictCount).map((s) => s._id);

            await RefreshSession.updateMany(
                { _id: { $in: evictIds } },
                {
                    $set: {
                        status: "revoked",
                        revokedAt: new Date(),
                        revokedReason: "session_cap_evicted",
                        currentSecretHash: null,
                        previousSecretHash: null,
                        lastOperationIdHash: null,
                        rotatedAt: null,
                        graceReplays: 0
                    }
                },
                { session }
            );
        }
    }
}

module.exports = new AuthService();
