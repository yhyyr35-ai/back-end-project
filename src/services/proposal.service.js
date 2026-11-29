const mongoose = require("mongoose");
const { Proposal, PROPOSAL_STATUSES } = require("../models/Proposal");
const { Project } = require("../models/Project");
const { Contract } = require("../models/Contract");
const User = require("../models/User");
const EngineerProfile = require("../models/EngineerProfile");
const AuditLog = require("../models/AuditLog");
const AppError = require("../utils/AppError");
const projectService = require("./project.service");
const { runWithTransactionRetry } = require("../utils/transaction");

const AUDIT_RETENTION_MS = 180 * 24 * 60 * 60 * 1000;

class ProposalService {
    async submitProposal(projectId, data, engineerUser, ip, userAgent) {
        try {
            return await runWithTransactionRetry(async (session) => {
                // 1. Fetch project with snapshot isolation inside session
                const project = await Project.findById(projectId).session(session);
                if (!project) {
                    throw new AppError("Project not found", 404, "PROJECT_NOT_FOUND");
                }

                // 2. Enforce visibility restriction (public projects only)
                if (project.visibility !== "public") {
                    throw new AppError("Cannot submit proposals to private projects", 403, "FORBIDDEN");
                }

                // 3. Enforce lifecycle precondition (open only)
                if (project.status !== "open") {
                    throw new AppError(
                        `Cannot submit proposals to project in '${project.status}' status`,
                        400,
                        "PROJECT_NOT_OPEN"
                    );
                }

                // 4. Enforce self-bidding prevention
                if (project.ownerId.toString() === engineerUser.id) {
                    throw new AppError(
                        "Project owner cannot submit a proposal to their own project",
                        403,
                        "CANNOT_PROPOSE_ON_OWN_PROJECT"
                    );
                }

                // 5. Pre-check for duplicate active proposal
                const existingProposal = await Proposal.findOne({
                    projectId: project._id,
                    engineerId: engineerUser.id,
                    status: "pending"
                }).session(session);

                if (existingProposal) {
                    throw new AppError(
                        "You already have a pending proposal for this project",
                        409,
                        "PROPOSAL_ALREADY_EXISTS"
                    );
                }

                // 6. Derive financial semantics directly from project
                const pricingType = project.budget.type;
                const currency = project.budget.currency;

                // 7. Create proposal inside transaction
                const [proposal] = await Proposal.create(
                    [
                        {
                            projectId: project._id,
                            engineerId: engineerUser.id,
                            coverLetter: data.coverLetter,
                            price: data.price,
                            pricingType,
                            currency,
                            estimatedDays: data.estimatedDays,
                            status: "pending",
                            attachmentUrls: data.attachmentUrls || []
                        }
                    ],
                    { session }
                );

                // 8. Atomically increment project proposal counter
                await projectService.incrementProposalsCount(project._id, 1, session);

                // 9. Record audit trail
                await AuditLog.create(
                    [
                        {
                            action: "proposal.submitted",
                            actorId: engineerUser.id,
                            targetUserId: project.ownerId,
                            ip: ip || "unknown",
                            userAgent: userAgent || "unknown",
                            metadata: {
                                projectId: project._id,
                                proposalId: proposal._id,
                                price: proposal.price,
                                currency,
                                pricingType
                            },
                            expiresAt: new Date(Date.now() + AUDIT_RETENTION_MS)
                        }
                    ],
                    { session }
                );

                return proposal.toJSON();
            });
        } catch (err) {
            // Convert MongoDB unique index violation into clean, controlled 409 response
            if (err.code === 11000) {
                throw new AppError(
                    "You already have an active pending proposal for this project",
                    409,
                    "PROPOSAL_ALREADY_EXISTS"
                );
            }
            throw err;
        }
    }

    async getProjectProposals(projectId, clientUser, query = {}) {
        const project = await Project.findById(projectId);
        if (!project) {
            throw new AppError("Project not found", 404, "PROJECT_NOT_FOUND");
        }

        if (project.ownerId.toString() !== clientUser.id) {
            throw new AppError(
                "Access forbidden: Only project owner can view proposals for this project",
                403,
                "FORBIDDEN"
            );
        }

        const page = Math.max(Number(query.page) || 1, 1);
        const limit = Math.min(Math.max(Number(query.limit) || 10, 1), 50);

        const filter = { projectId };
        if (query.status && PROPOSAL_STATUSES.includes(query.status)) {
            filter.status = query.status;
        }

        return await Proposal.paginate(
            page,
            limit,
            filter,
            { path: "engineerId", select: "name email" },
            { createdAt: -1 }
        );
    }

