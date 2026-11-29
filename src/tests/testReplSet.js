const mongoose = require("mongoose");

async function waitForPrimary(admin, maxWaitMs = 15000) {
    const start = Date.now();
    while (Date.now() - start < maxWaitMs) {
        try {
            const hello = await admin.command({ hello: 1 });
            if (hello.isWritablePrimary) {
                return hello;
            }
        } catch {
            // retry
        }
        await new Promise((r) => setTimeout(r, 500));
    }
    throw new Error("Timed out waiting for MongoDB to become primary");
}

module.exports = { waitForPrimary };

