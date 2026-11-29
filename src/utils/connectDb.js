const mongoose = require("mongoose");
const cryptoService = require("./cryptoService");
const hashService = require("./hashService");
const SchemaMigration = require("../models/SchemaMigration");
const GovernanceLock = require("../models/GovernanceLock");

let server = null;
let isShuttingDown = false;

async function runStartupReadinessGates() {
    console.log("[Startup] Executing Startup Readiness Gates...");

    // Gate 1: Check Database Connectivity & Topology
    const hello = await mongoose.connection.db.admin().command({ hello: 1 });
    if (process.env.NODE_ENV === "production" && !hello.setName) {
        throw new Error("Gate 1 Failed: Production requires a MongoDB Replica Set for transaction support.");
    }
    console.log(` - Gate 1 Passed: Connected to MongoDB (Topology: ${hello.setName ? "Replica Set " + hello.setName : "Standalone/Dev"})`);

    // Gate 2: Schema Migration Verification
    if (process.env.NODE_ENV !== "test") {
        const migration = await SchemaMigration.findById("auth_user_module").lean();
        if (!migration || migration.version !== "4.2.0") {
            console.warn(" - Gate 2 Notice: SchemaMigration version 4.2.0 not recorded. Running in auto-init mode.");
            await SchemaMigration.findOneAndUpdate(
                { _id: "auth_user_module" },
                { $set: { version: "4.2.0", appliedAt: new Date() } },
                { upsert: true }
            );
        } else {
            console.log(` - Gate 2 Passed: SchemaMigration version ${migration.version} verified`);
        }

        const projectMigration = await SchemaMigration.findById("projects_module").lean();
        if (!projectMigration || projectMigration.version !== "1.0.0") {
            await SchemaMigration.findOneAndUpdate(
                { _id: "projects_module" },
                { $set: { version: "1.0.0", appliedAt: new Date() } },
                { upsert: true }
            );
        }

        const proposalMigration = await SchemaMigration.findById("proposals_module").lean();
        if (!proposalMigration || proposalMigration.version !== "1.0.0") {
            await SchemaMigration.findOneAndUpdate(
                { _id: "proposals_module" },
                { $set: { version: "1.0.0", appliedAt: new Date() } },
                { upsert: true }
            );
        }

        const contractMigration = await SchemaMigration.findById("contracts_module").lean();
        if (!contractMigration || contractMigration.version !== "1.0.0") {
            throw new Error("Gate 2 Failed: SchemaMigration 'contracts_module' version 1.0.0 is missing or unapplied. Run 'npm run migrate' before starting the application.");
        }
        console.log(` - Gate 2 Passed: SchemaMigration 'contracts_module' version ${contractMigration.version} verified`);
    }

    // Gate 3: Governance Singleton Initialization
    await GovernanceLock.findOneAndUpdate(
        { _id: "admin_governance" },
        { $setOnInsert: { seq: 0, updatedAt: new Date(), updatedBy: "system_startup" } },
        { upsert: true }
    );
    console.log(" - Gate 3 Passed: GovernanceLock singleton verified");

    // Gate 4: Crypto Key Initialization
    cryptoService.initKeys();
    if (!cryptoService.activeRefreshKid) {
        throw new Error("Gate 4 Failed: No active refresh key initialized in REFRESH_KEY_TABLE.");
    }
    console.log(` - Gate 4 Passed: Cryptographic keys initialized (activeRefreshKid: ${cryptoService.activeRefreshKid})`);

    // Gate 5: Bcrypt & Timing Dummy Hash Self-Test
    const dummyCheck = await hashService.compare("startup-dummy-probe", cryptoService.DUMMY_BCRYPT_HASH);
    if (dummyCheck !== false) {
        throw new Error("Gate 5 Failed: Bcrypt timing dummy self-test failed.");
    }
    console.log(" - Gate 5 Passed: Timing equalization self-test completed");

    console.log("[Startup] All Readiness Gates passed successfully!");
}

async function gracefulShutdown(signal) {
    if (isShuttingDown) return;
    isShuttingDown = true;
    console.log(`\nReceived ${signal}. Initiating graceful shutdown...`);

    const forceExitTimeout = setTimeout(() => {
        console.error("Graceful shutdown timed out. Forcing process exit.");
        process.exit(1);
    }, 10000);
    forceExitTimeout.unref();

    try {
        if (server) {
            await new Promise((resolve) => {
                server.close(() => {
                    console.log("HTTP server closed.");
                    resolve();
                });
            });
        }
        await mongoose.connection.close();
        console.log("MongoDB connection closed.");
        process.exit(0);
    } catch (err) {
        console.error("Error during graceful shutdown:", err.message);
        process.exit(1);
    }
}

async function connectDB(app) {
    const MONGODB_URL = process.env.MONGODB_URL;
    const PORT = process.env.PORT || 5000;

    if (!MONGODB_URL) {
        throw new Error("MONGODB_URL is required to connect to the database");
    }

    try {
        await mongoose.connect(MONGODB_URL, {
            autoIndex: process.env.NODE_ENV !== "production"
        });
        console.log("Connected To DB Successfully");

        await runStartupReadinessGates();

        if (app) {
            server = app.listen(PORT, () => {
                console.log(`Server is Running on: http://localhost:${PORT}`);
            });

            // Register shutdown handlers
            process.on("SIGINT", () => gracefulShutdown("SIGINT"));
            process.on("SIGTERM", () => gracefulShutdown("SIGTERM"));

            return server;
        }
    } catch (err) {
        console.error("Failed to initialize database:", err.message);
        throw err;
    }
}

module.exports = connectDB;
module.exports.gracefulShutdown = gracefulShutdown;
module.exports.runStartupReadinessGates = runStartupReadinessGates;
