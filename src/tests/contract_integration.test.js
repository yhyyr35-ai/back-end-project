const { describe, it, before, beforeEach, after } = require("node:test");
const assert = require("node:assert");
const mongoose = require("mongoose");
const connectDB = require("../utils/connectDbWithoutApp");
const User = require("../models/User");
const EngineerProfile = require("../models/EngineerProfile");
const { Project } = require("../models/Project");
const { Proposal } = require("../models/Proposal");
const { Contract } = require("../models/Contract");
const AuditLog = require("../models/AuditLog");
const projectService = require("../services/project.service");
const proposalService = require("../services/proposal.service");
const contractService = require("../services/contract.service");
const hashService = require("../utils/hashService");
const SchemaMigration = require("../models/SchemaMigration");
const migrate = require("../scripts/migrate");
const { runStartupReadinessGates } = require("../utils/connectDb");

describe("Module 4 — Contracts & Completion Integration Test Suite", () => {
    let client1, client2, verifiedEng1, verifiedEng2, adminUser;

    before(async () => {
        if (mongoose.connection.readyState === 0) {
            await connectDB();
        }
    });

    after(async () => {
        await mongoose.connection.close();
    });

    beforeEach(async () => {
        // Clean database collections between test runs
        await Contract.deleteMany({});
        await Proposal.deleteMany({});
        await Project.deleteMany({});
        await EngineerProfile.deleteMany({});
        await User.deleteMany({});
        await AuditLog.deleteMany({});

        const hashedPassword = await hashService.hash("StrongPassword123");

        // 1. Create client 1
        const u1 = await User.create({
            name: "Client One",
            email: "client1@test.com",
            password: hashedPassword,
            role: "Client",
            status: "active"
        });
        client1 = { id: u1._id.toString(), role: u1.role };

        // 2. Create client 2
        const u2 = await User.create({
            name: "Client Two",
            email: "client2@test.com",
            password: hashedPassword,
            role: "Client",
            status: "active"
        });
        client2 = { id: u2._id.toString(), role: u2.role };

        // 3. Create verified engineer 1
        const u3 = await User.create({
            name: "Engineer One",
            email: "eng1@test.com",
            password: hashedPassword,
            role: "Engineer",
            status: "active"
        });
        await EngineerProfile.create({
            userId: u3._id,
            bio: "Experienced full-stack developer",
            skills: ["Node.js", "React", "MongoDB"],
            verificationStatus: "verified",
            hourlyRate: 50
        });
        verifiedEng1 = { id: u3._id.toString(), role: u3.role };

        // 4. Create verified engineer 2
        const u4 = await User.create({
            name: "Engineer Two",
            email: "eng2@test.com",
            password: hashedPassword,
            role: "Engineer",
            status: "active"
        });
        await EngineerProfile.create({
            userId: u4._id,
            bio: "DevOps & Cloud Architect",
            skills: ["Docker", "Kubernetes", "AWS"],
            verificationStatus: "verified",
            hourlyRate: 75
        });
        verifiedEng2 = { id: u4._id.toString(), role: u4.role };

        // 5. Create admin user
        const u5 = await User.create({
            name: "Platform Admin",
            email: "admin@test.com",
            password: hashedPassword,
            role: "Admin",
            status: "active"
        });
        adminUser = { id: u5._id.toString(), role: u5.role };
    });

    async function createOpenProject(client, overrides = {}) {
        const payload = {
            title: "Build Custom REST API Backend",
            description: "We require a production-grade Node.js and MongoDB backend with authentication and validation.",
            category: "Web Development",
            skills: ["Node.js", "MongoDB", "Express"],
            budget: { type: "fixed", min: 500, max: 2000, currency: "USD" },
            duration: "1_to_3_months",
            experienceLevel: "intermediate",
            visibility: "public",
            attachmentUrls: ["https://example.com/spec.pdf"],
            ...overrides
        };

        const project = await projectService.createProject(client.id, payload);
        await projectService.publishProject(project._id.toString(), client);
        return await Project.findById(project._id);
    }

    // =============================================================
    // STAGE 1: ATOMIC CONTRACT CREATION & SCOPE SNAPSHOT
    // =============================================================
    describe("1. Atomic Contract Creation & Scope Snapshot", () => {
        it("1. Accepting a proposal creates exactly one active Contract with immutable scope snapshot inside the transaction", async () => {
            const project = await createOpenProject(client1);

            const proposal = await proposalService.submitProposal(
                project._id.toString(),
                {
                    price: 1200,
                    estimatedDays: 14,
                    coverLetter: "I will implement the complete API with thorough integration tests."
                },
                verifiedEng1
            );

            const result = await proposalService.acceptProposal(proposal._id.toString(), client1);

            // Verify return payload
            assert.ok(result.contract, "Result must contain contract");
            assert.strictEqual(result.contract.status, "active");
            assert.strictEqual(result.contract.projectId.toString(), project._id.toString());
            assert.strictEqual(result.contract.proposalId.toString(), proposal._id.toString());
            assert.strictEqual(result.contract.clientId.toString(), client1.id);
            assert.strictEqual(result.contract.engineerId.toString(), verifiedEng1.id);

            // Verify database persistence
            const contractInDb = await Contract.findOne({ projectId: project._id });
            assert.ok(contractInDb, "Contract must be persisted in database");
            assert.strictEqual(contractInDb.status, "active");

            // Verify immutable scope snapshot contents
            const snap = contractInDb.scopeSnapshot;
            assert.strictEqual(snap.projectTitle, project.title);
            assert.strictEqual(snap.projectDescription, project.description);
            assert.strictEqual(snap.category, project.category);
            assert.deepStrictEqual(snap.skills, project.skills);
            assert.deepStrictEqual(snap.projectAttachmentUrls, ["https://example.com/spec.pdf"]);
            assert.strictEqual(snap.pricingType, "fixed");
            assert.strictEqual(snap.amount, 1200);
            assert.strictEqual(snap.currency, "USD");
            assert.strictEqual(snap.estimatedDays, 14);
            assert.strictEqual(snap.proposalCoverLetter, proposal.coverLetter);

            // Verify audit trail
            const audit = await AuditLog.findOne({ action: "contract.created", "metadata.contractId": contractInDb._id });
            assert.ok(audit, "contract.created audit log must exist");
            assert.strictEqual(audit.actorId.toString(), client1.id);
            assert.strictEqual(audit.targetUserId.toString(), verifiedEng1.id);
        });

        it("2. If contract creation fails inside acceptProposal, entire transaction rolls back cleanly", async () => {
            const project = await createOpenProject(client1);

            const proposal = await proposalService.submitProposal(
                project._id.toString(),
                {
                    price: 1500,
                    estimatedDays: 20,
                    coverLetter: "High quality backend architecture proposal."
                },
                verifiedEng1
            );

            // Monkey-patch Contract.create to simulate failure during contract insertion
            const originalCreate = Contract.create;
            Contract.create = async function () {
                throw new Error("Simulated storage failure during Contract creation");
            };

            try {
                await assert.rejects(
                    () => proposalService.acceptProposal(proposal._id.toString(), client1),
                    /Simulated storage failure during Contract creation/
                );
            } finally {
                Contract.create = originalCreate;
            }

            // Verify complete database rollback:
            // 1. Project must remain 'open'
            const projectInDb = await Project.findById(project._id);
            assert.strictEqual(projectInDb.status, "open");
            assert.strictEqual(projectInDb.assignedEngineerId, null);

            // 2. Proposal must remain 'pending'
            const proposalInDb = await Proposal.findById(proposal._id);
            assert.strictEqual(proposalInDb.status, "pending");

            // 3. Zero contracts must exist
            const contractCount = await Contract.countDocuments({ projectId: project._id });
            assert.strictEqual(contractCount, 0);
        });

        it("3. Database unique constraint prevents duplicate contracts for the same project", async () => {
            const project = await createOpenProject(client1);

            const p1 = await proposalService.submitProposal(
                project._id.toString(),
                { price: 1000, estimatedDays: 7, coverLetter: "Proposal for duplicate contract test." },
                verifiedEng1
            );

            await proposalService.acceptProposal(p1._id.toString(), client1);

            // Attempting direct manual creation of a second contract for the same project must fail unique index
            await assert.rejects(
                () =>
                    Contract.create({
                        projectId: project._id,
                        proposalId: new mongoose.Types.ObjectId(),
                        clientId: new mongoose.Types.ObjectId(client1.id),
                        engineerId: new mongoose.Types.ObjectId(verifiedEng2.id),
                        status: "active",
                        scopeSnapshot: {
                            projectTitle: "Duplicate",
                            projectDescription: "Duplicate desc",
                            category: "Web Development",
                            skills: ["Node.js"],
                            pricingType: "fixed",
                            amount: 1000,
                            currency: "USD",
                            estimatedDays: 7,
                            proposalCoverLetter: "Cover"
                        }
                    }),
                (err) => {
                    assert.strictEqual(err.code, 11000, "Must violate unique index on projectId");
                    return true;
                }
            );
        });
    });

    // =============================================================
    // STAGE 2: ACCESS CONTROL, RBAC & RETRIEVAL
    // =============================================================
    describe("2. Contract Access & Authorization", () => {
        it("4. Project owner and assigned engineer can view contract; non-participants are rejected with 403", async () => {
            const project = await createOpenProject(client1);
            const p1 = await proposalService.submitProposal(
                project._id.toString(),
                { price: 1000, estimatedDays: 7, coverLetter: "Proposal for access scoping test." },
                verifiedEng1
            );
            const { contract } = await proposalService.acceptProposal(p1._id.toString(), client1);

            // 1. Project owner (Client) can view contract
            const clientView = await contractService.getContractById(contract.id, client1);
            assert.strictEqual(clientView.id, contract.id);

            // 2. Assigned Engineer can view contract
            const engView = await contractService.getContractById(contract.id, verifiedEng1);
            assert.strictEqual(engView.id, contract.id);

            // 3. Platform Admin can view contract
            const adminView = await contractService.getContractById(contract.id, adminUser);
            assert.strictEqual(adminView.id, contract.id);

            // 4. Non-participant client rejected with 403
            await assert.rejects(
                () => contractService.getContractById(contract.id, client2),
                (err) => {
                    assert.strictEqual(err.statusCode, 403);
                    assert.strictEqual(err.errorCode, "FORBIDDEN");
                    return true;
                }
            );

            // 5. Non-participant engineer rejected with 403
            await assert.rejects(
                () => contractService.getContractById(contract.id, verifiedEng2),
                (err) => {
                    assert.strictEqual(err.statusCode, 403);
                    assert.strictEqual(err.errorCode, "FORBIDDEN");
                    return true;
                }
            );
        });

        it("5. getMyContracts returns contracts scoped to authenticated caller with pagination", async () => {
            const project = await createOpenProject(client1);
            const p1 = await proposalService.submitProposal(
                project._id.toString(),
                { price: 1000, estimatedDays: 7, coverLetter: "Proposal for getMyContracts test." },
                verifiedEng1
            );
            await proposalService.acceptProposal(p1._id.toString(), client1);

            // Client 1 view: 1 contract
            const clientList = await contractService.getMyContracts(client1, { page: 1, limit: 10 });
            assert.strictEqual(clientList.items.length, 1);
            assert.strictEqual(clientList.pagination.total, 1);

            // Engineer 1 view: 1 contract
            const engList = await contractService.getMyContracts(verifiedEng1, { page: 1, limit: 10 });
            assert.strictEqual(engList.items.length, 1);
            assert.strictEqual(engList.pagination.total, 1);

            // Client 2 view: 0 contracts
            const client2List = await contractService.getMyContracts(client2, { page: 1, limit: 10 });
            assert.strictEqual(client2List.items.length, 0);
            assert.strictEqual(client2List.pagination.total, 0);
        });
    });

    // =============================================================
    // STAGE 3: DELIVERABLE SUBMISSION & REVISION WORKFLOW
    // =============================================================
    describe("3. Deliverables & Revision Workflow", () => {
        it("6. Assigned engineer can submit deliverable with external URLs, advancing status to completed_requested", async () => {
            const project = await createOpenProject(client1);
            const p1 = await proposalService.submitProposal(
                project._id.toString(),
                { price: 1000, estimatedDays: 7, coverLetter: "Proposal for deliverable test." },
                verifiedEng1
            );
            const { contract } = await proposalService.acceptProposal(p1._id.toString(), client1);

            const deliverableData = {
                notes: "Initial deliverable release with all core endpoints completed.",
                attachmentUrls: ["https://github.com/example/api", "https://api-demo.example.com"]
            };

            const updated = await contractService.submitDeliverable(contract.id, deliverableData, verifiedEng1);

            assert.strictEqual(updated.status, "completed_requested");
            assert.strictEqual(updated.deliverables.length, 1);
            assert.strictEqual(updated.deliverables[0].version, 1);
            assert.strictEqual(updated.deliverables[0].notes, deliverableData.notes);
            assert.deepStrictEqual(updated.deliverables[0].attachmentUrls, deliverableData.attachmentUrls);

            // Verify audit log
            const audit = await AuditLog.findOne({
                action: "contract.deliverable_submitted",
                "metadata.contractId": new mongoose.Types.ObjectId(contract._id || contract.id)
            });
            assert.ok(audit, "contract.deliverable_submitted audit log must exist");
        });

        it("7. Rejects deliverable submission from non-assigned engineer with 403", async () => {
            const project = await createOpenProject(client1);
            const p1 = await proposalService.submitProposal(
                project._id.toString(),
                { price: 1000, estimatedDays: 7, coverLetter: "Proposal for non-assigned engineer deliverable test." },
                verifiedEng1
            );
            const { contract } = await proposalService.acceptProposal(p1._id.toString(), client1);

            await assert.rejects(
                () =>
                    contractService.submitDeliverable(
                        contract.id,
                        { notes: "Illegitimate submission by unassigned engineer." },
                        verifiedEng2
                    ),
                (err) => {
                    assert.strictEqual(err.statusCode, 403);
                    assert.strictEqual(err.errorCode, "FORBIDDEN");
                    return true;
                }
            );
        });

        it("8. Client can request revisions on deliverable with mandatory feedback, transitioning contract to in_revision", async () => {
            const project = await createOpenProject(client1);
            const p1 = await proposalService.submitProposal(
                project._id.toString(),
                { price: 1000, estimatedDays: 7, coverLetter: "Proposal for revision test." },
                verifiedEng1
            );
            const { contract } = await proposalService.acceptProposal(p1._id.toString(), client1);

            await contractService.submitDeliverable(
                contract.id,
                { notes: "Version 1 deliverable submitted for review." },
                verifiedEng1
            );

            const revision = await contractService.requestRevision(
                contract.id,
                { feedback: "Please add integration tests for user authentication and rate limiting." },
                client1
            );

            assert.strictEqual(revision.status, "in_revision");
            assert.strictEqual(revision.revisionRequests.length, 1);
            assert.strictEqual(
                revision.revisionRequests[0].feedback,
                "Please add integration tests for user authentication and rate limiting."
            );

            // Verify audit log
            const audit = await AuditLog.findOne({
                action: "contract.revision_requested",
                "metadata.contractId": new mongoose.Types.ObjectId(contract._id || contract.id)
            });
            assert.ok(audit, "contract.revision_requested audit log must exist");
        });

        it("9. Rejects revision request from non-owner client with 403", async () => {
            const project = await createOpenProject(client1);
            const p1 = await proposalService.submitProposal(
                project._id.toString(),
                { price: 1000, estimatedDays: 7, coverLetter: "Proposal for non-owner revision test." },
                verifiedEng1
            );
            const { contract } = await proposalService.acceptProposal(p1._id.toString(), client1);

            await contractService.submitDeliverable(
                contract.id,
                { notes: "Version 1 deliverable submitted." },
                verifiedEng1
            );

            await assert.rejects(
                () => contractService.requestRevision(contract.id, { feedback: "Unauthorized feedback" }, client2),
                (err) => {
                    assert.strictEqual(err.statusCode, 403);
                    assert.strictEqual(err.errorCode, "FORBIDDEN");
                    return true;
                }
            );
        });

        it("10. Engineer can resubmit deliverable after revision, advancing version counter and moving to completed_requested", async () => {
            const project = await createOpenProject(client1);
            const p1 = await proposalService.submitProposal(
                project._id.toString(),
                { price: 1000, estimatedDays: 7, coverLetter: "Proposal for resubmission test." },
                verifiedEng1
            );
            const { contract } = await proposalService.acceptProposal(p1._id.toString(), client1);

            // Submission 1
            await contractService.submitDeliverable(contract.id, { notes: "Deliverable v1" }, verifiedEng1);
            // Revision 1
            await contractService.requestRevision(contract.id, { feedback: "Fix tests" }, client1);
            // Submission 2
            const resubmitted = await contractService.submitDeliverable(
                contract.id,
                { notes: "Deliverable v2 with tests included" },
                verifiedEng1
            );

            assert.strictEqual(resubmitted.status, "completed_requested");
            assert.strictEqual(resubmitted.deliverables.length, 2);
            assert.strictEqual(resubmitted.deliverables[1].version, 2);
            assert.strictEqual(resubmitted.deliverables[1].notes, "Deliverable v2 with tests included");
        });
    });

    // =============================================================
    // STAGE 4: COMPLETION SIGN-OFF & ATOMIC TRANSACTION INTEGRATION
    // =============================================================
    describe("4. Completion Sign-off & Transactional Consistency", () => {
        it("11. Client confirms completion: atomically transitions Contract and Project to completed via Module 2 helper", async () => {
            const project = await createOpenProject(client1);
            const p1 = await proposalService.submitProposal(
                project._id.toString(),
                { price: 1000, estimatedDays: 7, coverLetter: "Proposal for completion test." },
                verifiedEng1
            );
            const { contract } = await proposalService.acceptProposal(p1._id.toString(), client1);

            await contractService.submitDeliverable(contract.id, { notes: "Final deliverables ready." }, verifiedEng1);

            const completedContract = await contractService.confirmCompletion(contract.id, client1);

            // Verify contract state
            assert.strictEqual(completedContract.status, "completed");
            assert.ok(completedContract.completedAt, "completedAt must be stamped on contract");

            // Verify project state in DB transitioned via Module 2 transitionToCompleted
            const projectInDb = await Project.findById(project._id);
            assert.strictEqual(projectInDb.status, "completed");
            assert.ok(projectInDb.completedAt, "completedAt must be stamped on project");

            // Verify audit log
            const audit = await AuditLog.findOne({
                action: "contract.completed",
                "metadata.contractId": new mongoose.Types.ObjectId(contract._id || contract.id)
            });
            assert.ok(audit, "contract.completed audit log must exist");
        });

        it("12. Rejects completion confirmation if contract is not in completed_requested status (400)", async () => {
            const project = await createOpenProject(client1);
            const p1 = await proposalService.submitProposal(
                project._id.toString(),
                { price: 1000, estimatedDays: 7, coverLetter: "Proposal for premature completion test." },
                verifiedEng1
            );
            const { contract } = await proposalService.acceptProposal(p1._id.toString(), client1);

            // Contract is in 'active' status (no deliverable submitted yet)
            await assert.rejects(
                () => contractService.confirmCompletion(contract.id, client1),
                (err) => {
                    assert.strictEqual(err.statusCode, 400);
                    assert.strictEqual(err.errorCode, "INVALID_STATE_TRANSITION");
                    return true;
                }
            );
        });

        it("13. Rejects completion confirmation from non-owner client with 403", async () => {
            const project = await createOpenProject(client1);
            const p1 = await proposalService.submitProposal(
                project._id.toString(),
                { price: 1000, estimatedDays: 7, coverLetter: "Proposal for non-owner completion test." },
                verifiedEng1
            );
            const { contract } = await proposalService.acceptProposal(p1._id.toString(), client1);

            await contractService.submitDeliverable(contract.id, { notes: "Deliverables submitted." }, verifiedEng1);

            await assert.rejects(
                () => contractService.confirmCompletion(contract.id, client2),
                (err) => {
                    assert.strictEqual(err.statusCode, 403);
                    assert.strictEqual(err.errorCode, "FORBIDDEN");
                    return true;
                }
            );
        });

        it("14. If project completion transition fails inside confirmCompletion, transaction rolls back contract state", async () => {
            const project = await createOpenProject(client1);
            const p1 = await proposalService.submitProposal(
                project._id.toString(),
                { price: 1000, estimatedDays: 7, coverLetter: "Proposal for rollback completion test." },
                verifiedEng1
            );
            const { contract } = await proposalService.acceptProposal(p1._id.toString(), client1);

            await contractService.submitDeliverable(contract.id, { notes: "Deliverables submitted." }, verifiedEng1);

            // Intercept projectService.transitionToCompleted to simulate failure
            const originalTransition = projectService.transitionToCompleted;
            projectService.transitionToCompleted = async function () {
                throw new Error("Simulated failure during project transitionToCompleted");
            };

            try {
                await assert.rejects(
                    () => contractService.confirmCompletion(contract.id, client1),
                    /Simulated failure during project transitionToCompleted/
                );
            } finally {
                projectService.transitionToCompleted = originalTransition;
            }

            // Verify rollback: Contract must remain 'completed_requested'
            const contractInDb = await Contract.findById(contract.id);
            assert.strictEqual(contractInDb.status, "completed_requested");
            assert.strictEqual(contractInDb.completedAt, null);

            // Project must remain 'in_progress'
            const projectInDb = await Project.findById(project._id);
            assert.strictEqual(projectInDb.status, "in_progress");
            assert.strictEqual(projectInDb.completedAt, null);
        });
    });

    describe("5. Production Migration & Startup Readiness Verification", () => {
        it("15. Explicit migration executes Contract.syncIndexes(), records contracts_module version 1.0.0, and is idempotent on re-run", async () => {
            // Drop indexes on contract collection to ensure clean state
            await Contract.collection.dropIndexes().catch(() => {});
            await SchemaMigration.deleteOne({ _id: "contracts_module" });

            // 1. Run migration via explicit migration script
            await migrate(false);

            // 2. Verify MongoDB index catalog contains unique indexes on projectId and proposalId
            const indexes = await Contract.collection.indexes();
            const projectIdIndex = indexes.find((idx) => idx.name === "projectId_1" || (idx.key && idx.key.projectId === 1));
            const proposalIdIndex = indexes.find((idx) => idx.name === "proposalId_1" || (idx.key && idx.key.proposalId === 1));

            assert.ok(projectIdIndex, "projectId_1 index must exist in MongoDB index catalog");
            assert.strictEqual(projectIdIndex.unique, true, "projectId index must be unique");

            assert.ok(proposalIdIndex, "proposalId_1 index must exist in MongoDB index catalog");
            assert.strictEqual(proposalIdIndex.unique, true, "proposalId index must be unique");

            // 3. Verify contracts_module was newly inserted with valid timestamp
            const migrationRecord = await SchemaMigration.findById("contracts_module").lean();
            assert.ok(migrationRecord, "SchemaMigration document for contracts_module must exist");
            assert.strictEqual(migrationRecord.version, "1.0.0");
            assert.ok(migrationRecord.appliedAt instanceof Date, "appliedAt must be a valid Date object");
            assert.ok(Date.now() - migrationRecord.appliedAt.getTime() < 30000, "Newly inserted migration must have recent timestamp");

            // Seed a historical appliedAt timestamp on an existing record
            const historicalTimestamp = new Date("2026-01-15T10:30:00.000Z");
            await SchemaMigration.findByIdAndUpdate("auth_user_module", {
                $set: { appliedAt: historicalTimestamp, version: "4.2.0" }
            });

            // 4. Verify idempotency and timestamp retention on repeated re-run
            await migrate(false);

            const indexesAfter = await Contract.collection.indexes();
            assert.strictEqual(indexesAfter.length, indexes.length, "Index count must remain identical after re-running migration");

            // Verify newly created record retains its timestamp on re-run
            const migrationRecordAfter = await SchemaMigration.findById("contracts_module").lean();
            assert.strictEqual(migrationRecordAfter.version, "1.0.0");
            assert.strictEqual(
                migrationRecordAfter.appliedAt.getTime(),
                migrationRecord.appliedAt.getTime(),
                "contracts_module appliedAt must be preserved and not overwritten on re-run"
            );

            // Verify pre-existing historical record retains its original timestamp on re-run
            const historicalAfter = await SchemaMigration.findById("auth_user_module").lean();
            assert.strictEqual(
                historicalAfter.appliedAt.getTime(),
                historicalTimestamp.getTime(),
                "Pre-existing record must retain original appliedAt timestamp on re-run"
            );
        });

        it("16. Production startup readiness gate fails when contracts_module is missing or incorrect, and succeeds when version 1.0.0 is present", async () => {
            const originalEnv = process.env.NODE_ENV;

            try {
                process.env.NODE_ENV = "production";

                // Subcase A: Missing migration record fails Gate 2 and does NOT auto-upsert
                await SchemaMigration.deleteOne({ _id: "contracts_module" });

                await assert.rejects(
                    () => runStartupReadinessGates(),
                    (err) => {
                        assert.match(
                            err.message,
                            /Gate 2 Failed: SchemaMigration 'contracts_module' version 1.0.0 is missing or unapplied/
                        );
                        return true;
                    }
                );

                const missingCheck = await SchemaMigration.findById("contracts_module");
                assert.strictEqual(missingCheck, null, "Must never auto-upsert contracts_module during startup readiness gate failure");

                // Subcase B: Incorrect migration version fails Gate 2
                await SchemaMigration.findOneAndUpdate(
                    { _id: "contracts_module" },
                    { $set: { version: "0.9.0", appliedAt: new Date() } },
                    { upsert: true }
                );

                await assert.rejects(
                    () => runStartupReadinessGates(),
                    (err) => {
                        assert.match(
                            err.message,
                            /Gate 2 Failed: SchemaMigration 'contracts_module' version 1.0.0 is missing or unapplied/
                        );
                        return true;
                    }
                );

                // Subcase C: Valid migration version 1.0.0 passes Gate 2
                await SchemaMigration.findOneAndUpdate(
                    { _id: "contracts_module" },
                    { $set: { version: "1.0.0", appliedAt: new Date() } },
                    { upsert: true }
                );

                // Should complete without throwing
                await runStartupReadinessGates();
            } finally {
                process.env.NODE_ENV = originalEnv;
                // Ensure migration record is valid for subsequent operations
                await SchemaMigration.findOneAndUpdate(
                    { _id: "contracts_module" },
                    { $set: { version: "1.0.0", appliedAt: new Date() } },
                    { upsert: true }
                );
            }
        });
    });
});
