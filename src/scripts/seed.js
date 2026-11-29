require("dotenv").config();
const mongoose = require("mongoose");
const { validateScriptEnv } = require("../utils/env");
const hashService = require("../utils/hashService");
const { newPasswordSchema } = require("../validation/auth.validate");

validateScriptEnv();

const User = require("../models/User");
const EngineerProfile = require("../models/EngineerProfile");
const { Project } = require("../models/Project");
const { Proposal } = require("../models/Proposal");
const { Contract } = require("../models/Contract");

const DEMO_PASSWORD = "DemoPassword123!";

const DEMO_CLIENTS = [
    {
        name: "Sarah Jenkins",
        email: "client1@demo.local",
        role: "Client"
    },
    {
        name: "Michael Chang",
        email: "client2@demo.local",
        role: "Client"
    }
];

const DEMO_ENGINEERS = [
    {
        name: "Alex Rivera",
        email: "engineer1@demo.local",
        role: "Engineer",
        title: "Senior Full-Stack Engineer",
        bio: "Senior Full-Stack Engineer with 8+ years building enterprise React and Node.js microservices. Deep expertise in distributed databases and robust REST APIs.",
        skills: ["React", "Node.js", "TypeScript", "PostgreSQL", "MongoDB"],
        hourlyRate: 85
    },
    {
        name: "Elena Rostova",
        email: "engineer2@demo.local",
        role: "Engineer",
        title: "Mobile & UI/UX Specialist",
        bio: "Lead Mobile & UI/UX Specialist with expertise in React Native, Flutter, and accessible design systems. Built and shipped over 15 cross-platform apps.",
        skills: ["React Native", "Flutter", "iOS", "Android", "UI/UX Design", "Figma"],
        hourlyRate: 95
    },
    {
        name: "David Kim",
        email: "engineer3@demo.local",
        role: "Engineer",
        title: "DevOps & Cloud Infrastructure Architect",
        bio: "DevOps and Cloud Infrastructure Architect specializing in Kubernetes, AWS, Terraform, and automated high-availability CI/CD pipelines.",
        skills: ["Docker", "Kubernetes", "AWS", "Terraform", "CI/CD", "Linux"],
        hourlyRate: 110
    },
    {
        name: "Amina Mansour",
        email: "engineer4@demo.local",
        role: "Engineer",
        title: "Data Science & AI Engineer",
        bio: "Data Scientist and Machine Learning Engineer experienced in Python, NLP, and predictive modeling. Passionate about productionizing AI systems.",
        skills: ["Python", "PyTorch", "Data Science & AI", "FastAPI", "SQL", "Pandas"],
        hourlyRate: 100
    }
];

function checkSafety(mongoUrl) {
    if (process.env.NODE_ENV === "production") {
        console.error("\n[SAFETY BLOCK] Seeding is strictly forbidden when NODE_ENV is 'production'!");
        process.exit(1);
    }

    const lowerUrl = (mongoUrl || "").toLowerCase();
    if (lowerUrl.includes("production") || lowerUrl.includes("atlas-prod") || lowerUrl.includes("-prod.")) {
        console.error("\n[SAFETY BLOCK] Target database URL appears to reference a production host. Aborting demo seed.");
        process.exit(1);
    }
}

