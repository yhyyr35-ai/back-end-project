const mongoose = require("mongoose");

const refreshSessionSchema = new mongoose.Schema(
    {
        userId: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "User",
            required: true,
            index: true
        },
        userTokenVersion: {
            type: Number,
            required: true,
            min: 0
        },
        status: {
            type: String,
            required: true,
            enum: ["active", "revoked", "expired"],
            default: "active",
            index: true
        },
        generation: {
            type: Number,
            required: true,
            default: 0,
            min: 0,
            max: 1344
        },
        kid: {
            type: String,
            required: true,
            match: /^[0-9a-f]{16}$/
        },
        currentSecretHash: {
            type: String,
            default: null
        },
        previousSecretHash: {
            type: String,
            default: null
        },
        lastOperationIdHash: {
            type: String,
            default: null
        },
        graceReplays: {
            type: Number,
            required: true,
            default: 0,
            min: 0,
            max: 1
        },
        rotatedAt: {
            type: Date,
            default: null
        },
        lastUsedAt: {
            type: Date,
            required: true,
            default: Date.now
        },
        expiresAt: {
            type: Date,
            required: true
        },
        revokedAt: {
            type: Date,
            default: null
        },
        revokedReason: {
            type: String,
            default: null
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
        }
    },
    {
        timestamps: true
    }
);

refreshSessionSchema.index({ userId: 1, status: 1, lastUsedAt: 1, _id: 1 });
refreshSessionSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 604800 });
refreshSessionSchema.index({ _id: 1, status: 1 });

const RefreshSession = mongoose.model("RefreshSession", refreshSessionSchema);

module.exports = RefreshSession;

