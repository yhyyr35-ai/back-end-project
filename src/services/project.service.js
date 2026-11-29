const mongoose = require("mongoose");
const { Project, PROJECT_STATUSES } = require("../models/Project");
const User = require("../models/User");
const AuditLog = require("../models/AuditLog");
const AppError = require("../utils/AppError");

const AUDIT_RETENTION_MS = 180 * 24 * 60 * 60 * 1000;

function escapeRegex(string) {
    return string.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

class ProjectService {
    async createProject(ownerId, data, ip, userAgent) {
        const owner = await User.findById(ownerId).readConcern("majority");
        if (!owner || owner.status !== "active") {
            throw new AppError("Active owner account required to create project", 401, "UNAUTHORIZED");
        }
        if (owner.role !== "Client") {
            throw new AppError("Only clients can create projects", 403, "FORBIDDEN");
        }

        const status = data.status || "draft";
        const publishedAt = status === "open" ? new Date() : null;

        const project = await Project.create({
            ownerId: owner._id,
            title: data.title,
            description: data.description,
            category: data.category,
            skills: data.skills,
            budget: data.budget,
            duration: data.duration,
            experienceLevel: data.experienceLevel,
            visibility: data.visibility,
            status,
            attachmentUrls: data.attachmentUrls || [],
            deadline: data.deadline ? new Date(data.deadline) : null,
            publishedAt
        });

        await AuditLog.create({
            action: "project.created",
            actorId: owner._id,
            targetUserId: owner._id,
            ip: ip || "unknown",
            userAgent: userAgent || "unknown",
            metadata: { projectId: project._id, status, title: project.title },
            expiresAt: new Date(Date.now() + AUDIT_RETENTION_MS)
        });

        if (status === "open") {
            await AuditLog.create({
                action: "project.published",
                actorId: owner._id,
                targetUserId: owner._id,
                ip: ip || "unknown",
                userAgent: userAgent || "unknown",
                metadata: { projectId: project._id },
                expiresAt: new Date(Date.now() + AUDIT_RETENTION_MS)
            });
        }

        return project.toJSON();
    }

    async getPublicProjects(query) {
        const {
            page = 1,
            limit = 10,
            category,
            skill,
            experienceLevel,
            budgetType,
            currency,
            minBudget,
            maxBudget,
            search,
            sortBy = "newest"
        } = query;

        // Base filter: only public open projects are visible in discovery
        const filter = {
            status: "open",
            visibility: "public"
        };

        if (category) {
            filter.category = category;
        }

        if (skill) {
            filter.skills = skill.trim();
        }

        if (experienceLevel) {
            filter.experienceLevel = experienceLevel;
        }

        if (budgetType) {
            filter["budget.type"] = budgetType;
        }

        if (currency) {
            filter["budget.currency"] = currency;
        } else if (minBudget !== undefined || maxBudget !== undefined) {
            // Default to USD when budget range is specified without explicit currency
            // to prevent mixing different currencies in numerical comparisons
            filter["budget.currency"] = "USD";
        }

        if (minBudget !== undefined || maxBudget !== undefined) {
            if (minBudget !== undefined && maxBudget !== undefined) {
                filter["budget.min"] = { $lte: Number(maxBudget) };
                filter["budget.max"] = { $gte: Number(minBudget) };
            } else if (minBudget !== undefined) {
                filter["budget.max"] = { $gte: Number(minBudget) };
            } else if (maxBudget !== undefined) {
                filter["budget.min"] = { $lte: Number(maxBudget) };
            }
        }

        if (search) {
            const escaped = escapeRegex(search.trim());
            filter.title = { $regex: escaped, $options: "i" };
        }

        let sort = { createdAt: -1 };
        if (sortBy === "oldest") {
            sort = { createdAt: 1 };
        } else if (sortBy === "budget_asc") {
            sort = { "budget.min": 1 };
        } else if (sortBy === "budget_desc") {
            sort = { "budget.max": -1 };
        } else if (sortBy === "deadline") {
            sort = { deadline: 1 };
        }

        const safePage = Math.max(Number(page) || 1, 1);
        const safeLimit = Math.min(Math.max(Number(limit) || 10, 1), 50);

        return await Project.paginate(
            safePage,
            safeLimit,
            filter,
            { path: "ownerId", select: "name email" },
            sort
        );
    }

    async getMyProjects(ownerId, query = {}) {
        const page = Math.max(Number(query.page) || 1, 1);
        const limit = Math.min(Math.max(Number(query.limit) || 10, 1), 50);

        const filter = { ownerId };
        if (query.status && typeof query.status === "string" && PROJECT_STATUSES.includes(query.status)) {
            filter.status = query.status;
        }

        return await Project.paginate(page, limit, filter, "", { createdAt: -1 });
    }

    async getProjectById(projectId, user) {
        const project = await Project.findById(projectId).populate("ownerId", "name email");
        if (!project) {
            throw new AppError("Project not found", 404, "PROJECT_NOT_FOUND");
        }

        const ownerIdStr = project.ownerId?._id ? project.ownerId._id.toString() : project.ownerId?.toString();
        const isOwner = user && ownerIdStr === user.id;
        const isAdmin = user && user.role === "Admin";

        // Access control:
        // Public open projects can be seen by anyone.
        // Private or draft projects can ONLY be seen by owner or admin.
        if (project.status === "draft" || project.visibility === "private") {
            if (!user) {
                throw new AppError("Authentication required to view this project", 401, "UNAUTHORIZED");
            }
            if (!isOwner && !isAdmin) {
                throw new AppError("Access forbidden: You do not have permission to view this project", 403, "FORBIDDEN");
            }
        }

        return project.toJSON();
    }

    async updateProject(projectId, updateData, user, ip, userAgent) {
        const existing = await Project.findById(projectId);
        if (!existing) {
            throw new AppError("Project not found", 404, "PROJECT_NOT_FOUND");
        }

        // Ownership authorization
        if (existing.ownerId.toString() !== user.id) {
            throw new AppError("Access forbidden: Only project owner can update this project", 403, "FORBIDDEN");
        }

        // Lifecycle enforcement: Only draft and open projects can be updated
        if (existing.status !== "draft" && existing.status !== "open") {
            throw new AppError(
                `Cannot update project in '${existing.status}' status`,
                400,
                "PROJECT_LOCKED"
            );
        }

        // Whitelisted field updates to prevent mass assignment
        const allowedFields = [
            "title",
            "description",
            "category",
            "skills",
            "budget",
            "duration",
            "experienceLevel",
            "visibility",
            "attachmentUrls",
            "deadline"
        ];

        // Project financial-term immutability:
        // Once a project is open or has proposals (proposalsCount > 0), budget.type and budget.currency cannot be changed.
        if (updateData.budget !== undefined) {
            const isFinancialImmutable = existing.status === "open" || existing.proposalsCount > 0;
            if (isFinancialImmutable) {
                if (updateData.budget.type && updateData.budget.type !== existing.budget.type) {
                    throw new AppError(
                        "Cannot change budget type once project is open or has proposals",
                        400,
                        "FINANCIAL_TERMS_IMMUTABLE"
                    );
                }
                if (updateData.budget.currency && updateData.budget.currency !== existing.budget.currency) {
                    throw new AppError(
                        "Cannot change budget currency once project is open or has proposals",
                        400,
                        "FINANCIAL_TERMS_IMMUTABLE"
                    );
                }
            }
        }

        const updateFields = {};
        for (const field of allowedFields) {
            if (updateData[field] !== undefined) {
                if (field === "deadline") {
                    updateFields.deadline = updateData.deadline ? new Date(updateData.deadline) : null;
                } else if (field === "budget") {
                    const isFinancialImmutable = existing.status === "open" || existing.proposalsCount > 0;
                    updateFields.budget = {
                        ...updateData.budget,
                        type: isFinancialImmutable ? existing.budget.type : updateData.budget.type,
                        currency: isFinancialImmutable ? existing.budget.currency : updateData.budget.currency
                    };
                } else {
                    updateFields[field] = updateData[field];
                }
            }
        }

        // Atomic update conditioned on status being draft or open AND ownerId matching
        const project = await Project.findOneAndUpdate(
            { _id: projectId, ownerId: user.id, status: { $in: ["draft", "open"] } },
            { $set: updateFields },
            { returnDocument: "after", runValidators: true }
        );

        if (!project) {
            const latest = await Project.findById(projectId);
            if (!latest || latest.ownerId.toString() !== user.id) {
                throw new AppError("Access forbidden: Only project owner can update this project", 403, "FORBIDDEN");
            }
            throw new AppError(`Cannot update project in '${latest.status}' status`, 400, "PROJECT_LOCKED");
        }

        await AuditLog.create({
            action: "project.updated",
            actorId: user.id,
            targetUserId: project.ownerId,
            ip: ip || "unknown",
            userAgent: userAgent || "unknown",
            metadata: { projectId: project._id, updatedFields: Object.keys(updateData) },
            expiresAt: new Date(Date.now() + AUDIT_RETENTION_MS)
        });

        return project.toJSON();
    }

    async publishProject(projectId, user, ip, userAgent) {
        const existing = await Project.findById(projectId);
        if (!existing) {
            throw new AppError("Project not found", 404, "PROJECT_NOT_FOUND");
        }

        if (existing.ownerId.toString() !== user.id) {
            throw new AppError("Access forbidden: Only project owner can publish this project", 403, "FORBIDDEN");
        }

        if (existing.status === "open") {
            throw new AppError("Project is already published", 400, "ALREADY_PUBLISHED");
        }

        if (existing.status !== "draft") {
            throw new AppError(
                `Cannot publish project in '${existing.status}' status`,
                400,
                "INVALID_STATE_TRANSITION"
            );
        }

        const publishedAt = new Date();
        const project = await Project.findOneAndUpdate(
            { _id: projectId, ownerId: user.id, status: "draft" },
            { $set: { status: "open", publishedAt } },
            { returnDocument: "after" }
        );

        if (!project) {
            const latest = await Project.findById(projectId);
            if (!latest || latest.ownerId.toString() !== user.id) {
                throw new AppError("Access forbidden: Only project owner can publish this project", 403, "FORBIDDEN");
            }
            if (latest.status === "open") {
                throw new AppError("Project is already published", 400, "ALREADY_PUBLISHED");
            }
            throw new AppError(
                `Cannot publish project in '${latest.status || "unknown"}' status`,
                400,
                "INVALID_STATE_TRANSITION"
            );
        }

        await AuditLog.create({
            action: "project.published",
            actorId: user.id,
            targetUserId: project.ownerId,
            ip: ip || "unknown",
            userAgent: userAgent || "unknown",
            metadata: { projectId: project._id, publishedAt },
            expiresAt: new Date(Date.now() + AUDIT_RETENTION_MS)
        });

        return project.toJSON();
    }

    async cancelProject(projectId, { reason }, user, ip, userAgent) {
        const existing = await Project.findById(projectId);
        if (!existing) {
            throw new AppError("Project not found", 404, "PROJECT_NOT_FOUND");
        }

        const isOwner = existing.ownerId.toString() === user.id;
        const isAdmin = user.role === "Admin";

        if (!isOwner && !isAdmin) {
            throw new AppError("Access forbidden: Only project owner or admin can cancel this project", 403, "FORBIDDEN");
        }

        if (existing.status === "cancelled") {
            throw new AppError("Project is already cancelled", 400, "ALREADY_CANCELLED");
        }

        if (existing.status === "completed") {
            throw new AppError("Cannot cancel completed project", 400, "INVALID_STATE_TRANSITION");
        }

        // Client cancellation is restricted to draft or open status only.
        // In-progress projects must be cancelled via contract dispute resolution.
        if (!isAdmin && existing.status === "in_progress") {
            throw new AppError(
                "In-progress projects cannot be directly cancelled. Cancellations must be initiated via dispute resolution",
                400,
                "CANNOT_CANCEL_IN_PROGRESS"
            );
        }

        const cancelledAt = new Date();
        const cancellationReason = reason || null;
        const cancellationType = isAdmin ? "admin" : "client";

        // Atomic filter enforces allowed source status and ownerId for client callers
        const allowedStatuses = isAdmin ? ["draft", "open", "in_progress"] : ["draft", "open"];
        const filter = {
            _id: projectId,
            status: { $in: allowedStatuses }
        };
        if (!isAdmin) {
            filter.ownerId = user.id;
        }

        const project = await Project.findOneAndUpdate(
            filter,
            {
                $set: {
                    status: "cancelled",
                    cancelledAt,
                    cancelledBy: user.id,
                    cancellationType,
                    cancellationReason
                }
            },
            { returnDocument: "after" }
        );

        if (!project) {
            const latest = await Project.findById(projectId);
            if (!latest || (latest.ownerId.toString() !== user.id && !isAdmin)) {
                throw new AppError("Access forbidden: Only project owner or admin can cancel this project", 403, "FORBIDDEN");
            }
            if (!isAdmin && latest.status === "in_progress") {
                throw new AppError(
                    "In-progress projects cannot be directly cancelled. Cancellations must be initiated via dispute resolution",
                    400,
                    "CANNOT_CANCEL_IN_PROGRESS"
                );
            }
            if (latest.status === "cancelled") {
                throw new AppError("Project is already cancelled", 400, "ALREADY_CANCELLED");
            }
            if (latest.status === "completed") {
                throw new AppError("Cannot cancel completed project", 400, "INVALID_STATE_TRANSITION");
            }
            throw new AppError(`Cannot cancel project in '${latest?.status || "unknown"}' status`, 400, "INVALID_STATE_TRANSITION");
        }

        await AuditLog.create({
            action: "project.cancelled",
            actorId: user.id,
            targetUserId: project.ownerId,
            ip: ip || "unknown",
            userAgent: userAgent || "unknown",
            metadata: { projectId: project._id, reason, cancellationType, cancelledByRole: user.role },
            expiresAt: new Date(Date.now() + AUDIT_RETENTION_MS)
        });

        return project.toJSON();
    }

    async deleteProject(projectId, user, ip, userAgent) {
        const existing = await Project.findById(projectId);
        if (!existing) {
            throw new AppError("Project not found", 404, "PROJECT_NOT_FOUND");
        }

        const isOwner = existing.ownerId.toString() === user.id;
        const isAdmin = user.role === "Admin";

        if (!isOwner && !isAdmin) {
            throw new AppError("Access forbidden: Only project owner or admin can delete this project", 403, "FORBIDDEN");
        }

        // Strict lifecycle restriction: Only draft projects may be deleted.
        // Published or historical projects must be cancelled to preserve business records.
        if (existing.status !== "draft") {
            throw new AppError(
                "Only draft projects can be deleted. Published, active, or historical projects must be cancelled instead",
                400,
                "CANNOT_DELETE_ACTIVE_PROJECT"
            );
        }

        const filter = { _id: projectId, status: "draft" };
        if (!isAdmin) {
            filter.ownerId = user.id;
        }

        const deleted = await Project.findOneAndDelete(filter);
        if (!deleted) {
            const latest = await Project.findById(projectId);
            if (!latest || (latest.ownerId.toString() !== user.id && !isAdmin)) {
                throw new AppError("Access forbidden: Only project owner or admin can delete this project", 403, "FORBIDDEN");
            }
            if (latest.status !== "draft") {
                throw new AppError(
                    "Only draft projects can be deleted. Published, active, or historical projects must be cancelled instead",
                    400,
                    "CANNOT_DELETE_ACTIVE_PROJECT"
                );
            }
            throw new AppError("Project not found", 404, "PROJECT_NOT_FOUND");
        }

        await AuditLog.create({
            action: "project.deleted",
            actorId: user.id,
            targetUserId: existing.ownerId,
            ip: ip || "unknown",
            userAgent: userAgent || "unknown",
            metadata: { projectId: existing._id, title: existing.title },
            expiresAt: new Date(Date.now() + AUDIT_RETENTION_MS)
        });

        return { message: "Project deleted successfully" };
    }

    async adminModerateProject(projectId, { action, reason }, adminUser, ip, userAgent) {
        if (adminUser.role !== "Admin") {
            throw new AppError("Administrative privileges required", 403, "FORBIDDEN");
        }

        const existing = await Project.findById(projectId);
        if (!existing) {
            throw new AppError("Project not found", 404, "PROJECT_NOT_FOUND");
        }

        const moderatedAt = new Date();
        const previousStatus = existing.status;
        let updatedProject = null;

        if (action === "cancel") {
            if (existing.status === "completed") {
                throw new AppError("Cannot cancel a completed project", 400, "INVALID_STATE_TRANSITION");
            }

            updatedProject = await Project.findOneAndUpdate(
                { _id: projectId, status: { $ne: "completed" } },
                {
                    $set: {
                        status: "cancelled",
                        cancelledAt: moderatedAt,
                        cancelledBy: adminUser.id,
                        cancellationType: "admin",
                        cancellationReason: `Admin moderation: ${reason}`,
                        moderatedBy: adminUser.id,
                        moderationReason: reason,
                        moderatedAt
                    }
                },
                { returnDocument: "after" }
            );

            if (!updatedProject) {
                const latest = await Project.findById(projectId);
                if (latest && latest.status === "completed") {
                    throw new AppError("Cannot cancel a completed project", 400, "INVALID_STATE_TRANSITION");
                }
                throw new AppError("Project not found", 404, "PROJECT_NOT_FOUND");
            }
        } else if (action === "reopen") {
            // Policy: Admins can ONLY reopen a project that was cancelled administratively by an Admin.
            // 1. If a Client voluntarily cancelled their project, Admin cannot override client decision.
            // 2. If a project was cancelled via contract dispute, reopening requires arbitration, not unilateral moderation.
            // 3. Draft projects belong to the Client owner and cannot be forced open by an Admin.
            // 4. Completed projects are immutable and cannot be reopened.
            if (existing.status !== "cancelled") {
                throw new AppError(
                    `Cannot reopen project in '${existing.status}' status (only cancelled projects can be reopened)`,
                    400,
                    "INVALID_STATE_TRANSITION"
                );
            }

            if (existing.cancellationType !== "admin") {
                throw new AppError(
                    "Admin cannot reopen a project that was cancelled by the client or through dispute resolution",
                    400,
                    "INVALID_STATE_TRANSITION"
                );
            }

            updatedProject = await Project.findOneAndUpdate(
                { _id: projectId, status: "cancelled", cancellationType: "admin" },
                {
                    $set: {
                        status: "open",
                        publishedAt: existing.publishedAt || moderatedAt,
                        cancelledAt: null,
                        cancelledBy: null,
                        cancellationType: null,
                        cancellationReason: null,
                        moderatedBy: adminUser.id,
                        moderationReason: reason,
                        moderatedAt
                    }
                },
                { returnDocument: "after" }
            );

            if (!updatedProject) {
                const latest = await Project.findById(projectId);
                throw new AppError(
                    `Cannot reopen project in '${latest?.status || "unknown"}' status`,
                    400,
                    "INVALID_STATE_TRANSITION"
                );
            }
        }

        await AuditLog.create({
            action: "project.moderated",
            actorId: adminUser.id,
            targetUserId: updatedProject.ownerId,
            ip: ip || "unknown",
            userAgent: userAgent || "unknown",
            metadata: {
                projectId: updatedProject._id,
                action,
                reason,
                previousStatus,
                newStatus: updatedProject.status,
                moderatedAt
            },
            expiresAt: new Date(Date.now() + AUDIT_RETENTION_MS)
        });

        return updatedProject.toJSON();
    }

    // -------------------------------------------------------------
    // INTEGRATION SERVICE METHODS FOR FUTURE MODULES (3 & 4)
    // -------------------------------------------------------------

    /**
     * Atomically increments or decrements proposalsCount on a project.
     * - Positive delta (> 0): allowed only when project status is 'open'.
     * - Negative delta (< 0): allowed for proposal withdrawal even after project moves out of 'open' (e.g. in_progress).
     * - Counter must never become negative.
     * - Zero, non-integer, or invalid deltas are strictly rejected.
     * - Callers MUST invoke this method within the same ACID transaction that creates, deletes, or withdraws
     *   a corresponding proposal (Module 3) to prevent counter drift.
     */
    async incrementProposalsCount(projectId, delta = 1, session = null) {
        if (typeof delta !== "number" || !Number.isInteger(delta) || delta === 0) {
            throw new AppError("Invalid proposal count delta: must be a non-zero integer", 400, "INVALID_DELTA");
        }

        const options = { returnDocument: "after" };
        if (session) options.session = session;

        // Positive delta requires open status; negative delta allows withdrawal across post-open statuses
        const filter = { _id: projectId };
        if (delta > 0) {
            filter.status = "open";
        } else {
            filter.proposalsCount = { $gte: Math.abs(delta) };
        }

        const project = await Project.findOneAndUpdate(
            filter,
            { $inc: { proposalsCount: delta } },
            options
        );

        if (!project) {
            const latest = await Project.findById(projectId).session(session || null);
            if (!latest) {
                throw new AppError("Project not found", 404, "PROJECT_NOT_FOUND");
            }
            if (delta > 0 && latest.status !== "open") {
                throw new AppError("Cannot increment proposals count on non-open project", 400, "INVALID_STATE");
            }
            if (delta < 0 && latest.proposalsCount < Math.abs(delta)) {
                throw new AppError("Proposal count cannot become negative", 400, "INVALID_PROPOSALS_COUNT");
            }
            throw new AppError("Failed to update proposal count", 400, "INVALID_STATE");
        }

        return project.toJSON();
    }

    /**
     * Atomically transitions an open project to in_progress and binds the assigned engineer.
     * Enforces ObjectId validation and strict source state.
     * Used by Module 3 & 4 (Offer Acceptance & Contract Initiation).
     */
    async transitionToInProgress(projectId, assignedEngineerId, session = null) {
        if (!assignedEngineerId || !mongoose.Types.ObjectId.isValid(assignedEngineerId)) {
            throw new AppError("Valid assigned engineer ID is required", 400, "INVALID_ID");
        }

        const options = { returnDocument: "after" };
        if (session) options.session = session;

        const project = await Project.findOneAndUpdate(
            { _id: projectId, status: "open" },
            { $set: { status: "in_progress", assignedEngineerId } },
            options
        );

        if (!project) {
            throw new AppError("Only open projects can transition to in_progress", 400, "INVALID_STATE_TRANSITION");
        }

        return project.toJSON();
    }

    /**
     * Atomically transitions an in_progress project to completed.
     * Used by Module 4 (Contract Fulfillment / Sign-off).
     */
    async transitionToCompleted(projectId, session = null) {
        const options = { returnDocument: "after" };
        if (session) options.session = session;

        const project = await Project.findOneAndUpdate(
            { _id: projectId, status: "in_progress" },
            { $set: { status: "completed", completedAt: new Date() } },
            options
        );

        if (!project) {
            throw new AppError("Only in-progress projects can transition to completed", 400, "INVALID_STATE_TRANSITION");
        }

        return project.toJSON();
    }

    /**
     * Atomically cancels an in_progress project due to contract termination or dispute.
     * Sets cancellationType='dispute'.
     * Used by Module 4 (Dispute & Contract Termination).
     */
    async cancelProjectByDispute(projectId, reason, session = null) {
        const options = { returnDocument: "after" };
        if (session) options.session = session;

        const project = await Project.findOneAndUpdate(
            { _id: projectId, status: "in_progress" },
            {
                $set: {
                    status: "cancelled",
                    cancelledAt: new Date(),
                    cancelledBy: null,
                    cancellationType: "dispute",
                    cancellationReason: reason || "Contract dispute resolution"
                }
            },
            options
        );

        if (!project) {
            throw new AppError("Only in-progress projects can be cancelled via dispute", 400, "INVALID_STATE_TRANSITION");
        }

        return project.toJSON();
    }
}

module.exports = new ProjectService();
