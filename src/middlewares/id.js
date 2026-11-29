const mongoose = require("mongoose");

const validateId = (paramName = "id") => (req, res, next) => {
    const value = req.params[paramName];
    if (!value || !mongoose.Types.ObjectId.isValid(value)) {
        return res.status(400).json({
            success: false,
            message: "Validation failed",
            errors: [
                {
                    field: paramName,
                    message: `Invalid ${paramName}`
                }
            ]
        });
    }
    next();
};

const id = [validateId("id")];

module.exports = id;
module.exports.validateId = validateId;

