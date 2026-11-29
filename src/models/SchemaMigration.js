const mongoose = require("mongoose");

const schemaMigrationSchema = new mongoose.Schema(
    {
        _id: {
            type: String,
            required: true,
            default: "auth_user_module"
        },
        version: {
            type: String,
            required: true
        },
        appliedAt: {
            type: Date,
            required: true,
            default: Date.now
        }
    },
    {
        _id: false,
        timestamps: false
    }
);

const SchemaMigration = mongoose.model("SchemaMigration", schemaMigrationSchema);

module.exports = SchemaMigration;

