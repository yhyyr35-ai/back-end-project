# Freelance Platform — Backend REST API (Academic Submission)

Comprehensive, production-grade backend REST API architecture for a Freelance Platform, built with Node.js, Express 5, and MongoDB / Mongoose 9. 

This repository contains the complete, officially accepted, and frozen MVP implementation covering **Modules 1 through 4**, backed by an automated test suite of **173 tests (100% pass rate, 0 failures)**.

---

## 📋 Table of Contents

- [Overview & Architecture](#-overview--architecture)
- [Implemented Modules (MVP Scope)](#-implemented-modules-mvp-scope)
- [Role-Based Access Control (RBAC)](#-role-based-access-control-rbac)
- [Technology Stack & Prerequisites](#-technology-stack--prerequisites)
- [Installation & Quick Start](#-installation--quick-start)
- [Environment Configuration](#-environment-configuration)
- [Database Migrations & Startup Gates](#-database-migrations--startup-gates)
- [Administrator Bootstrap](#-administrator-bootstrap)
- [Running the Application](#-running-the-application)
- [Automated Testing](#-automated-testing)
- [API Endpoints Reference](#-api-endpoints-reference)
- [End-to-End API Demonstration Workflow](#-end-to-end-api-demonstration-workflow)
- [Postman Collection](#-postman-collection)
- [Project Scope & Deferred Features](#-project-scope--deferred-features)

---

## 🏛 Overview & Architecture

The application is structured following clean MVC layered architecture principles, separation of concerns, and robust defensive security practices:

```text
src/
├── app.js                   # Express application setup, security middleware & route mounting
├── controllers/             # Class-based singleton controllers handling HTTP request/response
├── middlewares/             # Express middlewares (auth, RBAC, Zod validation, rate limiters, error handler)
├── models/                  # Mongoose models with strict schemas, indexes, and custom plugins
├── plugins/                 # Reusable Mongoose schema plugins (e.g. bounded pagination)
├── routes/                  # Express route definitions grouped by domain module
├── scripts/                 # Standalone maintenance scripts (migrate.js, createAdmin.js, seed.js)
├── services/                # Domain business logic, atomic multi-document transactions & locks
├── tests/                   # Node.js native test suites (unit, validation, integration, concurrency)
├── utils/                   # Shared utilities (cryptoService, hashService, connectDb, env, jwt)
└── validation/              # Zod validation schemas enforcing strict boundary validation
```

---

## 📦 Implemented Modules (MVP Scope)

1. **Module 1: Authentication & User Management**
   - Cryptographically secure dual-token authentication (Access Token: 15m, Refresh Token: 7d).
   - Opaque refresh token rotation with deterministic lineage walk, ancestor replay detection, and automatic family revocation.
   - Bcrypt password hashing (cost factor 12) with 72 UTF-8 byte boundary defense and constant-time dummy timing equalization for non-existent users.
   - Account lockout defense (5 consecutive failed attempts, exponential backoff).
   - Single-session logout, global `logout-all`, and concurrent session capping (maximum 10 active sessions).
   - Engineer profile initialization, profile editing, and Admin-governed verification workflow (`unverified` $\rightarrow$ `pending` $\rightarrow$ `verified` / `rejected`).
   - User administration (role modification, soft deletion with GDPR-compliant anonymization, Last Active Admin protection).

2. **Module 2: Projects Management**
   - Multi-status project lifecycle (`draft` $\rightarrow$ `open` $\rightarrow$ `in_progress` $\rightarrow$ `completed` / `cancelled`).
   - Budget constraints (fixed or hourly, minimum \$5, maximum \$1,000,000, multi-currency support: USD, EUR, GBP, CAD, AUD, SAR, AED).
   - Financial term immutability once published to protect pending bids.
   - Safe public search, skill filtering, category filtering, and bounded cursor-free pagination (maximum 100 items per page).
   - Admin moderation with audit logging (`project.moderated`).

3. **Module 3: Proposals & Offers**
   - Verified Engineer proposal submission with real-time counter management (`proposalsCount`).
   - Underflow prevention and strict self-bidding restrictions.
   - Granular proposal editing while pending and voluntary proposal withdrawal mechanics.
   - Atomic proposal acceptance defense: awarded inside a MongoDB transaction that awards the project, marks the winning proposal `accepted`, marks all competing proposals `rejected`, and atomically spawns the contract.
   - Concurrency barrier protections against race conditions (concurrent acceptances, concurrent withdrawals, concurrent account suspensions or verification revocations).

4. **Module 4: Contracts & Completion MVP**
   - Atomic contract creation inside the proposal acceptance transaction with immutable scope snapshots.
   - Database-level unique constraints preventing duplicate contracts on the same project or proposal.
   - Deliverable submission with external URL validation, transitioning the contract to `completed_requested`.
   - Structured client revision cycles (`request-revision` $\rightarrow$ `in_revision`) with mandatory feedback and version counters.
   - Atomic completion confirmation: transitions both the Contract and the Project to `completed` within a single MongoDB transaction and stamps completion timestamps.

---

## 👥 Role-Based Access Control (RBAC)

The platform enforces four explicit authorization roles:

| Role | Description & Privileges |
| :--- | :--- |
| **Guest** | Unauthenticated public visitor. Can discover open projects and health endpoints. |
| **Client** | Can create and manage projects, review received proposals, accept proposals, request revisions, and confirm contract completion. |
| **Engineer** | Can maintain profile, submit verification requests, submit proposals on open projects (once verified), and submit contract deliverables. |
| **Admin** | Full system governance. Can review engineer verification requests, moderate projects, manage user roles/statuses, and inspect system audit logs. |

---

## 🛠 Technology Stack & Prerequisites

- **Runtime**: Node.js **v18.x**, **v20.x**, or **v22.x+** (Verified on Node v24.14.1)
- **Package Manager**: npm **v9.x+** (Verified on npm 11.11.0)
- **Framework**: Express 5 (`express@^5.2.1`)
- **Database**: MongoDB **v6.x+** or **v7.x+** (Verified on MongoDB 9.0)
- **ODM**: Mongoose 9 (`mongoose@^9.11.0`)
- **Validation**: Zod (`zod@^3.24.2`)
- **Security**: Helmet, CORS, bcryptjs, jsonwebtoken, express-rate-limit

> [!IMPORTANT]
> **MongoDB Replica Set Requirement:**  
> MongoDB multi-document transactions (used for atomic proposal acceptance, contract creation, and completion sign-off) require MongoDB to be initialized as a **Replica Set** (`rs0`). Standalone MongoDB instances without a replica set will fail transaction operations.

---

## 🚀 Installation & Quick Start

### 1. Clone the repository

```bash
git clone https://github.com/<your-username>/freelance-platform-backend.git
cd freelance-platform-backend
```

### 2. Install dependencies

```bash
npm ci
```
*(or `npm install`)*

### 3. Configure environment variables

Copy the example environment template:

```bash
# On Linux / macOS:
cp .env.example .env

# On Windows:
copy .env.example .env
```

Open `.env` in your text editor and ensure the database connection string and secret keys are configured.

---

## ⚙️ Environment Variables

The table below outlines all supported configuration variables. All variables are validated at startup using Zod in `src/utils/env.js`:

| Variable | Required | Default | Description |
| :--- | :---: | :---: | :--- |
| `NODE_ENV` | No | `development` | Environment mode (`development`, `production`, `test`). |
| `PORT` | No | `5000` | HTTP server listening port. |
| `CLIENT_URL` | No | `http://localhost:3000` | Allowed CORS origin (In production, only this origin is permitted). |
| `MONGODB_URL` | **Yes** | — | MongoDB connection string (e.g. `mongodb://localhost:27017/freelance_platform_db`). |
| `MONGODB_MIGRATION_URL` | No | — | Optional separate administrative database URL used by migration scripts. |
| `JWT_ACCESS_SECRET` | **Yes** | — | Secret key for signing access tokens ($\ge 32$ characters in production). |
| `JWT_REFRESH_SECRET` | **Yes** | — | Secret key for refresh tokens ($\ge 32$ characters and distinct from access secret). |
| `JWT_ACCESS_EXPIRY` | No | `15m` | Lifetime of access tokens (e.g. `15m`). |
| `JWT_REFRESH_EXPIRY` | No | `7d` | Lifetime of refresh tokens (e.g. `7d`). |
| `JWT_ACCESS_SECRET_PREVIOUS` | No | — | Optional key for zero-downtime access token secret rotation. |
| `JWT_REFRESH_SECRET_PREVIOUS` | No | — | Optional key for zero-downtime refresh token secret rotation. |
| `AUDIT_RETENTION_DAYS` | No | `180` | Days to retain immutable audit logs in MongoDB. |
| `ADMIN_EMAIL` | No | `admin@freelance.platform` | Default email for `npm run create:admin`. |
| `ADMIN_PASSWORD` | No | `Admin12345` | Default password for `npm run create:admin`. |
| `ADMIN_NAME` | No | `System Administrator` | Default display name for `npm run create:admin`. |
| `MONGOD_PATH` | No | — | Optional explicit path to `mongod` binary for automated test runner. |

---

## 🗄 Database Migrations & Startup Gates

### 1. Initializing Local MongoDB Replica Set
If you are running a local MongoDB instance for development, ensure it is configured as a replica set:

```bash
# Start mongod with a replica set name:
mongod --dbpath /path/to/data --replSet rs0

# In a separate terminal or mongo shell (mongosh), initiate the set once:
mongosh --eval "rs.initiate()"
```

### 2. Execute Production Migrations
Before booting the server, you **must** run the migration script:

```bash
npm run migrate
```

What `npm run migrate` performs:
1. Synchronizes all database indexes across models (`User`, `EngineerProfile`, `Project`, `Proposal`, `Contract`, `AuditLog`, `GovernanceLock`, `OperationRecord`, `RefreshSession`).
2. Creates unique compound constraints (e.g. `{ projectId: 1 }` and `{ proposalId: 1 }` on `Contract`).
3. Initializes the singleton `admin_governance` lock document.
4. Stamps the schema migration catalog in `SchemaMigration`:
   - `auth_user_module`: `4.2.0`
   - `projects_module`: `1.0.0`
   - `proposals_module`: `1.0.0`
   - `contracts_module`: `1.0.0`

### 3. Startup Readiness Gates
When `npm start` executes, `src/utils/connectDb.js` enforces five automated startup gates:
- **Gate 1:** Database connectivity and replica set topology verification (production requires a replica set).
- **Gate 2:** Schema version verification. Fails startup immediately if `contracts_module` version `1.0.0` is missing or unapplied.
- **Gate 3:** Governance lock singleton presence check.
- **Gate 4:** Cryptographic key derivation and table initialization check.
- **Gate 5:** Dummy bcrypt timing self-test.

---

## 🔑 Administrator Bootstrap

To create or update the initial platform administrator:

```bash
npm run create:admin
```

- If `ADMIN_EMAIL` does not exist, the script creates a new user with `role: "Admin"`, `status: "active"`, and hashed credentials.
- If the user already exists, it promotes their role to `Admin`, invalidates prior active sessions, and refreshes the password.
- You can override credentials via environment variables:
  ```bash
  ADMIN_EMAIL="myadmin@university.edu" ADMIN_PASSWORD="SecurePassword2026" npm run create:admin
  ```

---

## 💻 Running the Application

### Production Mode
```bash
npm start
```
Starts the server at `http://localhost:5000` (or `PORT`).

### Development Mode (with hot reload)
```bash
npm run watch
```

---

## 🧪 Automated Testing

The project uses the Node.js native test runner (`node:test`) and includes a portable integration test harness (`src/tests/run_all_tests.js`) that automatically spawns an ephemeral MongoDB replica set on port 27018:

```bash
# Run unit & validation schema tests (fast, no DB required):
npm test

# Run the complete integration test suite (Modules 1–4, 173 tests):
npm run test:full

# Run Module 3 proposal integration tests (37 tests):
npm run test:proposal

# Run Module 4 contract integration tests (16 tests):
npm run test:contract
```

### Test Runner Portability
The test runner automatically locates the `mongod` binary via:
1. `MONGOD_PATH` environment variable (if specified).
2. System `PATH` (`mongod` / `mongod.exe`).
3. Standard default installation paths on Windows fallback.

---

## 📡 API Endpoints Reference

All endpoints are versioned under `/api/v1`.

### 1. Authentication & User Management (`/api/v1/auth`, `/api/v1/users`)
- `POST /api/v1/auth/register` — Register a Client or Engineer (Requires `operationId` UUIDv4).
- `POST /api/v1/auth/login` — Authenticate and receive access & refresh tokens.
- `POST /api/v1/auth/refresh` — Rotate refresh token using opaque family chain.
- `POST /api/v1/auth/logout` — Revoke single refresh session.
- `POST /api/v1/auth/logout-all` — Revoke all active user sessions and bump `tokenVersion`.
- `PATCH /api/v1/auth/change-password` — Change password, re-encrypt hash, and invalidate old sessions.
- `GET /api/v1/auth/me` — Retrieve current authenticated user profile.
- `GET /api/v1/users/me` — Retrieve account settings.
- `PATCH /api/v1/users/me` — Update personal profile details.
- `DELETE /api/v1/users/me` — Soft delete account with GDPR anonymization.
- `PATCH /api/v1/users/:id/role` — *(Admin only)* Change user role with profile archival.
- `PATCH /api/v1/users/:id/status` — *(Admin only)* Suspend or activate user account.

### 2. Engineer Profiles & Verification (`/api/v1/engineers`)
- `GET /api/v1/engineers/me` — *(Engineer)* Retrieve own engineering profile.
- `PATCH /api/v1/engineers/me` — *(Engineer)* Update engineering bio, skills, hourly rate.
- `POST /api/v1/engineers/me/verification` — *(Engineer)* Submit verification request to Admin.
- `GET /api/v1/engineers/:id` — Public view of engineer profile.
- `PATCH /api/v1/engineers/:id/verification` — *(Admin only)* Review verification (`verified` / `rejected`).

### 3. Projects Management (`/api/v1/projects`)
- `GET /api/v1/projects` — Public discovery of open projects (with filter, search, pagination).
- `GET /api/v1/projects/my` — *(Client)* Retrieve projects created by authenticated client.
- `GET /api/v1/projects/:id` — Retrieve project details by ID.
- `POST /api/v1/projects` — *(Client)* Create a new project (`draft` or `open`).
- `PATCH /api/v1/projects/:id` — *(Client)* Update project details (in `draft` or `open`).
- `POST /api/v1/projects/:id/publish` — *(Client)* Transition project from `draft` to `open`.
- `POST /api/v1/projects/:id/cancel` — *(Client / Admin)* Cancel project with mandatory reason.
- `DELETE /api/v1/projects/:id` — *(Client / Admin)* Delete draft project.
- `PATCH /api/v1/projects/:id/moderate` — *(Admin only)* Moderate project content.

### 4. Proposals & Bidding (`/api/v1/projects/:projectId/proposals`, `/api/v1/proposals`)
- `POST /api/v1/projects/:projectId/proposals` — *(Verified Engineer)* Submit proposal to an open project.
- `GET /api/v1/projects/:projectId/proposals` — *(Client)* View all proposals submitted to own project.
- `GET /api/v1/proposals/my` — *(Engineer)* View all proposals authored by authenticated engineer.
- `GET /api/v1/proposals/:id` — Retrieve proposal details (Author, Project Owner, Admin).
- `PATCH /api/v1/proposals/:id` — *(Engineer)* Edit pending proposal terms.
- `POST /api/v1/proposals/:id/withdraw` — *(Engineer)* Voluntarily withdraw pending proposal.
- `POST /api/v1/proposals/:id/reject` — *(Client)* Reject proposal with optional feedback.
- `POST /api/v1/proposals/:id/accept` — *(Client)* Atomically accept proposal, award project, reject competing proposals, and create contract.

### 5. Contracts & Completion (`/api/v1/contracts`)
- `GET /api/v1/contracts/my` — *(Client / Engineer)* View paginated list of own contracts.
- `GET /api/v1/contracts/:id` — *(Participant / Admin)* View contract details and immutable scope snapshot.
- `POST /api/v1/contracts/:id/deliverables` — *(Assigned Engineer)* Submit deliverables (notes, attachment URLs), advancing status to `completed_requested`.
- `POST /api/v1/contracts/:id/request-revision` — *(Client)* Request revisions with feedback, moving contract to `in_revision`.
- `POST /api/v1/contracts/:id/confirm-completion` — *(Client)* Confirm deliverable approval, atomically marking both Contract and Project as `completed`.

---

## 🎬 End-to-End API Demonstration Workflow

The standard 12-step demonstration walkthrough can be executed via curl or the provided Postman collection:

| Step # | Action | HTTP Method & Route | Role | Key Request Body Fields | Expected Response |
| :---: | :--- | :--- | :--- | :--- | :--- |
| **1** | Register Client | `POST /api/v1/auth/register` | Guest | `name`, `email`, `password`, `role: "Client"`, `operationId` (UUID) | `201 Created` with `accessToken` |
| **2** | Register Engineer | `POST /api/v1/auth/register` | Guest | `name`, `email`, `password`, `role: "Engineer"`, `operationId` (UUID) | `201 Created` with `accessToken` |
| **3** | Admin Login | `POST /api/v1/auth/login` | Guest | `email: "admin@freelance.platform"`, `password: "Admin12345"` | `200 OK` with Admin `accessToken` |
| **4** | Verify Engineer | `PATCH /api/v1/engineers/:id/verification` | Admin | `status: "verified"` | `200 OK`, `verificationStatus: "verified"` |
| **5** | Create Open Project | `POST /api/v1/projects` | Client | `title`, `description`, `category`, `skills`, `budget`, `status: "open"` | `201 Created`, `status: "open"` |
| **6** | Submit Proposal | `POST /api/v1/projects/:projectId/proposals` | Engineer | `price`, `estimatedDays`, `coverLetter`, `attachmentUrls` | `201 Created`, `status: "pending"` |
| **7** | Accept Proposal | `POST /api/v1/proposals/:id/accept` | Client | `{}` | `200 OK`, Contract created (`status: "active"`) |
| **8** | Verify Contract | `GET /api/v1/contracts/:id` | Client/Eng | None | `200 OK`, returns scope snapshot |
| **9** | Submit Deliverable v1 | `POST /api/v1/contracts/:id/deliverables` | Engineer | `notes`, `attachmentUrls` | `200 OK`, `status: "completed_requested"` (v1) |
| **10** | Request Revision | `POST /api/v1/contracts/:id/request-revision` | Client | `feedback` | `200 OK`, `status: "in_revision"` |
| **11** | Resubmit Deliverable v2 | `POST /api/v1/contracts/:id/deliverables` | Engineer | `notes`, `attachmentUrls` | `200 OK`, `status: "completed_requested"` (v2) |
| **12** | Confirm Completion | `POST /api/v1/contracts/:id/confirm-completion` | Client | `{}` | `200 OK`, Contract & Project `completed` |

---

## 📬 Postman Collection

A ready-to-run Postman collection is included at the root of the repository:

📄 **`Freelance_Platform_API.postman_collection.json`**

### Features:
- Fully automated token extraction (extracts `client_token`, `engineer_token`, `admin_token` into collection variables upon registration/login).
- Automated resource ID linking (captures `engineer_id`, `project_id`, `proposal_id`, and `contract_id` seamlessly across subsequent requests).
- Pre-configured dynamic `operationId` generation using `{{$guid}}`.
- Built-in assertion test scripts verifying status codes and terminal state transitions.

To run:
1. Open Postman $\rightarrow$ Click **Import** $\rightarrow$ Select `Freelance_Platform_API.postman_collection.json`.
2. Ensure the backend server is running (`npm start` or `npm run watch`).
3. Execute the requests sequentially from Folder `01` through `05`.

---

## 🎯 Project Scope & Deferred Features

To maintain high architectural integrity and submit a focused, defect-free MVP within the deadline, platform scope was clearly delineated:

### ✅ Implemented in Current MVP:
- Full dual-token JWT authentication with rotation and lineage replay security.
- Role-based authorization across Guest, Client, Engineer, and Admin.
- Complete Engineer profile management with administrative verification.
- Complete Project lifecycle (creation, editing, publishing, search, filtering, moderation, cancellation).
- Proposal bidding, editing, withdrawal, rejection, and atomic acceptance with concurrency locks.
- Contract creation inside proposal acceptance transactions with immutable scope snapshots.
- Single deliverable submission, client revision requests, resubmissions, and completion confirmation.
- Startup readiness gates and migration versioning.

### ⏳ Deferred from Current MVP (Future Enhancements):
- **Payment & Escrow Systems**: No real financial gateway integration, credit card processing, or financial penalty mechanisms.
- **Milestone Payout Schedules**: Initial version focuses on contract-level single deliverable completion rather than fractional milestones.
- **Direct Hire & Private Invitations**: Project discovery remains public and proposal-driven.
- **Real-Time Communication**: WebSocket / Socket.IO live chat is deferred.
- **Dispute Resolution UI**: If a dispute is raised, manual admin review is supported via database records, but automated arbitration algorithms are deferred.
- **User Reviews & Ratings**: Post-completion rating and testimonial systems are scheduled for Module 5.

---

## 📜 Academic Integrity & License

This project was developed as an academic backend capstone demonstration. All code is original and adheres to strict software engineering standards, error handling, input validation, and defensive concurrency practices.

**License:** ISC
