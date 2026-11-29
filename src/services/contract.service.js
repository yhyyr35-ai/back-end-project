const mongoose = require("mongoose");
const { Contract, CONTRACT_STATUSES } = require("../models/Contract");
const { Project } = require("../models/Project");
const AuditLog = require("../models/AuditLog");
const AppError = require("../utils/AppError");
const projectService = require("./project.service");
const { runWithTransactionRetry } = require("../utils/transaction");

const AUDIT_RETENTION_MS = 180 * 24 * 60 * 60 * 1000;
const MAX_DELIVERABLE_VERSIONS = 10;

class ContractService {
    async getMyContracts(user, query = {}) {
        const page = Math.max(Number(query.page) || 1, 1);
        const limit = Math.min(Math.max(Number(query.limit) || 10, 1), 50);

        const filter = {
            $or: [
                { clientId: user.id },
                { engineerId: user.id }
            ]
        };

        if (query.status && CONTRACT_STATUSES.includes(query.status)) {
            filter.status = query.status;
        }

        return await Contract.paginate(page, limit, filter, "", { createdAt: -1 });
    }

    async getContractById(contractId, user) {
        if (!mongoose.Types.ObjectId.isValid(contractId)) {
            throw new AppError("Invalid contract ID", 400, "INVALID_ID");
        }

        const contract = await Contract.findById(contractId);
        if (!contract) {
            throw new AppError("Contract not found", 404, "CONTRACT_NOT_FOUND");
        }

        const isClient = contract.clientId.toString() === user.id;
        const isEngineer = contract.engineerId.toString() === user.id;
        const isAdmin = user.role === "Admin";

        if (!isClient && !isEngineer && !isAdmin) {
            throw new AppError("Access forbidden: You are not a participant in this contract", 403, "FORBIDDEN");
        }

        return contract.toJSON();
    }

    async submitDeliverable(contractId, data, engineerUser, ip, userAgent) {
        if (!mongoose.Types.ObjectId.isValid(contractId)) {
            throw new AppError("Invalid contract ID", 400, "INVALID_ID");
        }

        const contract = await Contract.findById(contractId);
        if (!contract) {
            throw new AppError("Contract not found", 404, "CONTRACT_NOT_FOUND");
        }

        // Authorization: only the assigned engineer can submit deliverables
        if (contract.engineerId.toString() !== engineerUser.id) {
            throw new AppError("Access forbidden: Only assigned engineer can submit deliverables", 403, "FORBIDDEN");
        }

        // State check: deliverable submission allowed only when active or in_revision
        if (contract.status !== "active" && contract.status !== "in_revision") {
            throw new AppError(
                `Cannot submit deliverable for contract in '${contract.status}' status`,
                400,
                "INVALID_STATE_TRANSITION"
            );
        }

        // Underlying project status check
        const project = await Project.findById(contract.projectId);
        if (!project || project.status !== "in_progress") {
            throw new AppError("Project is no longer in progress", 400, "PROJECT_NOT_IN_PROGRESS");
        }

        // Cap deliverable versions to prevent unbounded document growth
        const currentVersionCount = contract.deliverables?.length || 0;
        if (currentVersionCount >= MAX_DELIVERABLE_VERSIONS) {
            throw new AppError(
                `Maximum deliverable versions (${MAX_DELIVERABLE_VERSIONS}) reached for this contract`,
                400,
                "MAX_DELIVERABLES_EXCEEDED"
            );
        }

        const newVersion = currentVersionCount + 1;
        const submittedAt = new Date();

        const updatedContract = await Contract.findOneAndUpdate(
            {
                _id: contractId,
                engineerId: engineerUser.id,
                status: { $in: ["active", "in_revision"] }
            },
            {
                $set: {
                    status: "completed_requested",
                    completionRequestedAt: submittedAt
                },
                $push: {
                    deliverables: {
                        version: newVersion,
                        submittedAt,
                        notes: data.notes,
                        attachmentUrls: data.attachmentUrls || [],
                        submittedBy: engineerUser.id
                    }
                }
            },
            { returnDocument: "after", runValidators: true }
        );

        if (!updatedContract) {
            throw new AppError("Contract status modified concurrently", 409, "CONCURRENT_CONFLICT");
        }

        await AuditLog.create({
            action: "contract.deliverable_submitted",
            actorId: engineerUser.id,
            targetUserId: contract.clientId,
            ip: ip || "unknown",
            userAgent: userAgent || "unknown",
            metadata: {
                contractId: updatedContract._id,
                projectId: updatedContract.projectId,
                version: newVersion,
                attachmentsCount: (data.attachmentUrls || []).length
            },
            expiresAt: new Date(Date.now() + AUDIT_RETENTION_MS)
        });

        return updatedContract.toJSON();
    }

