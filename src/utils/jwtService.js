require("dotenv").config();
const jwt = require("jsonwebtoken");

const ISSUER = "freelance-platform-api";
const AUDIENCE = "freelance-platform-client";

class JWTService {
    getAccessSecret = () => {
        const secret = process.env.JWT_ACCESS_SECRET;
        if (!secret) {
            throw new Error("JWT_ACCESS_SECRET environment variable is missing");
        }
        return secret;
    };

    getRefreshSecret = () => {
        const secret = process.env.JWT_REFRESH_SECRET;
        if (!secret) {
            throw new Error("JWT_REFRESH_SECRET environment variable is missing");
        }
        return secret;
    };

    signAccessToken = (payload) => {
        const expiresIn = process.env.JWT_ACCESS_EXPIRY || "15m";
        const tokenPayload = {
            ...payload,
            type: "access"
        };
        return jwt.sign(tokenPayload, this.getAccessSecret(), {
            expiresIn,
            issuer: ISSUER,
            audience: AUDIENCE,
            algorithm: "HS256"
        });
    };

    verifyAccessToken = (token) => {
        let decoded;
        try {
            decoded = jwt.verify(token, this.getAccessSecret(), {
                issuer: ISSUER,
                audience: AUDIENCE,
                algorithms: ["HS256"]
            });
        } catch (err) {
            if (process.env.JWT_ACCESS_SECRET_PREVIOUS) {
                try {
                    decoded = jwt.verify(token, process.env.JWT_ACCESS_SECRET_PREVIOUS, {
                        issuer: ISSUER,
                        audience: AUDIENCE,
                        algorithms: ["HS256"]
                    });
                } catch {
                    throw err;
                }
            } else {
                throw err;
            }
        }

        if (decoded.type !== "access") {
            const err = new Error("Invalid token type: expected access token");
            err.name = "JsonWebTokenError";
            throw err;
        }
        return decoded;
    };

    signRefreshToken = (payload) => {
        const expiresIn = process.env.JWT_REFRESH_EXPIRY || "7d";
        const tokenPayload = {
            ...payload,
            type: "refresh"
        };
        return jwt.sign(tokenPayload, this.getRefreshSecret(), {
            expiresIn,
            issuer: ISSUER,
            audience: AUDIENCE,
            algorithm: "HS256"
        });
    };

    verifyRefreshToken = (token) => {
        let decoded;
        try {
            decoded = jwt.verify(token, this.getRefreshSecret(), {
                issuer: ISSUER,
                audience: AUDIENCE,
                algorithms: ["HS256"]
            });
        } catch (err) {
            if (process.env.JWT_REFRESH_SECRET_PREVIOUS) {
                try {
                    decoded = jwt.verify(token, process.env.JWT_REFRESH_SECRET_PREVIOUS, {
                        issuer: ISSUER,
                        audience: AUDIENCE,
                        algorithms: ["HS256"]
                    });
                } catch {
                    throw err;
                }
            } else {
                throw err;
            }
        }

        if (decoded.type !== "refresh") {
            const err = new Error("Invalid token type: expected refresh token");
            err.name = "JsonWebTokenError";
            throw err;
        }
        return decoded;
    };

    sign = (payload) => {
        return this.signAccessToken(payload);
    };

    verify = (token) => {
        return this.verifyAccessToken(token);
    };
}

module.exports = new JWTService();
