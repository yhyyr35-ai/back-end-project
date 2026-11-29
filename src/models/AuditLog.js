const mongoose = require("mongoose");

const auditLogSchema = new mongoose.Schema(
    {
        action: {
            type: String,
            required: true,
            index: true
        },
        actorId: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "User",
            default: null,
            index: true
        },
        targetUserId: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "User",
            default: null,
            index: true
        },
        ip: {
            type: String,
            required: true,
            maxlength: 64
        },
        userAgent: {
            type: String,
            required: true,
            maxlength: 512
        },
        metadata: {
            type: mongoose.Schema.Types.Mixed,
            default: {}
        },
        createdAt: {
            type: Date,
            required: true,
            default: Date.now,
            index: true
        },
        expiresAt: {
            type: Date,
            required: true
        }
    },
    {
        timestamps: false
    }
);

auditLogSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0, name: "audit_expiresAt_ttl" });
auditLogSchema.index({ targetUserId: 1, createdAt: -1 });
auditLogSchema.index({ actorId: 1, createdAt: -1 });

const AuditLog = mongoose.model("AuditLog", auditLogSchema);

module.exports = AuditLog;

