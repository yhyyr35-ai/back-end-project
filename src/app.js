require("dotenv").config();
const { validateEnv } = require("./utils/env");

// Validate environment configuration at startup
validateEnv();

const express = require("express");
const app = express();

const cors = require("cors");
const helmet = require("helmet");
const morgan = require("morgan");
const connectDB = require("./utils/connectDb");
const notFound = require("./middlewares/notFound");
const errorMiddleware = require("./middlewares/errorMiddleware");
const { appLimiter } = require("./middlewares/limiter");

const devOrigins = [
    "http://localhost:3000",
    "http://localhost:5173",
    "http://127.0.0.1:3000",
    "http://127.0.0.1:5173"
];

// In production, allow ONLY the explicitly configured CLIENT_URL (never localhost).
// In development, allow CLIENT_URL and standard local development origins.
const allowedOrigins = process.env.NODE_ENV === "production"
    ? (process.env.CLIENT_URL ? [process.env.CLIENT_URL] : [])
    : [process.env.CLIENT_URL, ...devOrigins].filter(Boolean);

const corsOptions = {
    origin: (origin, callback) => {
        // Allow requests with no origin (e.g. mobile apps, curl, server-to-server)
        if (!origin) return callback(null, true);

        if (allowedOrigins.includes(origin)) {
            return callback(null, true);
        }

        return callback(new Error("CORS policy violation: Origin not allowed"));
    },
    credentials: true,
    methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allowedHeaders: ["Content-Type", "Authorization"]
};

app.use(helmet());
app.use(cors(corsOptions));
app.use(express.json({ limit: "100kb" }));

// Logging configuration: Morgan format that NEVER logs request/response bodies
if (process.env.NODE_ENV !== "test") {
    app.use(morgan(":remote-addr - :remote-user [:date[clf]] \":method :url HTTP/:http-version\" :status :res[content-length] \":referrer\" \":user-agent\" :response-time ms"));
}

app.use(appLimiter);

// Versioned API routes
app.use("/api/v1/health", require("./routes/health.routes"));
app.use("/api/v1/auth", require("./routes/auth.routes"));
app.use("/api/v1/users", require("./routes/user.routes"));
app.use("/api/v1/engineers", require("./routes/engineer.routes"));
app.use("/api/v1/projects", require("./routes/project.routes"));
app.use("/api/v1/proposals", require("./routes/proposal.routes"));
app.use("/api/v1/contracts", require("./routes/contract.routes"));

app.use(notFound);
app.use(errorMiddleware);

if (require.main === module) {
    connectDB(app).catch((err) => {
        console.error("FATAL: Failed to initialize application:", err.message);
        process.exit(1);
    });
}

module.exports = app;
