const User = require("../models/User");
const EngineerProfile = require("../models/EngineerProfile");
const RefreshSession = require("../models/RefreshSession");
const OperationRecord = require("../models/OperationRecord");
const GovernanceLock = require("../models/GovernanceLock");
const AuditLog = require("../models/AuditLog");
const cryptoService = require("../utils/cryptoService");
const AppError = require("../utils/AppError");
const { runWithTransactionRetry } = require("../utils/transaction");
const crypto = require("node:crypto");
const hashService = require("../utils/hashService");

const AUDIT_RETENTION_MS = 180 * 24 * 60 * 60 * 1000;

class UserService {
    async getProfile(userId) {
        const user = await User.findById(userId);
        if (!user || user.status === "deleted") {
            throw new AppError("User not found", 404, "USER_NOT_FOUND");
        }
        const result = user.toJSON();
        if (user.role === "Engineer") {
            const profile = await EngineerProfile.findOne({ userId });
            result.engineerProfile = profile ? profile.toJSON() : null;
        }
        return result;
    }

    async updateProfile(userId, { name }) {
        const user = await User.findById(userId);
        if (!user || user.status !== "active") {
            throw new AppError("User not found or inactive", 404, "USER_NOT_FOUND");
        }
        if (name) {
            user.name = name;
            await user.save();
        }
        return user.toJSON();
    }

    async getUserById(targetId, viewer) {
        const user = await User.findById(targetId);
        if (!user || user.status === "deleted") {
            throw new AppError("User not found", 404, "USER_NOT_FOUND");
        }

        const isAdmin = viewer && viewer.role === "Admin";
        if (!isAdmin && user.status !== "active") {
            throw new AppError("User not found", 404, "USER_NOT_FOUND");
        }

        const result = user.toJSON();
        if (!isAdmin) {
            delete result.email;
            delete result.status;
        }

        if (user.role === "Engineer") {
            const profile = await EngineerProfile.findOne({ userId: user._id });
            result.engineerProfile = profile ? profile.toJSON() : null;
        }

        return result;
    }

    async listUsers({ page = 1, limit = 10, role, status, search }, viewer) {
        const isAdmin = viewer && viewer.role === "Admin";
        const query = {};

        if (status) {
            if (!isAdmin) {
                throw new AppError("Filtering by status is restricted to administrators", 403, "FORBIDDEN");
            }
            query.status = status;
        } else if (!isAdmin) {
            query.status = "active";
        }

        if (role) {
            if (!isAdmin && role === "Admin") {
                throw new AppError("Access denied", 403, "FORBIDDEN");
            }
            query.role = role;
        } else if (!isAdmin) {
            query.role = { $in: ["Client", "Engineer"] };
        }

        if (search) {
            const safeSearch = search.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
            query.$or = [
                { name: { $regex: safeSearch, $options: "i" } },
                ...(isAdmin ? [{ email: { $regex: safeSearch, $options: "i" } }] : [])
            ];
        }

        const result = await User.paginate(page, limit, query, "", { createdAt: -1 });

        const items = result.items.map((doc) => {
            const json = typeof doc.toJSON === "function" ? doc.toJSON() : { ...doc };
            if (!isAdmin) {
                delete json.email;
                delete json.status;
            }
            delete json.password;
            delete json.failedLoginAttempts;
            delete json.lockUntil;
            delete json.sessionSequence;
            delete json.__v;
            return json;
        });

        return {
            items,
            docs: items,
            pagination: result.pagination,
            totalDocs: result.pagination.total,
            totalPages: result.pagination.pages,
            page: result.pagination.page,
            limit: result.pagination.limit
        };
    }