    async getMyProposals(engineerUser, query = {}) {
        const page = Math.max(Number(query.page) || 1, 1);
        const limit = Math.min(Math.max(Number(query.limit) || 10, 1), 50);

        const filter = { engineerId: engineerUser.id };
        if (query.status && PROPOSAL_STATUSES.includes(query.status)) {
            filter.status = query.status;
        }

        return await Proposal.paginate(
            page,
            limit,
            filter,
            { path: "projectId", select: "title status category budget" },
            { createdAt: -1 }
        );
    }

    async getProposalById(proposalId, user) {
        const proposal = await Proposal.findById(proposalId)
            .populate("projectId", "ownerId title status category budget")
            .populate("engineerId", "name email");

        if (!proposal) {
            throw new AppError("Proposal not found", 404, "PROPOSAL_NOT_FOUND");
        }

        const isAuthor = proposal.engineerId && proposal.engineerId._id.toString() === user.id;
        const isProjectOwner =
            proposal.projectId && proposal.projectId.ownerId.toString() === user.id;
        const isAdmin = user.role === "Admin";

        if (!isAuthor && !isProjectOwner && !isAdmin) {
            throw new AppError(
                "Access forbidden: You do not have permission to view this proposal",
                403,
                "FORBIDDEN"
            );
        }

        return proposal.toJSON();
    }

    async editProposal(proposalId, updateData, engineerUser, ip, userAgent) {
        const proposal = await Proposal.findById(proposalId);
        if (!proposal) {
            throw new AppError("Proposal not found", 404, "PROPOSAL_NOT_FOUND");
        }

        if (proposal.engineerId.toString() !== engineerUser.id) {
            throw new AppError(
                "Access forbidden: Only the proposal author can edit this proposal",
                403,
                "FORBIDDEN"
            );
        }

        if (proposal.status !== "pending") {
            throw new AppError(
                `Cannot edit proposal in '${proposal.status}' status`,
                400,
                "PROPOSAL_NOT_PENDING"
            );
        }

        const project = await Project.findById(proposal.projectId);
        if (!project || project.status !== "open") {
            throw new AppError(
                "Cannot edit proposal on a project that is not open",
                400,
                "PROJECT_NOT_OPEN"
            );
        }

        const allowedFields = ["price", "estimatedDays", "coverLetter", "attachmentUrls"];
        for (const field of allowedFields) {
            if (updateData[field] !== undefined) {
                proposal[field] = updateData[field];
            }
        }

        await proposal.save();

        await AuditLog.create({
            action: "proposal.updated",
            actorId: engineerUser.id,
            targetUserId: project.ownerId,
            ip: ip || "unknown",
            userAgent: userAgent || "unknown",
            metadata: {
                proposalId: proposal._id,
                projectId: project._id,
                updatedFields: Object.keys(updateData)
            },
            expiresAt: new Date(Date.now() + AUDIT_RETENTION_MS)
        });

        return proposal.toJSON();
    }

    async withdrawProposal(proposalId, { reason }, engineerUser, ip, userAgent) {
        return await runWithTransactionRetry(async (session) => {
            // Atomically update proposal from pending to withdrawn
            const proposal = await Proposal.findOneAndUpdate(
                { _id: proposalId, engineerId: engineerUser.id, status: "pending" },
                {
                    $set: {
                        status: "withdrawn",
                        withdrawnAt: new Date(),
                        withdrawalReason: reason || null
                    }
                },
                { session, returnDocument: "after" }
            );

            if (!proposal) {
                const latest = await Proposal.findById(proposalId).session(session);
                if (!latest) {
                    throw new AppError("Proposal not found", 404, "PROPOSAL_NOT_FOUND");
                }
                if (latest.engineerId.toString() !== engineerUser.id) {
                    throw new AppError(
                        "Access forbidden: Only the proposal author can withdraw this proposal",
                        403,
                        "FORBIDDEN"
                    );
                }
                if (latest.status !== "pending") {
                    throw new AppError(
                        `Cannot withdraw proposal in '${latest.status}' status`,
                        400,
                        "PROPOSAL_NOT_PENDING"
                    );
                }
                throw new AppError("Failed to withdraw proposal", 400, "INVALID_STATE");
            }

            // Atomically decrement project proposals count (supports open, in_progress, completed, cancelled)
            await projectService.incrementProposalsCount(proposal.projectId, -1, session);

            await AuditLog.create(
                [
                    {
                        action: "proposal.withdrawn",
                        actorId: engineerUser.id,
                        targetUserId: engineerUser.id,
                        ip: ip || "unknown",
                        userAgent: userAgent || "unknown",
                        metadata: {
                            proposalId: proposal._id,
                            projectId: proposal.projectId,
                            reason
                        },
                        expiresAt: new Date(Date.now() + AUDIT_RETENTION_MS)
                    }
                ],
                { session, ordered: true }
            );

            return proposal.toJSON();
        });
    }

