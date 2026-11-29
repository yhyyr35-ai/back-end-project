const { describe, it } = require("node:test");
const assert = require("node:assert");

// Ensure minimal test env if not set
process.env.NODE_ENV = process.env.NODE_ENV || "test";
process.env.MONGODB_URL = process.env.MONGODB_URL || "mongodb://127.0.0.1:27017/dummy_test_db";
process.env.JWT_ACCESS_SECRET = process.env.JWT_ACCESS_SECRET || "dev_jwt_access_secret_freelance_platform_2026_secure";
process.env.JWT_REFRESH_SECRET = process.env.JWT_REFRESH_SECRET || "dev_jwt_refresh_secret_freelance_platform_2026_secure";

describe("Express Route-Loading & Application Smoke Tests", () => {
    it("loads the production Express app without errors and mounts all route groups", () => {
        let app;
        assert.doesNotThrow(() => {
            app = require("../app");
        }, "Requiring src/app.js must not throw");

        assert.strictEqual(typeof app, "function", "Exported app must be an Express application function");
        assert.ok(app.router, "app must have a root router");

        // Expected mount points
        const expectedPrefixes = [
            "/api/v1/health",
            "/api/v1/auth",
            "/api/v1/users",
            "/api/v1/engineers",
            "/api/v1/projects",
            "/api/v1/proposals",
            "/api/v1/contracts"
        ];

        // In Express 5, router sub-stacks are mounted in app.router.stack
        const mountedRouterLayers = app.router.stack.filter(
            (layer) => layer.name === "router" && typeof layer.handle === "function"
        );

        assert.strictEqual(
            mountedRouterLayers.length,
            expectedPrefixes.length,
            `Expected ${expectedPrefixes.length} sub-routers to be mounted, found ${mountedRouterLayers.length}`
        );

        // Inspect every route in every sub-router to ensure every handler is a valid function
        let totalRoutesChecked = 0;
        let totalHandlersChecked = 0;

        for (const routerLayer of mountedRouterLayers) {
            const subRouter = routerLayer.handle;
            assert.ok(Array.isArray(subRouter.stack), "Sub-router must have a layer stack");
            assert.ok(subRouter.stack.length > 0, "Sub-router stack must not be empty");

            for (const layer of subRouter.stack) {
                if (layer.route) {
                    totalRoutesChecked++;
                    const methods = Object.keys(layer.route.methods);
                    assert.ok(methods.length > 0, `Route ${layer.route.path} must have at least one HTTP method`);
                    assert.ok(
                        Array.isArray(layer.route.stack) && layer.route.stack.length > 0,
                        `Route ${layer.route.path} must have handler stack`
                    );

                    for (const handlerLayer of layer.route.stack) {
                        totalHandlersChecked++;
                        assert.strictEqual(
                            typeof handlerLayer.handle,
                            "function",
                            `Handler in route ${layer.route.path} must be a function, got ${typeof handlerLayer.handle}`
                        );
                    }
                }
            }
        }

        assert.ok(totalRoutesChecked >= 35, `Expected at least 35 routes checked, found ${totalRoutesChecked}`);
        assert.ok(totalHandlersChecked >= 100, `Expected at least 100 handlers checked, found ${totalHandlersChecked}`);
    });

    it("verifies all individual route files can be required directly", () => {
        const routeFiles = [
            "../routes/health.routes",
            "../routes/auth.routes",
            "../routes/user.routes",
            "../routes/engineer.routes",
            "../routes/project.routes",
            "../routes/proposal.routes",
            "../routes/contract.routes"
        ];

        for (const file of routeFiles) {
            assert.doesNotThrow(() => {
                const router = require(file);
                assert.strictEqual(typeof router, "function", `${file} must export a router function`);
                assert.ok(Array.isArray(router.stack), `${file} router must have a stack`);
            }, `Failed to require ${file}`);
        }
    });
});
