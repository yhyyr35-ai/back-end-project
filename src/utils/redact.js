function redactSensitiveFields(obj, depth = 0) {
    if (!obj || typeof obj !== "object" || depth > 8) {
        if (typeof obj === "string" && obj.startsWith("frt1.")) {
            return "[REDACTED_REFRESH_TOKEN]";
        }
        return obj;
    }

    if (Array.isArray(obj)) {
        return obj.map((item) => redactSensitiveFields(item, depth + 1));
    }

    const redacted = {};
    const sensitiveKeyRegex = /^(password|currentpassword|newpassword|refreshtoken|accesstoken|authorization|cookie|secret|jwt)$/i;

    for (const [key, value] of Object.entries(obj)) {
        if (sensitiveKeyRegex.test(key)) {
            redacted[key] = "[REDACTED]";
        } else if (typeof value === "string" && value.startsWith("frt1.")) {
            redacted[key] = "[REDACTED_REFRESH_TOKEN]";
        } else if (typeof value === "object" && value !== null) {
            redacted[key] = redactSensitiveFields(value, depth + 1);
        } else {
            redacted[key] = value;
        }
    }

    return redacted;
}

module.exports = {
    redactSensitiveFields
};

