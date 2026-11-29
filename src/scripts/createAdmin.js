require("dotenv").config();
const mongoose = require("mongoose");
const { validateScriptEnv } = require("../utils/env");
const hashService = require("../utils/hashService");
const { newPasswordSchema } = require("../validation/auth.validate");

validateScriptEnv();

const User = require("../models/User");
const GovernanceLock = require("../models/GovernanceLock");
const AuditLog = require("../models/AuditLog");

const createAdmin = async () => {
    const mongoUrl = process.env.MONGODB_MIGRATION_URL || process.env.MONGODB_URL;
    await mongoose.connect(mongoUrl);

    const email = (process.env.ADMIN_EMAIL || "admin@freelance.platform").trim().toLowerCase();
    const password = process.env.ADMIN_PASSWORD || "Admin12345";
    const name = (process.env.ADMIN_NAME || "System Administrator").trim();

    // Validate password meets the platform new password policy
    newPasswordSchema.parse(password);

    console.log(`[createAdmin] Bootstrapping administrator: ${email}`);

    // Ensure GovernanceLock exists
    await GovernanceLock.findOneAndUpdate(
        { _id: "admin_governance" },
        { $setOnInsert: { seq: 0, updatedAt: new Date(), updatedBy: "createAdmin" } },
        { upsert: true }
    );

    let user = await User.findOne({ email });
    const passwordHash = await hashService.hash(password);

    if (user) {
        console.log(`[createAdmin] Updating existing user ${email} to Admin...`);
        user.role = "Admin";
        user.status = "active";
        user.password = passwordHash;
        user.tokenVersion += 1;
        user.sessionSequence += 1;
        await user.save();
    } else {
        console.log(`[createAdmin] Creating new Admin ${email}...`);
        user = await User.create({
            name,
            email,
            password: passwordHash,
            role: "Admin",
            status: "active",
            tokenVersion: 0,
            sessionSequence: 1
        });
    }

    await AuditLog.create({
        action: "system.admin_bootstrapped",
        actorId: user._id,
        targetUserId: user._id,
        ip: "127.0.0.1",
        userAgent: "cli-createAdmin",
        metadata: { email: user.email, role: user.role },
        expiresAt: new Date(Date.now() + 180 * 24 * 60 * 60 * 1000)
    });

    console.log(`[createAdmin] Administrator ready: ${email}`);
    await mongoose.connection.close();
};

if (require.main === module) {
    createAdmin()
        .then(() => process.exit(0))
        .catch((err) => {
            console.error("Error in createAdmin:", err.message);
            process.exit(1);
        });
}

module.exports = createAdmin;
