require("dotenv").config({ path: require("path").resolve(__dirname, "../../.env") });
const mongoose = require("mongoose");
const fs = require("fs");
const path = require("path");

async function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
}

async function main() {
    console.log("=== MongoDB Single-Node Replica Set Initializer & Validator ===");

    // Step 1: Connect to localhost:27017
    console.log("1. Connecting to MongoDB on 127.0.0.1:27017...");
    let conn;
    try {
        conn = await mongoose.createConnection("mongodb://127.0.0.1:27017/admin", {
            serverSelectionTimeoutMS: 5000,
            directConnection: true
        }).asPromise();
        console.log(" - Connected to admin database.");
    } catch (err) {
        console.error(" - Failed to connect to MongoDB:", err.message);
        process.exit(1);
    }

    const admin = conn.db.admin();

    // Step 2: Check hello
    const hello = await admin.command({ hello: 1 });
    console.log(" - hello topology:", {
        setName: hello.setName,
        isWritablePrimary: hello.isWritablePrimary,
        me: hello.me
    });

    if (!hello.setName) {
        console.error("\n[BLOCKED] MongoDB is still running as a Standalone instance without --replSet rs0.");
        console.error("Please run the elevated configuration script first in an Administrator PowerShell:");
        console.error("  powershell -ExecutionPolicy Bypass -File \"back-end project/src/scripts/enable_replica_set.ps1\"");
        process.exit(2);
    }

    // Step 3: Initiate replica set if needed
    try {
        const rsStatus = await admin.command({ replSetGetStatus: 1 });
        console.log(" - Replica set is already active (set:", rsStatus.set, "members:", rsStatus.members.length + ")");
    } catch (err) {
        if (err.codeName === "NotYetInitialized" || err.message.includes("no replset config has been received")) {
            console.log(" - Initializing single-node replica set rs0...");
            await admin.command({
                replSetInitiate: {
                    _id: "rs0",
                    members: [{ _id: 0, host: "localhost:27017" }]
                }
            });
            console.log(" - replSetInitiate command issued successfully.");
        } else {
            console.error(" - Unexpected replSet error:", err.message);
            throw err;
        }
    }

    // Step 4: Wait for node to become PRIMARY
    console.log("2. Waiting for node to become PRIMARY...");
    let isPrimary = false;
    const startWait = Date.now();
    while (Date.now() - startWait < 15000) {
        const h = await admin.command({ hello: 1 });
        if (h.isWritablePrimary) {
            isPrimary = true;
            console.log(" - Node is now PRIMARY (me:", h.me + ")");
            break;
        }
        await sleep(500);
    }

    if (!isPrimary) {
        console.error(" - Node did not become primary within 15 seconds.");
        process.exit(1);
    }

    // Step 5: Update .env with replicaSet=rs0
    console.log("3. Updating backend .env connection string...");
    const envPath = path.resolve(__dirname, "../../.env");
    let envContent = fs.readFileSync(envPath, "utf8");
    if (!envContent.includes("replicaSet=rs0")) {
        envContent = envContent.replace(
            /MONGODB_URL=(.+)/,
            (match, p1) => {
                const sep = p1.includes("?") ? "&" : "?";
                return `MONGODB_URL=${p1}${sep}replicaSet=rs0`;
            }
        );
        fs.writeFileSync(envPath, envContent, "utf8");
        console.log(" - Updated MONGODB_URL in .env with replicaSet=rs0");
    } else {
        console.log(" - MONGODB_URL in .env already contains replicaSet=rs0");
    }

    // Step 6: Multi-Document Transaction Verification (Commit & Rollback)
    console.log("4. Verifying multi-document transactions on replica set...");
    const testConn = await mongoose.createConnection(
        "mongodb://localhost:27017/freelance_platform_db?replicaSet=rs0"
    ).asPromise();

    const TestModel = testConn.model(
        "__TxVerifyTest",
        new mongoose.Schema({ item: String, val: Number, createdAt: { type: Date, default: Date.now } }),
        "__tx_verify_test"
    );

    // Clean prior test records if any
    await TestModel.deleteMany({});

    // Transaction Test A: Commit
    console.log(" - Testing Transaction Commit...");
    const session1 = await testConn.startSession();
    try {
        session1.startTransaction({
            readConcern: { level: "snapshot" },
            writeConcern: { w: "majority" }
        });
        await TestModel.create([{ item: "doc_committed_1", val: 100 }], { session: session1 });
        await TestModel.create([{ item: "doc_committed_2", val: 200 }], { session: session1 });
        await session1.commitTransaction();
        console.log("   ✔ Transaction 1 committed successfully.");
    } finally {
        await session1.endSession();
    }

    const countAfterCommit = await TestModel.countDocuments();
    if (countAfterCommit !== 2) {
        throw new Error(`Expected 2 committed docs, found ${countAfterCommit}`);
    }
    console.log("   ✔ Both committed documents persisted in MongoDB.");

    // Transaction Test B: Abort / Rollback
    console.log(" - Testing Transaction Rollback...");
    const session2 = await testConn.startSession();
    try {
        session2.startTransaction({
            readConcern: { level: "snapshot" },
            writeConcern: { w: "majority" }
        });
        await TestModel.create([{ item: "doc_aborted_1", val: 999 }], { session: session2 });
        await TestModel.create([{ item: "doc_aborted_2", val: 888 }], { session: session2 });
        await session2.abortTransaction();
        console.log("   ✔ Transaction 2 aborted successfully.");
    } finally {
        await session2.endSession();
    }

    const countAfterAbort = await TestModel.countDocuments();
    if (countAfterAbort !== 2) {
        throw new Error(`Expected count to remain 2 after rollback, found ${countAfterAbort}`);
    }
    const abortedDoc = await TestModel.findOne({ val: 999 });
    if (abortedDoc) {
        throw new Error("Aborted document must not persist!");
    }
    console.log("   ✔ Rollback confirmed: No uncommitted data was written.");

    // Clean up temporary test collection
    await testConn.dropCollection("__tx_verify_test").catch(() => {});
    console.log("   ✔ Temporary test collection dropped cleanly.");

    // Step 7: Verify Existing Database Records Intact
    console.log("5. Verifying existing application records...");
    const appDb = testConn.db;
    const adminUser = await appDb.collection("users").findOne({ email: "admin@freelance.platform" });
    const migrations = await appDb.collection("schemamigrations").find().toArray();
    const govLock = await appDb.collection("governancelocks").findOne({ _id: "admin_governance" });
    const auditLogs = await appDb.collection("auditlogs").countDocuments();

    console.log(" - Existing Admin User intact:", !!adminUser, "Role:", adminUser?.role);
    console.log(" - All 4 SchemaMigrations intact:", migrations.length === 4, migrations.map(m => m._id));
    console.log(" - GovernanceLock singleton intact:", !!govLock, "Seq:", govLock?.seq);
    console.log(" - AuditLog records intact:", auditLogs === 1);

    await testConn.close();
    await conn.close();

    console.log("\n=======================================================");
    console.log("SUCCESS: MongoDB single-node Replica Set rs0 is verified!");
    console.log("=======================================================");
    process.exit(0);
}

main().catch((err) => {
    console.error("Execution failed:", err);
    process.exit(1);
});
