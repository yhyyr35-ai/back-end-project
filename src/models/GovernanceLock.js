const mongoose = require("mongoose");

const governanceLockSchema = new mongoose.Schema(
    {
        _id: {
            type: String,
            required: true,
            default: "admin_governance"
        },
        seq: {
            type: Number,
            required: true,
            default: 0
        },
        updatedAt: {
            type: Date,
            required: true,
            default: Date.now
        },
        updatedBy: {
            type: String,
            default: "system"
        }
    },
    {
        _id: false,
        timestamps: false
    }
);

const GovernanceLock = mongoose.model("GovernanceLock", governanceLockSchema);

module.exports = GovernanceLock;