    async acceptProposal(proposalId, clientUser, ip, userAgent) {
        return await runWithTransactionRetry(async (session) => {
            // 1. Fetch proposal inside transaction
            const proposal = await Proposal.findById(proposalId).session(session);
            if (!proposal) {
                throw new AppError("Proposal not found", 404, "PROPOSAL_NOT_FOUND");
            }

            if (proposal.status !== "pending") {
                throw new AppError(
                    `Cannot accept proposal in '${proposal.status}' status`,
                    409,
                    "CONCURRENT_CONFLICT"
                );
            }

            // 2. Fetch project inside transaction
            const project = await Project.findById(proposal.projectId).session(session);
            if (!project) {
                throw new AppError("Associated project not found", 404, "PROJECT_NOT_FOUND");
            }

            // 3. Ownership verification
            if (project.ownerId.toString() !== clientUser.id) {
                throw new AppError(
                    "Access forbidden: Only project owner can accept proposals",
                    403,
                    "FORBIDDEN"
                );
            }

            // 4. Project status check (must be open)
            if (project.status !== "open") {
                throw new AppError(
                    `Cannot accept proposals for project in '${project.status}' status`,
                    409,
                    "CONCURRENT_CONFLICT"
                );
            }

            // 5. Verify financial terms synchronization
            if (
                proposal.currency !== project.budget.currency ||
                proposal.pricingType !== project.budget.type
            ) {
                throw new AppError(
                    "Proposal financial terms no longer match project budget terms",
                    400,
                    "TERMS_DESYNCHRONIZED"
                );
            }

            // 6. Mandatory dual conditional write on BOTH User and EngineerProfile inside the transaction.
            // This prevents silent write skew against concurrent suspension or verification revocation.
            const lockedUser = await User.findOneAndUpdate(
                { _id: proposal.engineerId, status: "active" },
                { $set: { updatedAt: new Date() } },
                { session, returnDocument: "after" }
            );
            if (!lockedUser) {
                throw new AppError(
                    "Winning engineer account is inactive, suspended, or modified concurrently",
                    409,
                    "CONCURRENT_CONFLICT"
                );
            }

            const lockedProfile = await EngineerProfile.findOneAndUpdate(
                { userId: proposal.engineerId, isArchived: false, verificationStatus: "verified" },
                { $set: { updatedAt: new Date() } },
                { session, returnDocument: "after" }
            );
            if (!lockedProfile) {
                throw new AppError(
                    "Winning engineer verification is revoked, archived, or modified concurrently",
                    409,
                    "CONCURRENT_CONFLICT"
                );
            }

            // 7. Transition Project to in_progress atomically
            try {
                await projectService.transitionToInProgress(project._id, proposal.engineerId, session);
            } catch (err) {
                if (err.errorCode === "INVALID_STATE_TRANSITION") {
                    throw new AppError(
                        "Project is no longer open for acceptance",
                        409,
                        "CONCURRENT_CONFLICT"
                    );
                }
                throw err;
            }

            // 8. Atomically update winning proposal to accepted
            const acceptedProposal = await Proposal.findOneAndUpdate(
                { _id: proposal._id, status: "pending" },
                { $set: { status: "accepted", acceptedAt: new Date() } },
                { session, returnDocument: "after" }
            );
            if (!acceptedProposal) {
                throw new AppError(
                    "Winning proposal was modified or withdrawn concurrently",
                    409,
                    "CONCURRENT_CONFLICT"
                );
            }

            // 9. Batch-reject all other pending proposals for this project
            await Proposal.updateMany(
                { projectId: project._id, _id: { $ne: proposal._id }, status: "pending" },
                {
                    $set: {
                        status: "rejected",
                        rejectedAt: new Date(),
                        rejectionReason: "Another proposal was accepted for this project"
                    }
                },
                { session }
            );

            // 10. Verify zero pending proposals remain for this awarded project
            const remainingPending = await Proposal.countDocuments({
                projectId: project._id,
                status: "pending"
            }).session(session);

            if (remainingPending !== 0) {
                throw new AppError(
                    "Failed to resolve all competing proposals",
                    500,
                    "PROPOSAL_STATE_INCONSISTENCY"
                );
            }

            // 11. Atomically create Contract with immutable agreement scope snapshot
            const [contract] = await Contract.create(
                [
                    {
                        projectId: project._id,
                        proposalId: proposal._id,
                        clientId: project.ownerId,
                        engineerId: proposal.engineerId,
                        status: "active",
                        scopeSnapshot: {
                            projectTitle: project.title,
                            projectDescription: project.description,
                            category: project.category,
                            skills: project.skills,
                            projectAttachmentUrls: project.attachmentUrls || [],
                            deadline: project.deadline || null,
                            pricingType: proposal.pricingType,
                            amount: proposal.price,
                            currency: proposal.currency,
                            estimatedDays: proposal.estimatedDays,
                            proposalCoverLetter: proposal.coverLetter,
                            proposalAttachmentUrls: proposal.attachmentUrls || []
                        }
                    }
                ],
                { session, ordered: true }
            );

            // 12. Audit trail
            await AuditLog.create(
                [
                    {
                        action: "proposal.accepted",
                        actorId: clientUser.id,
                        targetUserId: proposal.engineerId,
                        ip: ip || "unknown",
                        userAgent: userAgent || "unknown",
                        metadata: {
                            projectId: project._id,
                            proposalId: proposal._id,
                            contractId: contract._id,
                            price: proposal.price,
                            pricingType: proposal.pricingType,
                            currency: proposal.currency
                        },
                        expiresAt: new Date(Date.now() + AUDIT_RETENTION_MS)
                    },
                    {
                        action: "contract.created",
                        actorId: clientUser.id,
                        targetUserId: proposal.engineerId,
                        ip: ip || "unknown",
                        userAgent: userAgent || "unknown",
                        metadata: {
                            contractId: contract._id,
                            projectId: project._id,
                            proposalId: proposal._id,
                            amount: proposal.price,
                            currency: proposal.currency
                        },
                        expiresAt: new Date(Date.now() + AUDIT_RETENTION_MS)
                    }
                ],
                { session, ordered: true }
            );

            return {
                proposal: acceptedProposal.toJSON(),
                project: {
                    id: project._id,
                    status: "in_progress",
                    assignedEngineerId: proposal.engineerId
                },
                contract: contract.toJSON()
            };
        });
    }

