const mongoose = require("mongoose");

const operationRecordSchema = new mongoose.Schema(
    {
        scope: {
            type: String,
            required: true,
            enum: ["register", "admin_status", "admin_role"]
        },
        actorKey: {
            type: String,
            required: true
        },
        operationId: {
            type: String,
            required: true
        },
        fingerprint: {
            type: String,
            required: true,
            match: /^[0-9a-f]{64}$/
        },
        statusCode: {
            type: Number,
            required: true
        },
        result: {
            type: mongoose.Schema.Types.Mixed,
            required: true
        },
        expiresAt: {
            type: Date,
            required: true
        }
    },
    {
        timestamps: true
    }
);

operationRecordSchema.index(
    { scope: 1, actorKey: 1, operationId: 1 },
    { unique: true, name: "op_idempotency_unique" }
);
operationRecordSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0, name: "op_expiresAt_ttl" });

const OperationRecord = mongoose.model("OperationRecord", operationRecordSchema);

module.exports = OperationRecord;

