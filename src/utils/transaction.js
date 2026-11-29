const mongoose = require("mongoose");
const AppError = require("./AppError");

async function commitWithRetry(session, timeoutMs = 5000) {
    const startTime = Date.now();
    while (Date.now() - startTime < timeoutMs) {
        try {
            await session.commitTransaction();
            return;
        } catch (error) {
            if (error.hasErrorLabel && error.hasErrorLabel("UnknownTransactionCommitResult")) {
                await new Promise((r) => setTimeout(r, 100));
                continue;
            }
            throw error;
        }
    }
    throw new AppError("Commit retry timeout exceeded", 503, "SERVICE_UNAVAILABLE");
}

async function runWithTransactionRetry(operation, maxWaitMs = 5000) {
    const startTime = Date.now();
    let attempt = 0;

    while (Date.now() - startTime < maxWaitMs) {
        attempt++;
        const session = await mongoose.startSession();
        try {
            session.startTransaction({
                readConcern: { level: "snapshot" },
                writeConcern: { w: "majority" }
            });

            const result = await operation(session);

            await commitWithRetry(session, Math.max(1000, maxWaitMs - (Date.now() - startTime)));
            await session.endSession();
            return result;
        } catch (error) {
            let isTransient = false;

            if (error.hasErrorLabel) {
                isTransient = error.hasErrorLabel("TransientTransactionError");
            }

            if (session.inTransaction()) {
                try {
                    await session.abortTransaction();
                } catch {
                    // Ignore abort errors
                }
            }
            await session.endSession();

            // If it's a duplicate key error (code 11000) or an AppError, rethrow immediately without transaction retry
            if (error.code === 11000 || error instanceof AppError) {
                throw error;
            }

            if (isTransient && Date.now() - startTime < maxWaitMs) {
                // Jittered backoff between 50ms and 200ms
                const backoff = Math.floor(Math.random() * 150) + 50;
                await new Promise((resolve) => setTimeout(resolve, backoff));
                continue;
            }

            throw error;
        }
    }

    throw new AppError("Transaction retry timeout exceeded", 503, "SERVICE_UNAVAILABLE");
}

module.exports = {
    runWithTransactionRetry
};

