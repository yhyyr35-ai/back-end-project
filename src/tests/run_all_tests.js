const { spawn } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const mongoose = require("mongoose");
const { waitForPrimary } = require("./testReplSet");

const PORT = 27018;
const DB_PATH = path.join(__dirname, `../../.test_db_${Date.now()}`);
const MONGODB_URL = `mongodb://127.0.0.1:${PORT}/test_freelance_db?directConnection=true`;

process.env.MONGODB_URL = MONGODB_URL;
process.env.PORT = "5001";
process.env.NODE_ENV = "test";
process.env.JWT_ACCESS_SECRET = "dev_jwt_access_secret_freelance_platform_2026_secure";
process.env.JWT_REFRESH_SECRET = "dev_jwt_refresh_secret_freelance_platform_2026_secure";

function resolveMongodBinary() {
    if (process.env.MONGOD_PATH) {
        return process.env.MONGOD_PATH;
    }
    if (process.platform === "win32") {
        const defaultWinPath = "C:\\Program Files\\MongoDB\\Server\\9.0\\bin\\mongod.exe";
        if (fs.existsSync(defaultWinPath)) {
            return defaultWinPath;
        }
        return "mongod.exe";
    }
    return "mongod";
}

async function connectWithRetry(url, maxWaitMs = 30000) {
    const start = Date.now();
    while (Date.now() - start < maxWaitMs) {
        try {
            await mongoose.connect(url, { serverSelectionTimeoutMS: 2000 });
            return;
        } catch {
            await new Promise((r) => setTimeout(r, 500));
        }
    }
    throw new Error(`Failed to connect to ${url} after ${maxWaitMs}ms`);
}

async function main() {
    fs.mkdirSync(DB_PATH, { recursive: true });

    const mongodBin = resolveMongodBinary();
    console.log("[Test Runner] Starting ephemeral mongod on port", PORT, `(${mongodBin})`);
    const mongod = spawn(
        mongodBin,
        ["--dbpath", DB_PATH, "--port", String(PORT), "--bind_ip", "127.0.0.1", "--replSet", "rs0"],
        { stdio: "ignore" }
    );
    mongod.on("error", (err) => {
        console.error(`[Test Runner] Failed to spawn mongod binary (${mongodBin}):`, err.message);
    });

    let cleanedUp = false;
    let currentChild = null;
    const cleanup = async () => {
        if (cleanedUp) return;
        cleanedUp = true;
        console.log("[Test Runner] Cleaning up mongod...");

        // 0. Terminate child test process if still running
        if (currentChild && currentChild.exitCode === null) {
            try {
                if (process.platform === "win32") {
                    spawn("taskkill", ["/F", "/T", "/PID", String(currentChild.pid)], { stdio: "ignore" });
                } else {
                    currentChild.kill("SIGKILL");
                }
            } catch {}
        }

        // 1. Send clean shutdown command via MongoDB admin connection
        try {
            const conn = await mongoose.createConnection(MONGODB_URL, { serverSelectionTimeoutMS: 1500 }).asPromise();
            await conn.db.admin().command({ shutdown: 1, force: true });
            await conn.close();
        } catch {
            // Expected: mongod closes connection on shutdown command
        }

        // 2. Wait for mongod process to exit completely
        await new Promise((resolve) => {
            if (mongod.exitCode !== null) return resolve();
            mongod.once("exit", resolve);
            setTimeout(() => {
                try {
                    if (process.platform === "win32") {
                        spawn("taskkill", ["/F", "/PID", String(mongod.pid)], { stdio: "ignore" });
                    } else {
                        mongod.kill("SIGKILL");
                    }
                } catch {}
                setTimeout(resolve, 500);
            }, 2500);
        });

        // 3. Remove ephemeral test db directory now that file locks are released
        try {
            fs.rmSync(DB_PATH, { recursive: true, force: true });
            console.log("[Test Runner] Ephemeral test database removed successfully.");
        } catch (e) {
            console.warn("[Test Runner] Warning removing DB_PATH:", e.message);
        }
    };

    process.on("SIGINT", async () => { await cleanup(); process.exit(1); });
    process.on("SIGTERM", async () => { await cleanup(); process.exit(1); });

    let exitCode = 1;
    try {
        console.log("[Test Runner] Connecting to mongod with retry...");
        await connectWithRetry(MONGODB_URL);
        console.log("[Test Runner] Connected to mongod instance!");

        const admin = mongoose.connection.db.admin();

        try {
            await admin.command({ replSetInitiate: {} });
            console.log("[Test Runner] Initiated rs0 replica set");
        } catch (err) {
            console.log("[Test Runner] replSetInitiate message:", err.message);
        }

        console.log("[Test Runner] Waiting for MongoDB to become primary...");
        await waitForPrimary(admin);
        console.log("[Test Runner] Primary ready. Disconnecting parent Mongoose session...");
        await mongoose.connection.close();

        console.log("[Test Runner] Running test suite in child process...");
        const cliArgs = process.argv.slice(2);
        const testFiles = cliArgs.length > 0
            ? cliArgs.map((f) => path.resolve(f))
            : [
                path.join(__dirname, "route_loading.test.js"),
                path.join(__dirname, "crypto_and_validation.test.js"),
                path.join(__dirname, "project_validation.test.js"),
                path.join(__dirname, "proposal_validation.test.js"),
                path.join(__dirname, "contract_validation.test.js"),
                path.join(__dirname, "auth_integration.test.js"),
                path.join(__dirname, "project_integration.test.js"),
                path.join(__dirname, "proposal_integration.test.js"),
                path.join(__dirname, "contract_integration.test.js"),
                path.join(__dirname, "http_integration.test.js"),
                path.join(__dirname, "users_engineers_http.test.js"),
                path.join(__dirname, "projects_http.test.js"),
                path.join(__dirname, "proposals_http.test.js")
            ];

        exitCode = await new Promise((resolve) => {
            const testProcess = spawn(
                process.execPath,
                [
                    "--test",
                    "--test-concurrency=1",
                    ...testFiles
                ],
                { stdio: "inherit", env: process.env }
            );
            currentChild = testProcess;

            testProcess.on("exit", (code, signal) => {
                console.log(`[Test Runner] Child test process exited with code=${code}, signal=${signal}`);
                currentChild = null;
                resolve(code !== null ? code : 0);
            });
        });
    } finally {
        await cleanup();
    }

    process.exit(exitCode);
}

main().catch((err) => {
    console.error("Test runner failed:", err);
    process.exit(1);
});
