const EngineerProfile = require("../models/EngineerProfile");
const User = require("../models/User");
const AuditLog = require("../models/AuditLog");
const AppError = require("../utils/AppError");

const AUDIT_RETENTION_MS = 180 * 24 * 60 * 60 * 1000;

class EngineerService {
    async getMyProfile(userId) {
        const profile = await EngineerProfile.findOne({ userId, isArchived: false });
        if (!profile) {
            throw new AppError("Engineer profile not found", 404, "PROFILE_NOT_FOUND");
        }
        return profile.toJSON();
    }

    async updateMyProfile(userId, { bio, skills, hourlyRate }) {
        const profile = await EngineerProfile.findOne({ userId, isArchived: false });
        if (!profile) {
            throw new AppError("Engineer profile not found", 404, "PROFILE_NOT_FOUND");
        }

        if (bio !== undefined) profile.bio = bio;
        if (skills !== undefined) profile.skills = skills;
        if (hourlyRate !== undefined) profile.hourlyRate = hourlyRate;

        await profile.save();
        return profile.toJSON();
    }

    async submitVerification(userId, ip, userAgent) {
        const profile = await EngineerProfile.findOne({ userId, isArchived: false });
        if (!profile) {
            throw new AppError("Engineer profile not found", 404, "PROFILE_NOT_FOUND");
        }

        if (profile.verificationStatus === "verified") {
            throw new AppError("Engineer is already verified", 400, "ALREADY_VERIFIED");
        }
        if (profile.verificationStatus === "pending") {
            throw new AppError("Verification request is already pending review", 400, "VERIFICATION_PENDING");
        }

        profile.verificationStatus = "pending";
        profile.verificationSubmittedAt = new Date();
        profile.verificationRejectionReason = null;
        await profile.save();

        await AuditLog.create({
            action: "engineer.verification_submitted",
            actorId: userId,
            targetUserId: userId,
            ip: ip || "unknown",
            userAgent: userAgent || "unknown",
            metadata: { submittedAt: profile.verificationSubmittedAt },
            expiresAt: new Date(Date.now() + AUDIT_RETENTION_MS)
        });

        return profile.toJSON();
    }

    async reviewVerification(engineerUserId, { status, rejectionReason }, adminUser, ip, userAgent) {
        const profile = await EngineerProfile.findOne({ userId: engineerUserId, isArchived: false });
        if (!profile) {
            throw new AppError("Engineer profile not found", 404, "PROFILE_NOT_FOUND");
        }

        const user = await User.findById(engineerUserId);
        if (!user || user.status === "deleted") {
            throw new AppError("User not found", 404, "USER_NOT_FOUND");
        }

        const previousStatus = profile.verificationStatus;

        if (status === "verified") {
            profile.verificationStatus = "verified";
            profile.verifiedAt = new Date();
            profile.verifiedBy = adminUser.id;
            profile.verificationRejectionReason = null;
        } else if (status === "rejected") {
            profile.verificationStatus = "rejected";
            profile.verifiedAt = null;
            profile.verifiedBy = adminUser.id;
            profile.verificationRejectionReason = rejectionReason;
        }

        await profile.save();

        await AuditLog.create({
            action: `engineer.verification_${status}`,
            actorId: adminUser.id,
            targetUserId: engineerUserId,
            ip: ip || "unknown",
            userAgent: userAgent || "unknown",
            metadata: { previousStatus, newStatus: status, rejectionReason },
            expiresAt: new Date(Date.now() + AUDIT_RETENTION_MS)
        });

        return profile.toJSON();
    }

    async getEngineerById(engineerUserId) {
        const profile = await EngineerProfile.findOne({ userId: engineerUserId });
        if (!profile) {
            throw new AppError("Engineer profile not found", 404, "PROFILE_NOT_FOUND");
        }

        const user = await User.findById(engineerUserId);
        if (!user || user.status !== "active") {
            throw new AppError("Engineer not found or inactive", 404, "USER_NOT_FOUND");
        }

        return {
            ...profile.toJSON(),
            engineerName: user.name
        };
    }
}

module.exports = new EngineerService();