    async requestRevision(contractId, data, clientUser, ip, userAgent) {
        if (!mongoose.Types.ObjectId.isValid(contractId)) {
            throw new AppError("Invalid contract ID", 400, "INVALID_ID");
        }

        const contract = await Contract.findById(contractId);
        if (!contract) {
            throw new AppError("Contract not found", 404, "CONTRACT_NOT_FOUND");
        }

        // Authorization: only the project owner (client) can request revisions
        if (contract.clientId.toString() !== clientUser.id) {
            throw new AppError("Access forbidden: Only project owner can request revisions", 403, "FORBIDDEN");
        }

        // State check: revision can only be requested when status is completed_requested
        if (contract.status !== "completed_requested") {
            throw new AppError(
                `Cannot request revision for contract in '${contract.status}' status (must be completed_requested)`,
                400,
                "INVALID_STATE_TRANSITION"
            );
        }

        // Project check
        const project = await Project.findById(contract.projectId);
        if (!project || project.status !== "in_progress") {
            throw new AppError("Project is no longer in progress", 400, "PROJECT_NOT_IN_PROGRESS");
        }

        const requestedAt = new Date();

        const updatedContract = await Contract.findOneAndUpdate(
            {
                _id: contractId,
                clientId: clientUser.id,
                status: "completed_requested"
            },
            {
                $set: { status: "in_revision" },
                $push: {
                    revisionRequests: {
                        requestedAt,
                        feedback: data.feedback,
                        requestedBy: clientUser.id
                    }
                }
            },
            { returnDocument: "after", runValidators: true }
        );

        if (!updatedContract) {
            throw new AppError("Contract status modified concurrently", 409, "CONCURRENT_CONFLICT");
        }

        await AuditLog.create({
            action: "contract.revision_requested",
            actorId: clientUser.id,
            targetUserId: contract.engineerId,
            ip: ip || "unknown",
            userAgent: userAgent || "unknown",
            metadata: {
                contractId: updatedContract._id,
                projectId: updatedContract.projectId,
                feedbackLength: data.feedback.length
            },
            expiresAt: new Date(Date.now() + AUDIT_RETENTION_MS)
        });

        return updatedContract.toJSON();
    }

    async confirmCompletion(contractId, clientUser, ip, userAgent) {
        if (!mongoose.Types.ObjectId.isValid(contractId)) {
            throw new AppError("Invalid contract ID", 400, "INVALID_ID");
        }

        return await runWithTransactionRetry(async (session) => {
            const contract = await Contract.findById(contractId).session(session);
            if (!contract) {
                throw new AppError("Contract not found", 404, "CONTRACT_NOT_FOUND");
            }

            // Authorization: only the project owner (client) can confirm completion
            if (contract.clientId.toString() !== clientUser.id) {
                throw new AppError("Access forbidden: Only project owner can confirm completion", 403, "FORBIDDEN");
            }

            // State precondition: must be completed_requested
            if (contract.status !== "completed_requested") {
                throw new AppError(
                    `Cannot confirm completion for contract in '${contract.status}' status (must be completed_requested)`,
                    400,
                    "INVALID_STATE_TRANSITION"
                );
            }

            // 1. Atomically advance Contract to completed
            const completedAt = new Date();
            const updatedContract = await Contract.findOneAndUpdate(
                {
                    _id: contractId,
                    clientId: clientUser.id,
                    status: "completed_requested"
                },
                {
                    $set: {
                        status: "completed",
                        completedAt
                    }
                },
                { session, returnDocument: "after" }
            );

            if (!updatedContract) {
                throw new AppError("Contract status modified concurrently", 409, "CONCURRENT_CONFLICT");
            }

            // 2. Atomically transition Project to completed via Module 2 helper
            await projectService.transitionToCompleted(contract.projectId, session);

            // 3. Record audit trail
            await AuditLog.create(
                [
                    {
                        action: "contract.completed",
                        actorId: clientUser.id,
                        targetUserId: contract.engineerId,
                        ip: ip || "unknown",
                        userAgent: userAgent || "unknown",
                        metadata: {
                            contractId: updatedContract._id,
                            projectId: contract.projectId,
                            completedAt
                        },
                        expiresAt: new Date(Date.now() + AUDIT_RETENTION_MS)
                    }
                ],
                { session, ordered: true }
            );

            return updatedContract.toJSON();
        });
    }
}

module.exports = new ContractService();
