const { describe, it, before, after } = require("node:test");
const assert = require("node:assert");
const crypto = require("node:crypto");
const mongoose = require("mongoose");
const { HttpTestClient } = require("./http_helpers");
const User = require("../models/User");
const EngineerProfile = require("../models/EngineerProfile");
const RefreshSession = require("../models/RefreshSession");

describe("HTTP Integration Test Suite — Express HTTP Layer & Core Auth", () => {
    let client;
    let clientTokens = null;
    let engineerTokens = null;
    let clientUser = null;
    let engineerUser = null;

    const testTimestamp = Date.now();
    const clientEmail = `http.client.${testTimestamp}@example.com`;
    const engineerEmail = `http.engineer.${testTimestamp}@example.com`;
    const testPassword = "Password123";

    before(async () => {
        // Ensure connected to the isolated test database
        if (mongoose.connection.readyState !== 1) {
            await mongoose.connect(process.env.MONGODB_URL || "mongodb://127.0.0.1:27018/test_freelance_db?directConnection=true");
        }
        client = new HttpTestClient();
        await client.start();
    });

    after(async () => {
        if (client) {
            await client.stop();
        }
        // Clean up only test records created by this suite
        await User.deleteMany({ email: { $in: [clientEmail, engineerEmail] } });
        if (clientUser?._id) {
            await RefreshSession.deleteMany({ userId: clientUser._id });
        }
        if (engineerUser?._id) {
            await RefreshSession.deleteMany({ userId: engineerUser._id });
            await EngineerProfile.deleteMany({ userId: engineerUser._id });
        }
        await mongoose.connection.close();
    });

    // =========================================================================
    // C1. Health and routing
    // =========================================================================
    describe("C1. Health and routing", () => {
        it("1. GET /api/v1/health returns HTTP 200 with standardized health status", async () => {
            const res = await client.get("/health");
            assert.strictEqual(res.status, 200, "Health check must return HTTP 200");
            assert.strictEqual(res.body.status, "ok", "Status field must be 'ok'");
            assert.strictEqual(res.body.service, "Freelance Platform API");
            assert.ok(res.body.timestamp, "Response must include timestamp");
        });

        it("2. GET /api/v1/nonexistent-route returns HTTP 404 with standardized NOT_FOUND response", async () => {
            const res = await client.get("/nonexistent-route");
            assert.strictEqual(res.status, 404, "Unknown route must return HTTP 404");
            assert.strictEqual(res.body.message, "Route Not Found", "Must return standardized not-found message");
        });
    });

    // =========================================================================
    // C2. HTTP parsing and validation
    // =========================================================================
    describe("C2. HTTP parsing and validation", () => {
        it("3. Malformed JSON to a valid endpoint returns HTTP 400 without crashing", async () => {
            const res = await client.request("/projects", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: '{"title": "Broken Json Payload'
            });
            assert.strictEqual(res.status, 400, "Malformed JSON must return HTTP 400");
            assert.strictEqual(res.body.success, false, "Must serialize as failure response");
            assert.ok(typeof res.body.message === "string", "Must contain error message");
        });

        it("4. Request body exceeding 100 KB limit returns HTTP 413", async () => {
            const largeString = "x".repeat(105 * 1024);
            const res = await client.request("/projects", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ title: largeString })
            });
            assert.strictEqual(res.status, 413, "Oversized payload must return HTTP 413");
            assert.strictEqual(res.body.success, false, "Must serialize as failure response");
        });
    });

    // =========================================================================
    // C3. Authentication
    // =========================================================================
    describe("C3. Authentication", () => {
        it("5. Register a Client through POST /api/v1/auth/register", async () => {
            const opId = crypto.randomUUID();
            const res = await client.post("/auth/register", {
                name: "HTTP Client User",
                email: clientEmail,
                password: testPassword,
                role: "Client",
                operationId: opId
            });

            assert.strictEqual(res.status, 201, "Valid registration must return HTTP 201");
            assert.strictEqual(res.body.success, true);
            assert.ok(res.body.data.accessToken, "Access token must be returned");
            assert.ok(res.body.data.refreshToken, "Refresh token must be returned");
            assert.strictEqual(res.body.data.user.role, "Client");
            assert.strictEqual(res.body.data.user.email, clientEmail);

            clientTokens = {
                accessToken: res.body.data.accessToken,
                refreshToken: res.body.data.refreshToken
            };
            clientUser = res.body.data.user;

            // Database verification
            const dbUser = await User.findById(clientUser.id || clientUser._id);
            assert.ok(dbUser, "User must exist in database");
            assert.strictEqual(dbUser.status, "active");
            assert.strictEqual(dbUser.role, "Client");
        });

        it("6. Register an Engineer through POST /api/v1/auth/register", async () => {
            const opId = crypto.randomUUID();
            const res = await client.post("/auth/register", {
                name: "HTTP Engineer User",
                email: engineerEmail,
                password: testPassword,
                role: "Engineer",
                operationId: opId,
                bio: "Full stack TypeScript engineer",
                skills: ["TypeScript", "Node.js", "React"],
                hourlyRate: 75
            });

            assert.strictEqual(res.status, 201, "Valid engineer registration must return HTTP 201");
            assert.strictEqual(res.body.success, true);
            assert.strictEqual(res.body.data.user.role, "Engineer");

            engineerTokens = {
                accessToken: res.body.data.accessToken,
                refreshToken: res.body.data.refreshToken
            };
            engineerUser = res.body.data.user;

            // Database side effect verification: EngineerProfile initialized with unverified status
            const profile = await EngineerProfile.findOne({ userId: engineerUser.id || engineerUser._id });
            assert.ok(profile, "EngineerProfile must be created in database");
            assert.strictEqual(profile.verificationStatus, "unverified");
            assert.strictEqual(profile.hourlyRate, 75);
            assert.deepStrictEqual(profile.skills, ["TypeScript", "Node.js", "React"]);
        });

        it("7. Attempt registration with invalid input returns HTTP 400 validation error", async () => {
            const res = await client.post("/auth/register", {
                name: "A", // too short (< 2)
                email: "not-an-email",
                password: "short", // < 8 characters
                role: "SuperAdmin" // invalid role enum
            });

            assert.strictEqual(res.status, 400, "Validation failure must return HTTP 400");
            assert.strictEqual(res.body.success, false);
            assert.strictEqual(res.body.message, "Validation failed");
            assert.ok(Array.isArray(res.body.errors), "Validation errors array must be present");
            assert.ok(res.body.errors.length > 0, "Errors array must contain field issues");
        });

        it("8. Login with valid credentials returns access and refresh tokens", async () => {
            const res = await client.post("/auth/login", {
                email: clientEmail,
                password: testPassword
            });

            assert.strictEqual(res.status, 200, "Valid login must return HTTP 200");
            assert.strictEqual(res.body.success, true);
            assert.ok(res.body.data.accessToken);
            assert.ok(res.body.data.refreshToken);

            // Update client tokens with fresh session
            clientTokens = {
                accessToken: res.body.data.accessToken,
                refreshToken: res.body.data.refreshToken
            };

            // Database side effect: verify active RefreshSession document
            const sessionDoc = await RefreshSession.findOne({
                userId: clientUser.id || clientUser._id,
                status: "active"
            });
            assert.ok(sessionDoc, "Active RefreshSession must exist in database");
        });

        it("9. Login with an incorrect password returns HTTP 401 INVALID_CREDENTIALS", async () => {
            const res = await client.post("/auth/login", {
                email: clientEmail,
                password: "WrongPassword1"
            });

            assert.strictEqual(res.status, 401, "Bad password must return HTTP 401");
            assert.strictEqual(res.body.success, false);
            assert.strictEqual(res.body.code, "INVALID_CREDENTIALS");
        });

        it("10. Access GET /api/v1/users/me without an access token returns HTTP 401", async () => {
            const res = await client.get("/users/me");
            assert.strictEqual(res.status, 401, "Protected endpoint without token must return HTTP 401");
            assert.strictEqual(res.body.success, false);
            assert.strictEqual(res.body.code, "UNAUTHORIZED");
        });

        it("11. Access GET /api/v1/users/me with an invalid token returns HTTP 401", async () => {
            const res = await client.get("/users/me", { token: "invalid.jwt.token" });
            assert.strictEqual(res.status, 401, "Invalid token must return HTTP 401");
            assert.strictEqual(res.body.success, false);
            assert.strictEqual(res.body.code, "UNAUTHORIZED");
        });

        it("12. Access GET /api/v1/users/me with a valid access token returns HTTP 200 and user data", async () => {
            const res = await client.get("/users/me", { token: clientTokens.accessToken });
            assert.strictEqual(res.status, 200, "Valid token must return HTTP 200");
            assert.strictEqual(res.body.success, true);
            assert.strictEqual(res.body.data.user.email, clientEmail);
            assert.strictEqual(res.body.data.user.name, "HTTP Client User");
        });

        it("13. Refresh a valid refresh token through POST /api/v1/auth/refresh", async () => {
            const opId = crypto.randomUUID();
            const res = await client.post("/auth/refresh", {
                refreshToken: clientTokens.refreshToken,
                operationId: opId
            });

            assert.strictEqual(res.status, 200, "Valid refresh must return HTTP 200");
            assert.strictEqual(res.body.success, true);
            assert.ok(res.body.data.accessToken);
            assert.ok(res.body.data.refreshToken);
            assert.notStrictEqual(res.body.data.refreshToken, clientTokens.refreshToken, "Token rotation must issue successor");

            // Verify successor token works on protected route
            const nextAccessRes = await client.get("/users/me", { token: res.body.data.accessToken });
            assert.strictEqual(nextAccessRes.status, 200, "Successor access token must be usable");

            clientTokens = {
                accessToken: res.body.data.accessToken,
                refreshToken: res.body.data.refreshToken
            };
        });

        it("14. Logout through POST /api/v1/auth/logout revokes refresh session", async () => {
            const res = await client.post(
                "/auth/logout",
                { refreshToken: clientTokens.refreshToken },
                { token: clientTokens.accessToken }
            );

            assert.strictEqual(res.status, 200, "Logout must return HTTP 200");
            assert.strictEqual(res.body.success, true);
            assert.strictEqual(res.body.message, "Logged out successfully");

            // Database side effect: refresh session must be marked revoked
            const parsed = clientTokens.refreshToken.split(".");
            const sid = parsed[1];
            const session = await RefreshSession.findById(sid);
            assert.ok(session, "Session document must exist");
            assert.strictEqual(session.status, "revoked", "Session status must be revoked");

            // Replay detection verification: attempting to refresh with revoked token must fail
            const replayRes = await client.post("/auth/refresh", {
                refreshToken: clientTokens.refreshToken,
                operationId: crypto.randomUUID()
            });
            assert.strictEqual(replayRes.status, 401, "Revoked refresh token must be rejected with HTTP 401");
        });

        it("15. Attempt to access an Engineer-only endpoint using a Client token returns HTTP 403", async () => {
            // Log client back in to obtain an active access token
            const loginRes = await client.post("/auth/login", {
                email: clientEmail,
                password: testPassword
            });
            assert.strictEqual(loginRes.status, 200);

            // Attempt to access GET /api/v1/engineers/me (role-guarded for Engineer)
            const res = await client.get("/engineers/me", { token: loginRes.body.data.accessToken });
            assert.strictEqual(res.status, 403, "Client accessing Engineer endpoint must be rejected with HTTP 403");
            assert.strictEqual(res.body.success, false);
            assert.ok(res.body.message.includes("Forbidden"), "Response must indicate forbidden access");
        });
    });

    // =========================================================================
    // C4. Isolation and middleware
    // =========================================================================
    describe("C4. Isolation and middleware", () => {
        it("16. Requests without an Origin header are permitted by CORS policy", async () => {
            const res = await client.get("/health");
            assert.strictEqual(res.status, 200, "Direct non-origin requests must be allowed");
        });

        it("17. Security headers are present in actual HTTP responses", async () => {
            const res = await client.get("/health");
            const headers = res.headers;
            assert.strictEqual(headers.get("x-content-type-options"), "nosniff");
            assert.strictEqual(headers.get("x-frame-options"), "SAMEORIGIN");
            assert.ok(headers.get("strict-transport-security"), "HSTS header must be present");
            assert.ok(headers.get("content-security-policy"), "CSP header must be present");
        });

        it("18. Rate limiting headers behave correctly under NODE_ENV=test", async () => {
            const res = await client.get("/health");
            const ratelimitHeader = res.headers.get("ratelimit");
            assert.ok(ratelimitHeader, "RateLimit header must be present in response");
            assert.ok(ratelimitHeader.includes("300-in-15min"), "appLimiter policy must be enforced");
        });
    });
});
