const mongoose = require("mongoose");
const paginate = require("../plugins/paginate");

const engineerProfileSchema = new mongoose.Schema(
    {
        userId: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "User",
            required: true,
            unique: true
        },
        bio: {
            type: String,
            trim: true,
            maxlength: [2000, "Bio must not exceed 2000 characters"],
            default: ""
        },
        skills: {
            type: [String],
            default: []
        },
        hourlyRate: {
            type: Number,
            min: [0, "Hourly rate cannot be negative"],
            max: [10000, "Hourly rate cannot exceed 10000"],
            default: null
        },
        verificationStatus: {
            type: String,
            enum: ["unverified", "pending", "verified", "rejected"],
            default: "unverified"
        },
        verificationSubmittedAt: {
            type: Date,
            default: null
        },
        verifiedAt: {
            type: Date,
            default: null
        },
        verifiedBy: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "User",
            default: null
        },
        verificationRejectionReason: {
            type: String,
            maxlength: [500, "Rejection reason must not exceed 500 characters"],
            default: null
        },
        isArchived: {
            type: Boolean,
            default: false,
            index: true
        },
        archivedAt: {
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

engineerProfileSchema.index({ verificationStatus: 1 });
engineerProfileSchema.index({ skills: 1 });

engineerProfileSchema.plugin(paginate);

const EngineerProfile = mongoose.model("EngineerProfile", engineerProfileSchema);

module.exports = EngineerProfile;
