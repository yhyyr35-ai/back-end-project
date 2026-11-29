const jwtService = require("../utils/jwtService");
const User = require("../models/User");

const extractBearerToken = (authorization) => {
    if (!authorization || typeof authorization !== "string") return null;
    const parts = authorization.trim().split(/\s+/);
    if (parts.length === 2 && parts[0].toLowerCase() === "bearer") {
        return parts[1];
    }
    return null;
};

const auth = async (req, res, next) => {
    const { authorization } = req.headers;

    if (!authorization) {
        return res.status(401).json({ success: false, message: "Unauthorized", code: "UNAUTHORIZED" });
    }

    const token = extractBearerToken(authorization);
    if (!token) {
        return res.status(401).json({ success: false, message: "Unauthorized", code: "UNAUTHORIZED" });
    }

    try {
        const decoded = jwtService.verifyAccessToken(token);

        const user = await User.findById(decoded.sub)
            .select("_id role status tokenVersion")
            .readConcern("majority")
            .lean();

        if (!user || user.status !== "active" || user.tokenVersion !== decoded.v) {
            return res.status(401).json({
                success: false,
                message: "Invalid or expired token",
                code: "UNAUTHORIZED"
            });
        }

        req._user = {
            id: user._id.toString(),
            sub: user._id.toString(),
            role: user.role,
            v: user.tokenVersion,
            sid: decoded.sid || null
        };
        next();
    } catch (err) {
        const message = err.name === "TokenExpiredError" ? "Token has expired" : "Unauthorized";
        return res.status(401).json({ success: false, message, code: "UNAUTHORIZED" });
    }
};

const optionalAuth = async (req, res, next) => {
    const { authorization } = req.headers;

    if (!authorization) {
        return next();
    }

    const token = extractBearerToken(authorization);
    if (!token) {
        return res.status(401).json({ success: false, message: "Unauthorized", code: "UNAUTHORIZED" });
    }

    try {
        const decoded = jwtService.verifyAccessToken(token);

        const user = await User.findById(decoded.sub)
            .select("_id role status tokenVersion")
            .readConcern("majority")
            .lean();

        if (!user || user.status !== "active" || user.tokenVersion !== decoded.v) {
            return res.status(401).json({
                success: false,
                message: "Invalid or expired token",
                code: "UNAUTHORIZED"
            });
        }

        req._user = {
            id: user._id.toString(),
            sub: user._id.toString(),
            role: user.role,
            v: user.tokenVersion,
            sid: decoded.sid || null
        };
        next();
    } catch (err) {
        const message = err.name === "TokenExpiredError" ? "Token has expired" : "Unauthorized";
        return res.status(401).json({ success: false, message, code: "UNAUTHORIZED" });
    }
};

auth.optionalAuth = optionalAuth;
module.exports = auth;
module.exports.optionalAuth = optionalAuth;
