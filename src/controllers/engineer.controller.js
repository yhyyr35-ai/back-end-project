const engineerService = require("../services/engineer.service");

class EngineerController {
    getMyProfile = async (req, res, next) => {
        try {
            const profile = await engineerService.getMyProfile(req._user.id);
            return res.status(200).json({
                success: true,
                data: { profile }
            });
        } catch (err) {
            next(err);
        }
    };

    updateMyProfile = async (req, res, next) => {
        try {
            const profile = await engineerService.updateMyProfile(req._user.id, req.body);
            return res.status(200).json({
                success: true,
                message: "Engineer profile updated successfully",
                data: { profile }
            });
        } catch (err) {
            next(err);
        }
    };

    submitVerification = async (req, res, next) => {
        try {
            const profile = await engineerService.submitVerification(req._user.id, req.ip, req.headers["user-agent"]);
            return res.status(200).json({
                success: true,
                message: "Verification submitted successfully",
                data: { profile }
            });
        } catch (err) {
            next(err);
        }
    };

    getEngineerById = async (req, res, next) => {
        try {
            const profile = await engineerService.getEngineerById(req.params.id);
            return res.status(200).json({
                success: true,
                data: { profile }
            });
        } catch (err) {
            next(err);
        }
    };

    reviewVerification = async (req, res, next) => {
        try {
            const engineerUserId = req.params.id;
            const { status, rejectionReason } = req.body;
            const profile = await engineerService.reviewVerification(
                engineerUserId,
                { status, rejectionReason },
                req._user,
                req.ip,
                req.headers["user-agent"]
            );

            return res.status(200).json({
                success: true,
                message: `Verification ${status} successfully`,
                data: { profile }
            });
        } catch (err) {
            next(err);
        }
    };

    offerTest = async (req, res) => {
        return res.status(200).json({
            success: true,
            message: "Offer submission authorized for verified engineer",
            data: {
                engineerId: req._user.id,
                verificationStatus: req._engineerProfile.verificationStatus
            }
        });
    };
}

module.exports = new EngineerController();

