require("dotenv").config();
const { validateScriptEnv } = require("../utils/env");

// Validate environment variables required for database scripts
validateScriptEnv();

const connectDBWithoutApp = require("../utils/connectDbWithoutApp");

const seed = async () => {
    console.log("[seed] Database seeder placeholder initialized.");
    console.log("[seed] Will seed domain data once models are implemented.");
};

if (require.main === module) {
    seed()
        .then(() => process.exit(0))
        .catch((err) => {
            console.error("Error in seed:", err.message);
            process.exit(1);
        });
}

module.exports = seed;
