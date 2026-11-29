const { describe, it } = require("node:test");
const assert = require("node:assert");
const crypto = require("node:crypto");

process.env.JWT_ACCESS_SECRET = "dev_jwt_access_secret_freelance_platform_2026_secure";
process.env.JWT_REFRESH_SECRET = "dev_jwt_refresh_secret_freelance_platform_2026_secure";

const cryptoService = require("../utils/cryptoService");
const { newPasswordSchema, authPasswordSchema } = require("../validation/auth.validate");
const { redactSensitiveFields } = require("../utils/redact");

describe("1. Password Policy & 72 UTF-8 Byte Limit Tests", () => {
    it("accepts valid ASCII password within 8-72 byte limit with uppercase and digit", () => {
        const valid = "ValidPass1";
        assert.doesNotThrow(() => newPasswordSchema.parse(valid));
    });

    it("accepts 72-byte ASCII password", () => {
        const pass72 = "A1" + "a".repeat(70);
        assert.strictEqual(Buffer.byteLength(pass72, "utf8"), 72);
        assert.doesNotThrow(() => newPasswordSchema.parse(pass72));
    });

    it("rejects 73-byte ASCII password", () => {
        const pass73 = "A1" + "a".repeat(71);
        assert.strictEqual(Buffer.byteLength(pass73, "utf8"), 73);
        assert.throws(() => newPasswordSchema.parse(pass73), /72 UTF-8 bytes/);
    });

    it("correctly measures multibyte characters by UTF-8 byte length (Arabic characters)", () => {
        const arabicPass = "كلمةمرورقويةجدا1A";
        assert.strictEqual(arabicPass.length, 17); // 17 JS chars
        assert.strictEqual(Buffer.byteLength(arabicPass, "utf8"), 32); // 32 UTF-8 bytes
        assert.doesNotThrow(() => newPasswordSchema.parse(arabicPass));
    });

    it("rejects multibyte password exceeding 72 UTF-8 bytes even if JS char count < 72", () => {
        // 36 Arabic characters (72 bytes) + "1A" (2 bytes) + "س" (2 bytes) = 76 bytes
        // JS character length is 39 (which is < 72), but UTF-8 byte length is 76 (which is > 72).
        const arabicLong = "كلمةمرورطويلةللغايةمستخدمةللاختبار1Aسس";
        assert.ok(arabicLong.length < 72, "JS length should be less than 72");
        assert.ok(Buffer.byteLength(arabicLong, "utf8") > 72, "Byte length must exceed 72");
        assert.throws(() => newPasswordSchema.parse(arabicLong), /72 UTF-8 bytes/);
    });

    it("rejects password shorter than 8 characters", () => {
        assert.throws(() => newPasswordSchema.parse("A1abc"), /at least 8 characters/);
    });

    it("rejects password missing uppercase letter", () => {
        assert.throws(() => newPasswordSchema.parse("lowercase1"), /uppercase letter/);
    });

    it("rejects password missing digit", () => {
        assert.throws(() => newPasswordSchema.parse("NoDigitsHere"), /digit/);
    });

    it("does NOT require special character (locked rule)", () => {
        const noSpecial = "Password123";
        assert.doesNotThrow(() => newPasswordSchema.parse(noSpecial));
    });

    it("login password schema enforces byte limit without complexity checks", () => {
        const simpleLoginPass = "simplepassword";
        assert.doesNotThrow(() => authPasswordSchema.parse(simpleLoginPass));
        const longLoginPass = "a".repeat(73);
        assert.throws(() => authPasswordSchema.parse(longLoginPass), /72 UTF-8 bytes/);
    });
});