    async rejectProposal(proposalId, { reason }, clientUser, ip, userAgent) {
        const proposal = await Proposal.findById(proposalId).populate("projectId", "ownerId status");
        if (!proposal) {
            throw new AppError("Proposal not found", 404, "PROPOSAL_NOT_FOUND");
        }

        if (proposal.projectId.ownerId.toString() !== clientUser.id) {
            throw new AppError(
                "Access forbidden: Only project owner can reject proposals",
                403,
                "FORBIDDEN"
            );
        }

        if (proposal.status !== "pending") {
            throw new AppError(
                `Cannot reject proposal in '${proposal.status}' status`,
                400,
                "PROPOSAL_NOT_PENDING"
            );
        }

        const rejected = await Proposal.findOneAndUpdate(
            { _id: proposal._id, status: "pending" },
            {
                $set: {
                    status: "rejected",
                    rejectedAt: new Date(),
                    rejectionReason: reason || null
                }
            },
            { returnDocument: "after" }
        );

        if (!rejected) {
            throw new AppError("Proposal status changed concurrently", 409, "CONCURRENT_CONFLICT");
        }

        await AuditLog.create({
            action: "proposal.rejected",
            actorId: clientUser.id,
            targetUserId: proposal.engineerId,
            ip: ip || "unknown",
            userAgent: userAgent || "unknown",
            metadata: {
                proposalId: proposal._id,
                projectId: proposal.projectId._id,
                reason
            },
            expiresAt: new Date(Date.now() + AUDIT_RETENTION_MS)
        });

        return rejected.toJSON();
    }
}

module.exports = new ProposalService();

