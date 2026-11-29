const contractService = require("../services/contract.service");

class ContractController {
    getMyContracts = async (req, res, next) => {
        try {
            const result = await contractService.getMyContracts(req._user, req.query);
            return res.status(200).json({
                success: true,
                data: result.items,
                pagination: result.pagination
            });
        } catch (err) {
            next(err);
        }
    };

    getContractById = async (req, res, next) => {
        try {
            const contract = await contractService.getContractById(req.params.id, req._user);
            return res.status(200).json({
                success: true,
                data: { contract }
            });
        } catch (err) {
            next(err);
        }
    };

    submitDeliverable = async (req, res, next) => {
        try {
            const contract = await contractService.submitDeliverable(
                req.params.id,
                req.body,
                req._user,
                req.ip,
                req.headers["user-agent"]
            );
            return res.status(200).json({
                success: true,
                message: "Deliverable submitted successfully and completion requested",
                data: { contract }
            });
        } catch (err) {
            next(err);
        }
    };

    requestRevision = async (req, res, next) => {
        try {
            const contract = await contractService.requestRevision(
                req.params.id,
                req.body,
                req._user,
                req.ip,
                req.headers["user-agent"]
            );
            return res.status(200).json({
                success: true,
                message: "Revision requested successfully",
                data: { contract }
            });
        } catch (err) {
            next(err);
        }
    };

    confirmCompletion = async (req, res, next) => {
        try {
            const contract = await contractService.confirmCompletion(
                req.params.id,
                req._user,
                req.ip,
                req.headers["user-agent"]
            );
            return res.status(200).json({
                success: true,
                message: "Contract and project completed successfully",
                data: { contract }
            });
        } catch (err) {
            next(err);
        }
    };
}

module.exports = new ContractController();
