const http = require("node:http");
const app = require("../app");

class HttpTestClient {
    constructor() {
        this.server = null;
        this.baseUrl = "";
        this.port = null;
    }

    async start() {
        if (this.server) return this.baseUrl;
        this.server = http.createServer(app);
        await new Promise((resolve, reject) => {
            this.server.listen(0, "127.0.0.1", () => {
                const addr = this.server.address();
                this.port = addr.port;
                this.baseUrl = `http://127.0.0.1:${this.port}/api/v1`;
                resolve();
            });
            this.server.on("error", reject);
        });
        return this.baseUrl;
    }

    async stop() {
        if (!this.server) return;
        await new Promise((resolve) => {
            this.server.close(() => {
                this.server = null;
                this.baseUrl = "";
                this.port = null;
                resolve();
            });
        });
    }

    async request(subPath, options = {}) {
        if (!this.baseUrl) {
            await this.start();
        }
        const url = subPath.startsWith("http")
            ? subPath
            : `${this.baseUrl}${subPath.startsWith("/") ? subPath : `/${subPath}`}`;

        const headers = { ...(options.headers || {}) };

        // Auto-serialize JSON if body is a plain object
        let body = options.body;
        if (body && typeof body === "object" && !(body instanceof Buffer) && !(body instanceof Uint8Array)) {
            if (!headers["Content-Type"] && !headers["content-type"]) {
                headers["Content-Type"] = "application/json";
            }
            body = JSON.stringify(body);
        }

        if (options.token) {
            headers["Authorization"] = `Bearer ${options.token}`;
        }

        const fetchOptions = {
            method: options.method || "GET",
            headers,
            body
        };

        const res = await fetch(url, fetchOptions);

        let parsedJson = null;
        const contentType = res.headers.get("content-type") || "";
        if (contentType.includes("application/json")) {
            try {
                parsedJson = await res.json();
            } catch {
                parsedJson = null;
            }
        } else {
            parsedJson = await res.text();
        }

        return {
            status: res.status,
            headers: res.headers,
            body: parsedJson,
            ok: res.ok
        };
    }

    async get(path, options = {}) {
        return this.request(path, { ...options, method: "GET" });
    }

    async post(path, body, options = {}) {
        return this.request(path, { ...options, method: "POST", body });
    }

    async patch(path, body, options = {}) {
        return this.request(path, { ...options, method: "PATCH", body });
    }

    async delete(path, options = {}) {
        return this.request(path, { ...options, method: "DELETE" });
    }
}

module.exports = {
    HttpTestClient
};
