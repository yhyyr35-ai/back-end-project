const path = require("path");
require("dotenv").config({ path: path.resolve(__dirname, "../../.env") });
const mongoose = require("mongoose");

const MONGODB_URL = process.env.MONGODB_URL || "mongodb://127.0.0.1:27017/freelance_platform_db";

function parseHostAndPort(url) {
    try {
        const cleaned = url.replace(/^mongodb:\/\//, "").split("/")[0].split("?")[0];
        const hostPort = cleaned.split(",")[0];
        const [host, port] = hostPort.split(":");
        return {
            host: host || "127.0.0.1",
            port: port ? parseInt(port, 10) : 27017
        };
    } catch {
        return { host: "127.0.0.1", port: 27017 };
    }
}

async function checkReplicaSetPrimary(maxWaitMs = 15000) {
    const { host, port } = parseHostAndPort(MONGODB_URL);
    const adminUrl = `mongodb://${host}:${port}/admin?directConnection=true`;

    const startTime = Date.now();
    let lastError = null;

    while (Date.now() - startTime < maxWaitMs) {
        let conn = null;
        try {
            conn = await mongoose.createConnection(adminUrl, {
                serverSelectionTimeoutMS: 2000,
                connectTimeoutMS: 2000
            }).asPromise();

            const admin = conn.db.admin();
            const hello = await admin.command({ hello: 1 });

            if (!hello.setName) {
                console.error("[ERROR] MongoDB is running as a Standalone instance without replica set.");
                await conn.close();
                process.exit(2);
            }

            if (hello.setName !== "rs0") {
                console.error(`[ERROR] MongoDB replica set name is '${hello.setName}', expected 'rs0'.`);
                await conn.close();
                process.exit(2);
            }

            if (hello.isWritablePrimary) {
                console.log(`[OK] MongoDB Replica Set 'rs0' verified and PRIMARY on ${host}:${port}.`);
                await conn.close();
                process.exit(0);
            }

            console.log(`[INFO] Replica Set 'rs0' connected but not yet PRIMARY (current state: ${hello.me || "unknown"}). Waiting...`);
            await conn.close();
        } catch (err) {
            lastError = err;
            if (conn) {
                try { await conn.close(); } catch {}
            }
        }
        await new Promise((r) => setTimeout(r, 1000));
    }

    console.error(`[ERROR] Timeout waiting for Replica Set 'rs0' PRIMARY state on ${host}:${port}: ${lastError ? lastError.message : "timed out"}`);
    process.exit(1);
}

checkReplicaSetPrimary();
