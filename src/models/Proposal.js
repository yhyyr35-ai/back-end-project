const mongoose = require("mongoose");
const paginate = require("../plugins/paginate");
const { CURRENCIES, BUDGET_TYPES } = require("./Project");

const PROPOSAL_STATUSES = ["pending", "accepted", "rejected", "withdrawn"];

const proposalSchema = new mongoose.Schema(
    {
        projectId: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "Project",
            required: [true, "Project reference is required"],
            index: true
        },
        engineerId: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "User",
            required: [true, "Engineer reference is required"],
            index: true
        },
        coverLetter: {
            type: String,
            required: [true, "Cover letter is required"],
            trim: true,
            minlength: [20, "Cover letter must be at least 20 characters"],
            maxlength: [3000, "Cover letter must not exceed 3000 characters"]
        },
        price: {
            type: Number,
            required: [true, "Proposed price is required"],
            min: [5, "Price must be at least 5"],
            max: [1000000, "Price cannot exceed 1,000,000"]
        },
        pricingType: {
            type: String,
            enum: BUDGET_TYPES,
            required: true
        },
        currency: {
            type: String,
            enum: CURRENCIES,
            required: true
        },
        estimatedDays: {
            type: Number,
            required: [true, "Estimated delivery time in days is required"],
            min: [1, "Estimated delivery must be at least 1 day"],
            max: [365, "Estimated delivery cannot exceed 365 days"],
            validate: {
                validator: Number.isInteger,
                message: "Estimated delivery days must be an integer"
            }
        },
        status: {
            type: String,
            enum: PROPOSAL_STATUSES,
            default: "pending",
            required: true,
            index: true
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
        acceptedAt: {
            type: Date,
            default: null
        },
        rejectedAt: {
            type: Date,
            default: null
        },
        rejectionReason: {
            type: String,
            trim: true,
            maxlength: [500, "Rejection reason cannot exceed 500 characters"],
            default: null
        },
        withdrawnAt: {
            type: Date,
            default: null
        },
        withdrawalReason: {
            type: String,
            trim: true,
            maxlength: [500, "Withdrawal reason cannot exceed 500 characters"],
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

// Database-level partial unique constraint:
// Guarantees at the storage engine level that an engineer can only have ONE pending proposal per project.
// If a proposal is withdrawn, the engineer is permitted to submit a revised proposal.
proposalSchema.index(
    { projectId: 1, engineerId: 1 },
    {
        unique: true,
        partialFilterExpression: { status: "pending" },
        name: "unique_pending_proposal_per_engineer"
    }
);

proposalSchema.index({ projectId: 1, status: 1, createdAt: -1 });
proposalSchema.index({ engineerId: 1, status: 1, createdAt: -1 });

proposalSchema.plugin(paginate);

const Proposal = mongoose.model("Proposal", proposalSchema);

module.exports = {
    Proposal,
    PROPOSAL_STATUSES
};

