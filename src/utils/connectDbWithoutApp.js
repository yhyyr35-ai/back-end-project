const mongoose = require("mongoose");

async function connectDBWithoutApp() {
    const MONGODB_URL = process.env.MONGODB_URL;

    return mongoose.connect(MONGODB_URL)
        .then(() => {
            console.log("Connected To DB Successfully");
        })
        .catch((err) => {
            console.error("Failed to connect to MongoDB:", err.message);
            throw err;
        });
}

module.exports = connectDBWithoutApp;

