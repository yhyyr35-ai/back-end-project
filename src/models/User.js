const mongoose = require("mongoose");
const paginate = require("../plugins/paginate");

const userSchema = new mongoose.Schema(
    {
        name: {
            type: String,
            required: [true, "Name is required"],
            trim: true,
            minlength: [2, "Name must be at least 2 characters"],
            maxlength: [100, "Name must not exceed 100 characters"]
        },
        email: {
            type: String,
            required: [true, "Email is required"],
            unique: true,
            lowercase: true,
            trim: true,
            maxlength: [254, "Email must not exceed 254 characters"]
        },
        password: {
            type: String,
            required: [true, "Password is required"]
        },
        role: {
            type: String,
            required: [true, "Role is required"],
            enum: ["Client", "Engineer", "Admin"]
        },
        status: {
            type: String,
            required: true,
            enum: ["active", "suspended", "deleted"],
            default: "active",
            index: true
        },
        tokenVersion: {
            type: Number,
            required: true,
            default: 0,
            min: 0
        },
        sessionSequence: {
            type: Number,
            required: true,
            default: 0,
            min: 0
        },
        passwordChangedAt: {
            type: Date,
            default: null
        },
        failedLoginAttempts: {
            type: Number,
            required: true,
            default: 0,
            min: 0
        },
        lockUntil: {
            type: Date,
            default: null
        },
        deletedAt: {
            type: Date,
            default: null
        }
    },
    {
        timestamps: true,
        toJSON: {
            transform: function (doc, ret) {
                delete ret.password;
                delete ret.failedLoginAttempts;
                delete ret.lockUntil;
                delete ret.sessionSequence;
                delete ret.__v;
                return ret;
            }
        }
    }
);

userSchema.index({ role: 1, status: 1 });
userSchema.index({ status: 1, createdAt: -1 });

userSchema.plugin(paginate);

const User = mongoose.model("User", userSchema);

module.exports = User;

