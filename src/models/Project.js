const mongoose = require("mongoose");
const paginate = require("../plugins/paginate");

const PROJECT_CATEGORIES = [
    "Web Development",
    "Mobile Development",
    "DevOps & Cloud",
    "Data Science & AI",
    "Cybersecurity",
    "UI/UX Design",
    "Software Architecture",
    "Database Administration",
    "Network Engineering",
    "Other"
];

const PROJECT_STATUSES = ["draft", "open", "in_progress", "completed", "cancelled"];
const BUDGET_TYPES = ["fixed", "hourly"];
const EXPERIENCE_LEVELS = ["entry", "intermediate", "expert"];
const PROJECT_VISIBILITIES = ["public", "private"];
const CURRENCIES = ["USD", "EUR", "GBP", "CAD", "AUD", "SAR", "AED"];
const PROJECT_DURATIONS = [
    "less_than_1_month",
    "1_to_3_months",
    "3_to_6_months",
    "more_than_6_months"
];
const CANCELLATION_TYPES = ["client", "admin", "dispute"];

const projectSchema = new mongoose.Schema(
    {
        ownerId: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "User",
            required: [true, "Project owner is required"]
        },
        title: {
            type: String,
            required: [true, "Project title is required"],
            trim: true,
            minlength: [5, "Title must be at least 5 characters"],
            maxlength: [120, "Title must not exceed 120 characters"]
        },
        description: {
            type: String,
            required: [true, "Project description is required"],
            trim: true,
            minlength: [20, "Description must be at least 20 characters"],
            maxlength: [5000, "Description must not exceed 5000 characters"]
        },
        category: {
            type: String,
            required: [true, "Category is required"],
            trim: true,
            enum: {
                values: PROJECT_CATEGORIES,
                message: "Invalid project category"
            }
        },
        skills: {
            type: [String],
            required: [true, "At least one skill is required"],
            validate: {
                validator: function (skills) {
                    return Array.isArray(skills) && skills.length >= 1 && skills.length <= 20;
                },
                message: "Project must specify between 1 and 20 skills"
            }
        },
        budget: {
            type: {
                type: String,
                enum: BUDGET_TYPES,
                default: "fixed",
                required: true
            },
            min: {
                type: Number,
                required: [true, "Minimum budget is required"],
                min: [5, "Minimum budget must be at least 5"],
                max: [1000000, "Minimum budget cannot exceed 1,000,000"]
            },
            max: {
                type: Number,
                required: [true, "Maximum budget is required"],
                min: [5, "Maximum budget must be at least 5"],
                max: [1000000, "Maximum budget cannot exceed 1,000,000"]
            },
            currency: {
                type: String,
                enum: CURRENCIES,
                default: "USD",
                required: true
            }
        },
        duration: {
            type: String,
            enum: PROJECT_DURATIONS,
            default: "1_to_3_months"
        },
        experienceLevel: {
            type: String,
            enum: EXPERIENCE_LEVELS,
            default: "intermediate",
            required: true
        },
        visibility: {
            type: String,
            enum: PROJECT_VISIBILITIES,
            default: "public",
            required: true
        },
        status: {
            type: String,
            enum: PROJECT_STATUSES,
            default: "draft",
            required: true
        },
        attachmentUrls: {
            type: [String],
            default: [],
            validate: {
                validator: function (urls) {
                    return Array.isArray(urls) && urls.length <= 5;
                },
                message: "Attachments cannot exceed 5 external URLs"
            }
        },
        deadline: {
            type: Date,
            default: null
        },
        publishedAt: {
            type: Date,
            default: null
        },
        assignedEngineerId: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "User",
            default: null
        },
        cancelledAt: {
            type: Date,
            default: null
        },
        cancelledBy: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "User",
            default: null
        },
        cancellationType: {
            type: String,
            enum: ["client", "admin", "dispute"],
            default: null
        },
        cancellationReason: {
            type: String,
            trim: true,
            maxlength: [500, "Cancellation reason cannot exceed 500 characters"],
            default: null
        },
        completedAt: {
            type: Date,
            default: null
        },
        proposalsCount: {
            type: Number,
            default: 0,
            min: 0
        },
        moderatedBy: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "User",
            default: null
        },
        moderationReason: {
            type: String,
            trim: true,
            maxlength: [500, "Moderation reason cannot exceed 500 characters"],
            default: null
        },
        moderatedAt: {
            type: Date,
            default: null
        }
    },
    {
        timestamps: true,
        toJSON: {
            transform: function (doc, ret) {
                delete ret.__v;
                return ret;
            }
        }
    }
);

// Compound and query indexes
projectSchema.index({ ownerId: 1, status: 1, createdAt: -1 });
projectSchema.index({ status: 1, visibility: 1, createdAt: -1 });
projectSchema.index({ status: 1, category: 1, createdAt: -1 });
projectSchema.index({ status: 1, skills: 1 });
projectSchema.index({ status: 1, "budget.type": 1, "budget.min": 1, "budget.max": 1 });

projectSchema.plugin(paginate);

const Project = mongoose.model("Project", projectSchema);

module.exports = {
    Project,
    PROJECT_CATEGORIES,
    PROJECT_STATUSES,
    BUDGET_TYPES,
    EXPERIENCE_LEVELS,
    PROJECT_VISIBILITIES,
    CURRENCIES,
    PROJECT_DURATIONS,
    CANCELLATION_TYPES
};