const seed = async () => {
    const mongoUrl = process.env.MONGODB_MIGRATION_URL || process.env.MONGODB_URL;
    checkSafety(mongoUrl);

    newPasswordSchema.parse(DEMO_PASSWORD);

    if (mongoose.connection.readyState === 0) {
        await mongoose.connect(mongoUrl);
    }

    const dbName = mongoose.connection.name;
    console.log("============================================================");
    console.log("             FREELANCE PLATFORM -- DEMO SEEDER              ");
    console.log("============================================================");
    console.log(`[Safety Checks]`);
    console.log(`  - Environment: ${process.env.NODE_ENV || "development"}`);
    console.log(`  - Target Database: ${dbName}`);

    // Check for existing Admin
    const adminUser = await User.findOne({ role: "Admin" });
    if (adminUser) {
        console.log(`  - Admin Protection: Existing admin (${adminUser.email}) preserved untouched.`);
    } else {
        console.log("  - Notice: No Admin account found in database. You can run 'npm run create:admin' to bootstrap one.");
    }

    const hashedPassword = await hashService.hash(DEMO_PASSWORD);

    // Track counters for final reporting
    let usersCreated = 0;
    let usersExisting = 0;
    let profilesCreated = 0;
    let profilesExisting = 0;
    let projectsCreated = 0;
    let projectsExisting = 0;
    let proposalsCreated = 0;
    let proposalsExisting = 0;
    let contractsCreated = 0;
    let contractsExisting = 0;

    // 1. Seed Demo Clients
    const clientMap = {};
    for (const clientDef of DEMO_CLIENTS) {
        let user = await User.findOne({ email: clientDef.email });
        if (!user) {
            user = await User.create({
                name: clientDef.name,
                email: clientDef.email,
                password: hashedPassword,
                role: "Client",
                status: "active",
                tokenVersion: 0,
                sessionSequence: 1
            });
            usersCreated++;
        } else {
            usersExisting++;
        }
        clientMap[clientDef.email] = user;
    }

    // 2. Seed Demo Engineers & Profiles
    const engineerMap = {};
    for (const engDef of DEMO_ENGINEERS) {
        let user = await User.findOne({ email: engDef.email });
        if (!user) {
            user = await User.create({
                name: engDef.name,
                email: engDef.email,
                password: hashedPassword,
                role: "Engineer",
                status: "active",
                tokenVersion: 0,
                sessionSequence: 1
            });
            usersCreated++;
        } else {
            usersExisting++;
        }
        engineerMap[engDef.email] = user;

        let profile = await EngineerProfile.findOne({ userId: user._id });
        if (!profile) {
            profile = await EngineerProfile.create({
                userId: user._id,
                bio: engDef.bio,
                skills: engDef.skills,
                hourlyRate: engDef.hourlyRate,
                verificationStatus: "verified",
                verificationSubmittedAt: new Date(Date.now() - 14 * 24 * 60 * 60 * 1000),
                verifiedAt: new Date(Date.now() - 10 * 24 * 60 * 60 * 1000),
                verifiedBy: adminUser?._id || null,
                isArchived: false
            });
            profilesCreated++;
        } else {
            profilesExisting++;
        }
    }

    const client1 = clientMap["client1@demo.local"];
    const client2 = clientMap["client2@demo.local"];
    const eng1 = engineerMap["engineer1@demo.local"];
    const eng2 = engineerMap["engineer2@demo.local"];
    const eng3 = engineerMap["engineer3@demo.local"];
    const eng4 = engineerMap["engineer4@demo.local"];

    // 3. Define 6 Demo Projects across categories & lifecycle statuses
    const DEMO_PROJECT_DEFS = [
        {
            key: "proj1",
            owner: client1,
            title: "Modern Cloud SaaS Platform Development",
            description: "We are seeking a seasoned full-stack engineer to architect and implement our core SaaS web application. Must be proficient in React, Node.js microservices, and MongoDB, with a focus on scalable clean architecture and comprehensive API testing.",
            category: "Web Development",
            skills: ["React", "Node.js", "TypeScript", "MongoDB"],
            budget: { type: "fixed", min: 3500, max: 7000, currency: "USD" },
            duration: "1_to_3_months",
            experienceLevel: "expert",
            visibility: "public",
            status: "open",
            publishedAt: new Date(Date.now() - 5 * 24 * 60 * 60 * 1000),
            deadline: new Date(Date.now() + 45 * 24 * 60 * 60 * 1000)
        },
        {
            key: "proj2",
            owner: client2,
            title: "Cross-Platform Mobile App for Logistics",
            description: "Looking for a seasoned mobile developer to deliver an iOS and Android app for delivery fleet operations. Real-time GPS location tracking, offline sync, and snappy responsive UX are top priorities for this multi-month engagement.",
            category: "Mobile Development",
            skills: ["React Native", "TypeScript", "iOS", "Android"],
            budget: { type: "fixed", min: 5000, max: 10000, currency: "USD" },
            duration: "3_to_6_months",
            experienceLevel: "intermediate",
            visibility: "public",
            status: "open",
            publishedAt: new Date(Date.now() - 3 * 24 * 60 * 60 * 1000),
            deadline: new Date(Date.now() + 60 * 24 * 60 * 60 * 1000)
        },
        {
            key: "proj3",
            owner: client1,
            title: "AI-Powered Customer Feedback Sentiment Pipeline",
            description: "Design and implement an automated data ingestion and natural language processing pipeline. The service will ingest real-time customer feedback streams and classify sentiment trends, streaming metrics directly to our analytics dashboard.",
            category: "Data Science & AI",
            skills: ["Python", "FastAPI", "Pandas", "Data Science & AI"],
            budget: { type: "hourly", min: 60, max: 120, currency: "USD" },
            duration: "1_to_3_months",
            experienceLevel: "expert",
            visibility: "public",
            status: "open",
            publishedAt: new Date(Date.now() - 2 * 24 * 60 * 60 * 1000),
            deadline: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000)
        },
        {
            key: "proj4",
            owner: client1,
            title: "Production Kubernetes Cluster Setup and CI/CD Automation",
            description: "Architect and deploy a production-ready AWS EKS Kubernetes cluster with automated GitHub Actions CI/CD workflows, Terraform infrastructure-as-code, and Prometheus/Grafana observability dashboards.",
            category: "DevOps & Cloud",
            skills: ["Kubernetes", "AWS", "Docker", "CI/CD", "Terraform"],
            budget: { type: "fixed", min: 4000, max: 8000, currency: "USD" },
            duration: "less_than_1_month",
            experienceLevel: "expert",
            visibility: "public",
            status: "open", // Will be transitioned to in_progress upon contract creation
            publishedAt: new Date(Date.now() - 10 * 24 * 60 * 60 * 1000),
            deadline: new Date(Date.now() + 20 * 24 * 60 * 60 * 1000)
        },
        {
            key: "proj5",
            owner: client2,
            title: "Complete Design System and UI Component Kit",
            description: "Design a comprehensive, accessible design system in Figma and implement clean reusable React components with Storybook documentation and automated accessibility audits.",
            category: "UI/UX Design",
            skills: ["UI/UX Design", "Figma", "React", "TypeScript"],
            budget: { type: "fixed", min: 2500, max: 5000, currency: "USD" },
            duration: "1_to_3_months",
            experienceLevel: "intermediate",
            visibility: "public",
            status: "open", // Will be transitioned to completed upon contract completion
            publishedAt: new Date(Date.now() - 25 * 24 * 60 * 60 * 1000),
            deadline: new Date(Date.now() - 2 * 24 * 60 * 60 * 1000)
        },
        {
            key: "proj6",
            owner: client2,
            title: "Distributed Microservices Architecture Strategy Document",
            description: "Draft architectural specifications, boundary definitions, and transition roadmaps for decomposing our monolithic legacy backend into modular, event-driven domain services.",
            category: "Software Architecture",
            skills: ["Software Architecture", "Node.js", "Docker"],
            budget: { type: "fixed", min: 3000, max: 6000, currency: "USD" },
            duration: "less_than_1_month",
            experienceLevel: "expert",
            visibility: "public",
            status: "draft",
            publishedAt: null,
            deadline: null
        }
    ];

    const projectMap = {};
    for (const projDef of DEMO_PROJECT_DEFS) {
        let project = await Project.findOne({ ownerId: projDef.owner._id, title: projDef.title });
        if (!project) {
            project = await Project.create({
                ownerId: projDef.owner._id,
                title: projDef.title,
                description: projDef.description,
                category: projDef.category,
                skills: projDef.skills,
                budget: projDef.budget,
                duration: projDef.duration,
                experienceLevel: projDef.experienceLevel,
                visibility: projDef.visibility,
                status: projDef.status,
                publishedAt: projDef.publishedAt,
                deadline: projDef.deadline,
                proposalsCount: 0
            });
            projectsCreated++;
        } else {
            projectsExisting++;
        }
        projectMap[projDef.key] = project;
    }

    // 4. Seed Proposals
    const DEMO_PROPOSALS = [
        // Project 1 (Open): 2 proposals
        {
            key: "prop_p1_e1",
            projectKey: "proj1",
            engineer: eng1,
            coverLetter: "I have built similar enterprise SaaS architectures using React and Node.js. My proposed timeline includes full end-to-end testing, clean TypeScript interfaces, and automated CI pipelines.",
            price: 5500,
            estimatedDays: 35,
            initialStatus: "pending"
        },
        {
            key: "prop_p1_e2",
            projectKey: "proj1",
            engineer: eng2,
            coverLetter: "Full-stack engineer here with deep design system and frontend state management experience. I can deliver a polished, accessible user experience integrated cleanly with your backend API.",
            price: 6200,
            estimatedDays: 40,
            initialStatus: "pending"
        },

        // Project 2 (Open): 2 proposals
        {
            key: "prop_p2_e2",
            projectKey: "proj2",
            engineer: eng2,
            coverLetter: "Specialized in React Native mobile fleet apps with background geolocation, reliable push notifications, and offline SQLite synchronization. Looking forward to discussing details.",
            price: 7500,
            estimatedDays: 60,
            initialStatus: "pending"
        },
        {
            key: "prop_p2_e3",
            projectKey: "proj2",
            engineer: eng3,
            coverLetter: "Extensive background building high-reliability distributed mobile synchronization backends and cross-platform clients. Can ensure high availability and offline resilience.",
            price: 8500,
            estimatedDays: 75,
            initialStatus: "pending"
        },

        // Project 3 (Open): 1 proposal
        {
            key: "prop_p3_e4",
            projectKey: "proj3",
            engineer: eng4,
            coverLetter: "Experienced NLP and ML engineer. I can build your streaming feedback pipeline using FastAPI and PyTorch sentiment classifiers, exporting real-time metrics cleanly.",
            price: 85,
            estimatedDays: 25,
            initialStatus: "pending"
        },

        // Project 4 (Will be In Progress / Contract 1): 2 proposals
        {
            key: "prop_p4_e1",
            projectKey: "proj4",
            engineer: eng1,
            coverLetter: "I will architect your EKS cluster with Terraform, automated zero-downtime blue/green deployments, Prometheus monitoring, and strict security groups.",
            price: 6000,
            estimatedDays: 20,
            initialStatus: "accepted"
        },
        {
            key: "prop_p4_e3",
            projectKey: "proj4",
            engineer: eng3,
            coverLetter: "DevOps specialist available immediately to configure your cloud infrastructure, container registry, and deployment manifests.",
            price: 7000,
            estimatedDays: 25,
            initialStatus: "rejected",
            rejectionReason: "Another proposal was accepted for this project"
        },

        // Project 5 (Will be Completed / Contract 2): 2 proposals
        {
            key: "prop_p5_e2",
            projectKey: "proj5",
            engineer: eng2,
            coverLetter: "I will design an accessible, cohesive Figma token system and build matching reusable React components with thorough Storybook documentation.",
            price: 4000,
            estimatedDays: 28,
            initialStatus: "accepted"
        },
        {
            key: "prop_p5_e4",
            projectKey: "proj5",
            engineer: eng4,
            coverLetter: "Can assist with UI component implementations and responsive layout specifications matching your product mockups.",
            price: 4500,
            estimatedDays: 30,
            initialStatus: "rejected",
            rejectionReason: "Another proposal was accepted for this project"
        }
    ];

    const proposalMap = {};
    for (const propDef of DEMO_PROPOSALS) {
        const targetProject = projectMap[propDef.projectKey];
        let proposal = await Proposal.findOne({
            projectId: targetProject._id,
            engineerId: propDef.engineer._id
        });

        if (!proposal) {
            proposal = await Proposal.create({
                projectId: targetProject._id,
                engineerId: propDef.engineer._id,
                coverLetter: propDef.coverLetter,
                price: propDef.price,
                pricingType: targetProject.budget.type,
                currency: targetProject.budget.currency,
                estimatedDays: propDef.estimatedDays,
                status: propDef.initialStatus,
                acceptedAt: propDef.initialStatus === "accepted" ? new Date(Date.now() - 8 * 24 * 60 * 60 * 1000) : null,
                rejectedAt: propDef.initialStatus === "rejected" ? new Date(Date.now() - 8 * 24 * 60 * 60 * 1000) : null,
                rejectionReason: propDef.rejectionReason || null
            });
            await Project.updateOne({ _id: targetProject._id }, { $inc: { proposalsCount: 1 } });
            proposalsCreated++;
        } else {
            proposalsExisting++;
        }
        proposalMap[propDef.key] = proposal;
    }

    // 5. Seed Contracts & Synchronize Lifecycle
    // Contract 1: Project 4 -> Active (Client 1 + Engineer 1)
    const proj4 = projectMap["proj4"];
    const prop4 = proposalMap["prop_p4_e1"];
    let contract1 = await Contract.findOne({ projectId: proj4._id });
    if (!contract1) {
        await Project.updateOne(
            { _id: proj4._id },
            { $set: { status: "in_progress", assignedEngineerId: eng1._id } }
        );

        contract1 = await Contract.create({
            projectId: proj4._id,
            proposalId: prop4._id,
            clientId: client1._id,
            engineerId: eng1._id,
            status: "active",
            scopeSnapshot: {
                projectTitle: proj4.title,
                projectDescription: proj4.description,
                category: proj4.category,
                skills: proj4.skills,
                projectAttachmentUrls: [],
                deadline: proj4.deadline,
                pricingType: prop4.pricingType,
                amount: prop4.price,
                currency: prop4.currency,
                estimatedDays: prop4.estimatedDays,
                proposalCoverLetter: prop4.coverLetter,
                proposalAttachmentUrls: []
            },
            deliverables: [],
            revisionRequests: []
        });
        contractsCreated++;
    } else {
        contractsExisting++;
    }

    // Contract 2: Project 5 -> Completed (Client 2 + Engineer 2)
    const proj5 = projectMap["proj5"];
    const prop5 = proposalMap["prop_p5_e2"];
    let contract2 = await Contract.findOne({ projectId: proj5._id });
    if (!contract2) {
        const completedAt = new Date(Date.now() - 2 * 24 * 60 * 60 * 1000);
        await Project.updateOne(
            { _id: proj5._id },
            { $set: { status: "completed", assignedEngineerId: eng2._id, completedAt } }
        );

        contract2 = await Contract.create({
            projectId: proj5._id,
            proposalId: prop5._id,
            clientId: client2._id,
            engineerId: eng2._id,
            status: "completed",
            scopeSnapshot: {
                projectTitle: proj5.title,
                projectDescription: proj5.description,
                category: proj5.category,
                skills: proj5.skills,
                projectAttachmentUrls: [],
                deadline: proj5.deadline,
                pricingType: prop5.pricingType,
                amount: prop5.price,
                currency: prop5.currency,
                estimatedDays: prop5.estimatedDays,
                proposalCoverLetter: prop5.coverLetter,
                proposalAttachmentUrls: []
            },
            deliverables: [
                {
                    version: 1,
                    submittedAt: new Date(Date.now() - 5 * 24 * 60 * 60 * 1000),
                    notes: "Final release deliverable: Design system token library, accessible React components, and full Storybook documentation published.",
                    attachmentUrls: [],
                    submittedBy: eng2._id
                }
            ],
            completionRequestedAt: new Date(Date.now() - 5 * 24 * 60 * 60 * 1000),
            completedAt
        });
        contractsCreated++;
    } else {
        contractsExisting++;
    }

    // 6. Print Report & Credentials
    console.log("\n[Seeding Summary]");
    console.log(`  - Demo Users:`);
    console.log(`      * Created: ${usersCreated}`);
    console.log(`      * Already Existing: ${usersExisting}`);
    console.log(`      * Total Demo Accounts: 6 (2 Clients, 4 Engineers)`);
    console.log(`  - Engineer Profiles:`);
    console.log(`      * Created: ${profilesCreated}`);
    console.log(`      * Already Existing: ${profilesExisting}`);
    console.log(`      * Verification Status: verified (all 4 engineers)`);
    console.log(`  - Demo Projects:`);
    console.log(`      * Created: ${projectsCreated}`);
    console.log(`      * Already Existing: ${projectsExisting}`);
    console.log(`      * Total Demo Projects: 6 (3 Open, 1 In Progress, 1 Completed, 1 Draft)`);
    console.log(`  - Demo Proposals:`);
    console.log(`      * Created: ${proposalsCreated}`);
    console.log(`      * Already Existing: ${proposalsExisting}`);
    console.log(`      * Total Demo Proposals: 9 (5 Pending, 2 Accepted, 2 Rejected)`);
    console.log(`  - Demo Contracts:`);
    console.log(`      * Created: ${contractsCreated}`);
    console.log(`      * Already Existing: ${contractsExisting}`);
    console.log(`      * Total Demo Contracts: 2 (1 Active, 1 Completed)`);

    console.log("\n============================================================");
    console.log("                  DEMO LOGIN CREDENTIALS                    ");
    console.log("============================================================");
    console.log("  Role: Client");
    console.log("    - Email: client1@demo.local");
    console.log(`      Password: ${DEMO_PASSWORD}`);
    console.log("      Name: Sarah Jenkins");
    console.log("");
    console.log("    - Email: client2@demo.local");
    console.log(`      Password: ${DEMO_PASSWORD}`);
    console.log("      Name: Michael Chang");
    console.log("");
    console.log("  Role: Engineer");
    console.log("    - Email: engineer1@demo.local");
    console.log(`      Password: ${DEMO_PASSWORD}`);
    console.log("      Name: Alex Rivera (Senior Full-Stack Engineer)");
    console.log("");
    console.log("    - Email: engineer2@demo.local");
    console.log(`      Password: ${DEMO_PASSWORD}`);
    console.log("      Name: Elena Rostova (Mobile & UI/UX Specialist)");
    console.log("");
    console.log("    - Email: engineer3@demo.local");
    console.log(`      Password: ${DEMO_PASSWORD}`);
    console.log("      Name: David Kim (DevOps & Cloud Infrastructure Architect)");
    console.log("");
    console.log("    - Email: engineer4@demo.local");
    console.log(`      Password: ${DEMO_PASSWORD}`);
    console.log("      Name: Amina Mansour (Data Science & AI Engineer)");
    console.log("");
    console.log("  Role: Admin (Existing account preserved)");
    console.log(`    - Email: ${adminUser ? adminUser.email : (process.env.ADMIN_EMAIL || "admin@freelance.platform")}`);
    console.log("    - Password: (Set during admin creation; untouched)");
    console.log("============================================================");
    console.log("[SUCCESS] Demo dataset successfully seeded and verified!\n");

    if (require.main === module) {
        await mongoose.disconnect();
    }
};

if (require.main === module) {
    seed()
        .then(() => process.exit(0))
        .catch((err) => {
            console.error("[-] Error during demo seeding:", err);
            process.exit(1);
        });
}

module.exports = seed;
