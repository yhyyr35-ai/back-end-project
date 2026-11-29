const crypto = require("node:crypto");

// Fixed constant dummy hash for timing equalization on non-existent users (cost 12)
const DUMMY_BCRYPT_HASH = "$2a$12$CwTycUXWue0Thq9StjUM0uJ02V4v6L5x6P6m1V2b3c4d5e6f7g8h9";

function sha256Hex(str) {
    return crypto.createHash("sha256").update(str, "utf8").digest("hex");
}

function deriveRefreshKeyMaterial(rawSecret) {
    if (!rawSecret) return null;
    const chainKey = Buffer.from(
        crypto.hkdfSync("sha256", rawSecret, Buffer.alloc(0), "frp-refresh-chain-v1", 32)
    );
    const kid = Buffer.from(
        crypto.hkdfSync("sha256", rawSecret, Buffer.alloc(0), "frp-refresh-kid-v1", 8)
    ).toString("hex");
    return { kid, chainKey };
}

function deriveOpFingerprintKey(rawSecret) {
    if (!rawSecret) return null;
    return Buffer.from(
        crypto.hkdfSync("sha256", rawSecret, Buffer.alloc(0), "frp-operation-fingerprint-v1", 32)
    );
}

class CryptoService {
    constructor() {
        this.REFRESH_KEY_TABLE = new Map();
        this.activeRefreshKid = null;
        this.activeOpKey = null;
        this.previousOpKey = null;
        this.DUMMY_BCRYPT_HASH = DUMMY_BCRYPT_HASH;
        this.initKeys();
    }

    initKeys() {
        this.REFRESH_KEY_TABLE.clear();

        const activeSecret = process.env.JWT_REFRESH_SECRET;
        if (activeSecret) {
            const activeRefresh = deriveRefreshKeyMaterial(activeSecret);
            if (activeRefresh) {
                this.REFRESH_KEY_TABLE.set(activeRefresh.kid, activeRefresh.chainKey);
                this.activeRefreshKid = activeRefresh.kid;
            }
        }

        const prevRefreshSecret = process.env.JWT_REFRESH_SECRET_PREVIOUS;
        if (prevRefreshSecret) {
            const prevRefresh = deriveRefreshKeyMaterial(prevRefreshSecret);
            if (prevRefresh) {
                this.REFRESH_KEY_TABLE.set(prevRefresh.kid, prevRefresh.chainKey);
            }
        }

        const accessSecret = process.env.JWT_ACCESS_SECRET;
        if (accessSecret) {
            this.activeOpKey = deriveOpFingerprintKey(accessSecret);
        }

        const prevAccessSecret = process.env.JWT_ACCESS_SECRET_PREVIOUS;
        if (prevAccessSecret) {
            this.previousOpKey = deriveOpFingerprintKey(prevAccessSecret);
        }
    }

    safeTimingEqualHex(hexA, hexB) {
        if (typeof hexA !== "string" || typeof hexB !== "string") return false;
        if (hexA.length !== 64 || hexB.length !== 64) return false;
        try {
            const bufA = Buffer.from(hexA, "hex");
            const bufB = Buffer.from(hexB, "hex");
            if (bufA.length !== 32 || bufB.length !== 32) return false;
            return crypto.timingSafeEqual(bufA, bufB);
        } catch {
            return false;
        }
    }

    parseRefreshToken(tokenString) {
        if (typeof tokenString !== "string" || tokenString.length < 72 || tokenString.length > 80) {
            return null;
        }
        const match = tokenString.match(/^frt1\.([0-9a-fA-F]{24})\.(0|[1-9][0-9]{0,3})\.([A-Za-z0-9_-]{43})$/);
        if (!match) return null;

        const sid = match[1].toLowerCase();
        const g = Number.parseInt(match[2], 10);
        if (!Number.isSafeInteger(g) || g < 0 || g > 1344) return null;

        const s = match[3];
        const secretBuf = Buffer.from(s, "base64url");
        if (secretBuf.length !== 32) return null;

        const h = sha256Hex(s);
        return { sid, g, s, h };
    }

    computeNextSecret(kid, sid, j, prevSecret) {
        const chainKey = this.REFRESH_KEY_TABLE.get(kid);
        if (!chainKey) {
            throw new Error(`Key identifier ${kid} not available in REFRESH_KEY_TABLE`);
        }
        return crypto
            .createHmac("sha256", chainKey)
            .update(
                Buffer.concat([
                    Buffer.from("frp.refresh.v1", "utf8"),
                    Buffer.from([0x00]),
                    Buffer.from(sid, "utf8"),
                    Buffer.from([0x00]),
                    Buffer.from(String(j), "utf8"),
                    Buffer.from([0x00]),
                    Buffer.from(prevSecret, "utf8")
                ])
            )
            .digest("base64url");
    }

    generateRootSecret() {
        const s0 = crypto.randomBytes(32).toString("base64url");
        const h0 = sha256Hex(s0);
        return { s0, h0 };
    }

    canonicalJson(obj) {
        if (obj === null || typeof obj !== "object") {
            return JSON.stringify(obj);
        }
        if (Array.isArray(obj)) {
            return "[" + obj.map((item) => this.canonicalJson(item)).join(",") + "]";
        }
        const keys = Object.keys(obj).sort();
        const parts = keys.map((key) => JSON.stringify(key) + ":" + this.canonicalJson(obj[key]));
        return "{" + parts.join(",") + "}";
    }

    computeOpFingerprint(keyBuffer, canonicalString) {
        return crypto.createHmac("sha256", keyBuffer).update(canonicalString, "utf8").digest("hex");
    }

    verifyOpFingerprint(storedHex, canonicalString) {
        if (!this.activeOpKey) return false;
        const activeCandidate = this.computeOpFingerprint(this.activeOpKey, canonicalString);
        if (this.safeTimingEqualHex(activeCandidate, storedHex)) return true;

        if (this.previousOpKey) {
            const prevCandidate = this.computeOpFingerprint(this.previousOpKey, canonicalString);
            if (this.safeTimingEqualHex(prevCandidate, storedHex)) return true;
        }
        return false;
    }

    sha256Hex(str) {
        return sha256Hex(str);
    }
}

const cryptoService = new CryptoService();

module.exports = cryptoService;