describe("2. Cryptographic Protocol & Lineage Walk Tests", () => {
    it("derives fixed 16-hex kid and 32-byte chainKey from refresh secret", () => {
        assert.ok(cryptoService.activeRefreshKid);
        assert.strictEqual(cryptoService.activeRefreshKid.length, 16);
        const chainKey = cryptoService.REFRESH_KEY_TABLE.get(cryptoService.activeRefreshKid);
        assert.ok(chainKey);
        assert.strictEqual(chainKey.length, 32);
    });

    it("safely parses valid refresh token format and bounds generation", () => {
        const sid = "507f1f77bcf86cd799439011";
        const g = 10;
        const s = crypto.randomBytes(32).toString("base64url"); // exactly 32 bytes, 43 chars
        const token = `frt1.${sid}.${g}.${s}`;
        const parsed = cryptoService.parseRefreshToken(token);
        assert.ok(parsed);
        assert.strictEqual(parsed.sid, sid);
        assert.strictEqual(parsed.g, 10);
        assert.strictEqual(parsed.s, s);
        assert.strictEqual(parsed.h, cryptoService.sha256Hex(s));
    });

    it("rejects malformed refresh tokens", () => {
        assert.strictEqual(cryptoService.parseRefreshToken("invalid-token"), null);
        assert.strictEqual(cryptoService.parseRefreshToken("frt1.badid.0.secret"), null);
        assert.strictEqual(cryptoService.parseRefreshToken("frt1.507f1f77bcf86cd799439011.1345.short"), null); // g > 1344
    });

    it("computes deterministic successor and validates forward lineage walk", () => {
        const sid = "507f1f77bcf86cd799439011";
        const kid = cryptoService.activeRefreshKid;

        // Generate root secret s0
        const { s0 } = cryptoService.generateRootSecret();
        const s1 = cryptoService.computeNextSecret(kid, sid, 1, s0);
        const s2 = cryptoService.computeNextSecret(kid, sid, 2, s1);
        const s3 = cryptoService.computeNextSecret(kid, sid, 3, s2);

        // Current server state is generation 3 with currentSecretHash = sha256(s3)
        const currentSecretHash = cryptoService.sha256Hex(s3);

        // Lineage walk from generation 0 -> generation 3
        let cursor = s0;
        for (let j = 1; j <= 3; j++) {
            cursor = cryptoService.computeNextSecret(kid, sid, j, cursor);
        }
        const walkedHash = cryptoService.sha256Hex(cursor);

        assert.strictEqual(walkedHash, currentSecretHash);
        assert.ok(cryptoService.safeTimingEqualHex(walkedHash, currentSecretHash));
    });

    it("forward lineage walk fails when an unauthenticated fake secret is presented", () => {
        const sid = "507f1f77bcf86cd799439011";
        const kid = cryptoService.activeRefreshKid;

        const { s0 } = cryptoService.generateRootSecret();
        const s1 = cryptoService.computeNextSecret(kid, sid, 1, s0);
        const currentSecretHash = cryptoService.sha256Hex(s1);

        // Attacker submits random fake secret at generation 0
        const fakeS0 = crypto.randomBytes(32).toString("base64url");
        let cursor = fakeS0;
        for (let j = 1; j <= 1; j++) {
            cursor = cryptoService.computeNextSecret(kid, sid, j, cursor);
        }
        const walkedHash = cryptoService.sha256Hex(cursor);

        assert.strictEqual(cryptoService.safeTimingEqualHex(walkedHash, currentSecretHash), false);
    });

    it("constant-time hex comparison is timing-safe and validates length", () => {
        const h1 = cryptoService.sha256Hex("test1");
        const h2 = cryptoService.sha256Hex("test1");
        const h3 = cryptoService.sha256Hex("test2");

        assert.strictEqual(cryptoService.safeTimingEqualHex(h1, h2), true);
        assert.strictEqual(cryptoService.safeTimingEqualHex(h1, h3), false);
        assert.strictEqual(cryptoService.safeTimingEqualHex("short", "short"), false);
        assert.strictEqual(cryptoService.safeTimingEqualHex(null, undefined), false);
    });

    it("keyed operation fingerprint verifies identical payload and rejects tampered payload or password", () => {
        const payload = { email: "test@example.com", name: "Test User", role: "Client" };
        const opId = "123e4567-e89b-12d3-a456-426614174000";
        const password = "Password123";

        const canonical = cryptoService.canonicalJson(payload) + "\0" + opId.toLowerCase() + "\0" + password;
        const fingerprint = cryptoService.computeOpFingerprint(cryptoService.activeOpKey, canonical);

        assert.strictEqual(fingerprint.length, 64);
        assert.ok(cryptoService.verifyOpFingerprint(fingerprint, canonical));

        // Different password
        const tamperedPassword = cryptoService.canonicalJson(payload) + "\0" + opId.toLowerCase() + "\0" + "DifferentPass1";
        assert.strictEqual(cryptoService.verifyOpFingerprint(fingerprint, tamperedPassword), false);

        // Different name
        const tamperedName = cryptoService.canonicalJson({ ...payload, name: "Other" }) + "\0" + opId.toLowerCase() + "\0" + password;
        assert.strictEqual(cryptoService.verifyOpFingerprint(fingerprint, tamperedName), false);
    });
});

describe("3. Sensitive Data Redaction Tests", () => {
    it("redacts sensitive fields recursively", () => {
        const data = {
            email: "user@example.com",
            password: "SecretPassword1",
            currentPassword: "OldPassword1",
            newPassword: "NewPassword2",
            refreshToken: "frt1.507f1f77bcf86cd799439011.0.s0secret",
            accessToken: "eyJhbGciOi...",
            nested: {
                secret: "supersecret",
                other: "safe"
            }
        };

        const sanitized = redactSensitiveFields(data);
        assert.strictEqual(sanitized.email, "user@example.com");
        assert.strictEqual(sanitized.password, "[REDACTED]");
        assert.strictEqual(sanitized.currentPassword, "[REDACTED]");
        assert.strictEqual(sanitized.newPassword, "[REDACTED]");
        assert.strictEqual(sanitized.refreshToken, "[REDACTED]");
        assert.strictEqual(sanitized.accessToken, "[REDACTED]");
        assert.strictEqual(sanitized.nested.secret, "[REDACTED]");
        assert.strictEqual(sanitized.nested.other, "safe");
    });
});
