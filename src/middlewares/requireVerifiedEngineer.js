const EngineerProfile = require("../models/EngineerProfile");
const AppError = require("../utils/AppError");

const requireVerifiedEngineer = async (req, res, next) => {
    try {
        const authenticatedUser = req._user;
        if (!authenticatedUser) {
            return res.status(401).json({ success: false, message: "Unauthorized", code: "UNAUTHORIZED" });
        }

        if (authenticatedUser.role !== "Engineer") {
            return res.status(403).json({
                success: false,
                message: "Access forbidden: only engineers can perform this action",
                code: "FORBIDDEN"
            });
        }

        const profile = await EngineerProfile.findOne({ userId: authenticatedUser.id, isArchived: false });
        if (!profile || profile.verificationStatus !== "verified") {
            return res.status(403).json({
                success: false,
                message: "Access forbidden: only verified engineers may submit project offers",
                code: "ENGINEER_NOT_VERIFIED",
                verificationStatus: profile ? profile.verificationStatus : "unverified"
            });
        }

        req._engineerProfile = profile;
        next();
    } catch (err) {
        next(err);
    }
};

module.exports = requireVerifiedEngineer;