    async updateStatus(targetUserId, { status, operationId }, adminUser, ip, userAgent) {
        const canonicalString =
            cryptoService.canonicalJson({ targetUserId, status }) + "\0" + operationId.toLowerCase();
        const fingerprint = cryptoService.computeOpFingerprint(cryptoService.activeOpKey, canonicalString);

        // Pre-transaction idempotency check
        const activeOp = await OperationRecord.findOne({
            scope: "admin_status",
            actorKey: adminUser.id,
            operationId,
            $expr: { $gt: ["$expiresAt", "$$NOW"] }
        })
            .readConcern("majority")
            .lean();

        if (activeOp) {
            if (!cryptoService.verifyOpFingerprint(activeOp.fingerprint, canonicalString)) {
                throw new AppError(
                    "Operation ID reuse with different parameters",
                    422,
                    "OPERATION_ID_CONFLICT"
                );
            }
            return {
                user: activeOp.result,
                replayed: true
            };
        }

        // Purge expired record outside transaction
        await OperationRecord.deleteOne({
            scope: "admin_status",
            actorKey: adminUser.id,
            operationId,
            $expr: { $lte: ["$expiresAt", "$$NOW"] }
        });

        // Transaction T7: Status Mutation
        return await runWithTransactionRetry(async (session) => {
            await GovernanceLock.findOneAndUpdate(
                { _id: "admin_governance" },
                { $inc: { seq: 1 }, $set: { updatedAt: new Date(), updatedBy: adminUser.id } },
                { upsert: true, session }
            );

            const target = await User.findById(targetUserId).session(session);
            if (!target || target.status === "deleted") {
                throw new AppError("User not found", 404, "USER_NOT_FOUND");
            }

            // Last Active Admin Protection
            if (target.role === "Admin" && status !== "active") {
                const activeAdminCount = await User.countDocuments({
                    role: "Admin",
                    status: "active",
                    _id: { $ne: target._id }
                }).session(session);

                if (activeAdminCount < 1) {
                    throw new AppError("Cannot deactivate the last active Admin", 409, "LAST_ACTIVE_ADMIN");
                }
            }

            const previousStatus = target.status;
            target.status = status;
            target.tokenVersion += 1;
            target.sessionSequence += 1;
            await target.save({ session });

            // Revoke all active sessions
            await RefreshSession.updateMany(
                { userId: target._id, status: "active" },
                {
                    $set: {
                        status: "revoked",
                        revokedAt: new Date(),
                        revokedReason: "admin_status_change",
                        currentSecretHash: null,
                        previousSecretHash: null,
                        lastOperationIdHash: null,
                        rotatedAt: null,
                        graceReplays: 0
                    }
                },
                { session }
            );

            const serializedResult = target.toJSON();

            await OperationRecord.create(
                [
                    {
                        scope: "admin_status",
                        actorKey: adminUser.id,
                        operationId,
                        fingerprint,
                        statusCode: 200,
                        result: serializedResult,
                        expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000)
                    }
                ],
                { session }
            );

            await AuditLog.create(
                [
                    {
                        action: "user.status_updated",
                        actorId: adminUser.id,
                        targetUserId: target._id,
                        ip: ip || "unknown",
                        userAgent: userAgent || "unknown",
                        metadata: { previousStatus, newStatus: status, operationId },
                        expiresAt: new Date(Date.now() + AUDIT_RETENTION_MS)
                    }
                ],
                { session }
            );

            return {
                user: serializedResult,
                replayed: false
            };
        });
    }

    async updateRole(targetUserId, { role, operationId }, adminUser, ip, userAgent) {
        const canonicalString =
            cryptoService.canonicalJson({ targetUserId, role }) + "\0" + operationId.toLowerCase();
        const fingerprint = cryptoService.computeOpFingerprint(cryptoService.activeOpKey, canonicalString);

        // Pre-transaction idempotency check
        const activeOp = await OperationRecord.findOne({
            scope: "admin_role",
            actorKey: adminUser.id,
            operationId,
            $expr: { $gt: ["$expiresAt", "$$NOW"] }
        })
            .readConcern("majority")
            .lean();

        if (activeOp) {
            if (!cryptoService.verifyOpFingerprint(activeOp.fingerprint, canonicalString)) {
                throw new AppError(
                    "Operation ID reuse with different parameters",
                    422,
                    "OPERATION_ID_CONFLICT"
                );
            }
            return {
                user: activeOp.result,
                replayed: true
            };
        }

        await OperationRecord.deleteOne({
            scope: "admin_role",
            actorKey: adminUser.id,
            operationId,
            $expr: { $lte: ["$expiresAt", "$$NOW"] }
        });

        // Transaction T8: Role Mutation with explicit role data transitions
        return await runWithTransactionRetry(async (session) => {
            await GovernanceLock.findOneAndUpdate(
                { _id: "admin_governance" },
                { $inc: { seq: 1 }, $set: { updatedAt: new Date(), updatedBy: adminUser.id } },
                { upsert: true, session }
            );

            const target = await User.findById(targetUserId).session(session);
            if (!target || target.status === "deleted") {
                throw new AppError("User not found", 404, "USER_NOT_FOUND");
            }

            // Last Active Admin Protection
            if (target.role === "Admin" && role !== "Admin") {
                const activeAdminCount = await User.countDocuments({
                    role: "Admin",
                    status: "active",
                    _id: { $ne: target._id }
                }).session(session);

                if (activeAdminCount < 1) {
                    throw new AppError("Cannot demote the last active Admin", 409, "LAST_ACTIVE_ADMIN");
                }
            }

            const previousRole = target.role;
            target.role = role;
            target.tokenVersion += 1;
            target.sessionSequence += 1;
            await target.save({ session });

            // Handle EngineerProfile creation or archival (preserve historical profile & verification data)
            if (role === "Engineer") {
                await EngineerProfile.findOneAndUpdate(
                    { userId: target._id },
                    {
                        $setOnInsert: { bio: "", skills: [], hourlyRate: null, verificationStatus: "unverified" },
                        $set: { isArchived: false, archivedAt: null }
                    },
                    { upsert: true, session }
                );
            } else {
                // Archive EngineerProfile instead of deleting to preserve historical verification and profile records
                await EngineerProfile.updateOne(
                    { userId: target._id },
                    { $set: { isArchived: true, archivedAt: new Date() } }
                ).session(session);
            }

            // Revoke all active sessions
            await RefreshSession.updateMany(
                { userId: target._id, status: "active" },
                {
                    $set: {
                        status: "revoked",
                        revokedAt: new Date(),
                        revokedReason: "admin_role_change",
                        currentSecretHash: null,
                        previousSecretHash: null,
                        lastOperationIdHash: null,
                        rotatedAt: null,
                        graceReplays: 0
                    }
                },
                { session }
            );

            const serializedResult = target.toJSON();

            await OperationRecord.create(
                [
                    {
                        scope: "admin_role",
                        actorKey: adminUser.id,
                        operationId,
                        fingerprint,
                        statusCode: 200,
                        result: serializedResult,
                        expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000)
                    }
                ],
                { session }
            );

            await AuditLog.create(
                [
                    {
                        action: "user.role_updated",
                        actorId: adminUser.id,
                        targetUserId: target._id,
                        ip: ip || "unknown",
                        userAgent: userAgent || "unknown",
                        metadata: { previousRole, newRole: role, operationId },
                        expiresAt: new Date(Date.now() + AUDIT_RETENTION_MS)
                    }
                ],
                { session }
            );

            return {
                user: serializedResult,
                replayed: false
            };
        });
    }

    async softDeleteUser(targetUserId, adminUser, ip, userAgent) {
        return await runWithTransactionRetry(async (session) => {
            await GovernanceLock.findOneAndUpdate(
                { _id: "admin_governance" },
                { $inc: { seq: 1 }, $set: { updatedAt: new Date(), updatedBy: adminUser.id } },
                { upsert: true, session }
            );

            const target = await User.findById(targetUserId).session(session);
            if (!target) {
                throw new AppError("User not found", 404, "USER_NOT_FOUND");
            }
            if (target.status === "deleted") {
                return { message: "User deleted successfully" };
            }

            // Last Active Admin Protection
            if (target.role === "Admin" && target.status === "active") {
                const activeAdminCount = await User.countDocuments({
                    role: "Admin",
                    status: "active",
                    _id: { $ne: target._id }
                }).session(session);

                if (activeAdminCount < 1) {
                    throw new AppError("Cannot delete the last active Admin", 409, "LAST_ACTIVE_ADMIN");
                }
            }

            // PII Purge and Tombstone Transformation
            const unmatchablePassword = await hashService.hash(crypto.randomBytes(32).toString("hex"));
            target.email = `deleted.${target._id.toString()}@deleted.invalid`;
            target.name = "Deleted User";
            target.password = unmatchablePassword;
            target.status = "deleted";
            target.deletedAt = new Date();
            target.tokenVersion += 1;
            target.sessionSequence += 1;
            target.passwordChangedAt = null;
            target.failedLoginAttempts = 0;
            target.lockUntil = null;
            await target.save({ session });

            // Purge EngineerProfile if applicable
            await EngineerProfile.deleteOne({ userId: target._id }).session(session);

            // Revoke all sessions
            await RefreshSession.updateMany(
                { userId: target._id, status: "active" },
                {
                    $set: {
                        status: "revoked",
                        revokedAt: new Date(),
                        revokedReason: "user_deleted",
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
                        action: "user.deleted",
                        actorId: adminUser.id,
                        targetUserId: target._id,
                        ip: ip || "unknown",
                        userAgent: userAgent || "unknown",
                        metadata: { deletedUserId: target._id.toString() },
                        expiresAt: new Date(Date.now() + AUDIT_RETENTION_MS)
                    }
                ],
                { session }
            );

            return { message: "User deleted successfully" };
        });
    }
}

module.exports = new UserService();

