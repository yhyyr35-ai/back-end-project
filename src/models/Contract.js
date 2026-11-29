const mongoose = require("mongoose");
const paginate = require("../plugins/paginate");
const { CURRENCIES, BUDGET_TYPES } = require("./Project");

const CONTRACT_STATUSES = [
    "active",
    "completed_requested",
    "in_revision",
    "completed",
    "terminated"
];

const contractSchema = new mongoose.Schema(
    {
        projectId: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "Project",
            required: [true, "Project reference is required"],
            unique: true, // Strictly 1:1 binding per project
            index: true
        },
        proposalId: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "Proposal",
            required: [true, "Proposal reference is required"],
            unique: true, // Strictly 1:1 binding per proposal
            index: true
        },
        clientId: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "User",
            required: [true, "Client reference is required"],
            index: true
        },
        engineerId: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "User",
            required: [true, "Engineer reference is required"],
            index: true
        },
        status: {
            type: String,
            enum: CONTRACT_STATUSES,
            default: "active",
            required: true,
            index: true
        },
        scopeSnapshot: {
            projectTitle: {
                type: String,
                required: true,
                trim: true
            },
            projectDescription: {
                type: String,
                required: true,
                trim: true
            },
            category: {
                type: String,
                required: true
            },
            skills: {
                type: [String],
                required: true
            },
            projectAttachmentUrls: {
                type: [String],
                default: []
            },
            deadline: {
                type: Date,
                default: null
            },
            pricingType: {
                type: String,
                enum: BUDGET_TYPES,
                required: true
            },
            amount: {
                type: Number,
                required: true
            },
            currency: {
                type: String,
                enum: CURRENCIES,
                required: true
            },
            estimatedDays: {
                type: Number,
                required: true
            },
            proposalCoverLetter: {
                type: String,
                required: true,
                trim: true
            },
            proposalAttachmentUrls: {
                type: [String],
                default: []
            }
        },
        deliverables: [
            {
                version: {
                    type: Number,
                    required: true
                },
                submittedAt: {
                    type: Date,
                    default: Date.now
                },
                notes: {
                    type: String,
                    required: true,
                    trim: true,
                    maxlength: 3000
                },
                attachmentUrls: {
                    type: [String],
                    default: [],
                    validate: {
                        validator: function (urls) {
                            return Array.isArray(urls) && urls.length <= 5;
                        },
                        message: "Deliverable attachments cannot exceed 5 external URLs"
                    }
                },
                submittedBy: {
                    type: mongoose.Schema.Types.ObjectId,
                    ref: "User",
                    required: true
                }
            }
        ],
        revisionRequests: [
            {
                requestedAt: {
                    type: Date,
                    default: Date.now
                },
                feedback: {
                    type: String,
                    required: true,
                    trim: true,
                    maxlength: 1000
                },
                requestedBy: {
                    type: mongoose.Schema.Types.ObjectId,
                    ref: "User",
                    required: true
                }
            }
        ],
        completionRequestedAt: {
            type: Date,
            default: null
        },
        completedAt: {
            type: Date,
            default: null
        },
        terminatedAt: {
            type: Date,
            default: null
        },
        terminationReason: {
            type: String,
            trim: true,
            maxlength: 500,
            default: null
        }
    },
    {
        timestamps: true,
        toJSON: {
            transform: function (doc, ret) {
                ret.id = ret._id.toString();
                delete ret.__v;
                return ret;
            }
        }
    }
);

contractSchema.index({ clientId: 1, status: 1, createdAt: -1 });
contractSchema.index({ engineerId: 1, status: 1, createdAt: -1 });

contractSchema.plugin(paginate);

const Contract = mongoose.model("Contract", contractSchema);

module.exports = {
    Contract,
    CONTRACT_STATUSES
};
