require("dotenv").config();
const mongoose = require("mongoose");
const { validateScriptEnv } = require("../utils/env");

validateScriptEnv();

const User = require("../models/User");
const EngineerProfile = require("../models/EngineerProfile");
const { Project } = require("../models/Project");
const { Proposal } = require("../models/Proposal");
const { Contract } = require("../models/Contract");
const RefreshSession = require("../models/RefreshSession");
const OperationRecord = require("../models/OperationRecord");
const GovernanceLock = require("../models/GovernanceLock");
const AuditLog = require("../models/AuditLog");
const SchemaMigration = require("../models/SchemaMigration");

async function migrate(shouldCloseConnection = (require.main === module)) {
    const mongoUrl = process.env.MONGODB_MIGRATION_URL || process.env.MONGODB_URL;
    if (mongoose.connection.readyState === 0) {
        console.log("[Migration] Connecting to MongoDB...");
        await mongoose.connect(mongoUrl);
        console.log("[Migration] Connected. Ensuring collections and indexes...");
    } else {
        console.log("[Migration] Ensuring collections and indexes on active connection...");
    }

    // 1. Sync indexes for all models
    await User.syncIndexes();
    console.log(" - User indexes synchronized");

    await EngineerProfile.syncIndexes();
    console.log(" - EngineerProfile indexes synchronized");

    await Project.syncIndexes();
    console.log(" - Project indexes synchronized");

    await Proposal.syncIndexes();
    console.log(" - Proposal indexes synchronized");

    await Contract.syncIndexes();
    console.log(" - Contract indexes synchronized");

    await RefreshSession.syncIndexes();
    console.log(" - RefreshSession indexes synchronized");

    await OperationRecord.syncIndexes();
    console.log(" - OperationRecord indexes synchronized");

    await GovernanceLock.syncIndexes();
    console.log(" - GovernanceLock indexes synchronized");

    await AuditLog.syncIndexes();
    console.log(" - AuditLog indexes synchronized");

    // 2. Initialize GovernanceLock singleton
    await GovernanceLock.findOneAndUpdate(
        { _id: "admin_governance" },
        { $setOnInsert: { seq: 0, updatedAt: new Date(), updatedBy: "migration" } },
        { upsert: true, returnDocument: "after" }
    );
    console.log(" - GovernanceLock singleton initialized");

    // 3. Record Schema Migration version
    await SchemaMigration.findOneAndUpdate(
        { _id: "auth_user_module" },
        {
            $set: { version: "4.2.0" },
            $setOnInsert: { appliedAt: new Date() }
        },
        { upsert: true, returnDocument: "after" }
    );
    await SchemaMigration.findOneAndUpdate(
        { _id: "projects_module" },
        {
            $set: { version: "1.0.0" },
            $setOnInsert: { appliedAt: new Date() }
        },
        { upsert: true, returnDocument: "after" }
    );
    await SchemaMigration.findOneAndUpdate(
        { _id: "proposals_module" },
        {
            $set: { version: "1.0.0" },
            $setOnInsert: { appliedAt: new Date() }
        },
        { upsert: true, returnDocument: "after" }
    );
    await SchemaMigration.findOneAndUpdate(
        { _id: "contracts_module" },
        {
            $set: { version: "1.0.0" },
            $setOnInsert: { appliedAt: new Date() }
        },
        { upsert: true, returnDocument: "after" }
    );
    console.log(" - SchemaMigration versions set (auth_user_module: 4.2.0, projects_module: 1.0.0, proposals_module: 1.0.0, contracts_module: 1.0.0)");

    console.log("[Migration] Completed successfully!");
    if (shouldCloseConnection) {
        await mongoose.connection.close();
    }
}

if (require.main === module) {
    migrate()
        .then(() => process.exit(0))
        .catch((err) => {
            console.error("Migration failed:", err);
            process.exit(1);
        });
}

module.exports = migrate;

