const proposalService = require("../services/proposal.service");

class ProposalController {
    submitProposal = async (req, res, next) => {
        try {
            const proposal = await proposalService.submitProposal(
                req.params.projectId,
                req.body,
                req._user,
                req.ip,
                req.headers["user-agent"]
            );
            return res.status(201).json({
                success: true,
                message: "Proposal submitted successfully",
                data: { proposal }
            });
        } catch (err) {
            next(err);
        }
    };

    getProjectProposals = async (req, res, next) => {
        try {
            const result = await proposalService.getProjectProposals(
                req.params.projectId,
                req._user,
                req.query
            );
            return res.status(200).json({
                success: true,
                data: result.items,
                pagination: result.pagination
            });
        } catch (err) {
            next(err);
        }
    };

    getMyProposals = async (req, res, next) => {
        try {
            const result = await proposalService.getMyProposals(req._user, req.query);
            return res.status(200).json({
                success: true,
                data: result.items,
                pagination: result.pagination
            });
        } catch (err) {
            next(err);
        }
    };

    getProposalById = async (req, res, next) => {
        try {
            const proposal = await proposalService.getProposalById(req.params.id, req._user);
            return res.status(200).json({
                success: true,
                data: { proposal }
            });
        } catch (err) {
            next(err);
        }
    };

    editProposal = async (req, res, next) => {
        try {
            const proposal = await proposalService.editProposal(
                req.params.id,
                req.body,
                req._user,
                req.ip,
                req.headers["user-agent"]
            );
            return res.status(200).json({
                success: true,
                message: "Proposal updated successfully",
                data: { proposal }
            });
        } catch (err) {
            next(err);
        }
    };

    withdrawProposal = async (req, res, next) => {
        try {
            const proposal = await proposalService.withdrawProposal(
                req.params.id,
                req.body || {},
                req._user,
                req.ip,
                req.headers["user-agent"]
            );
            return res.status(200).json({
                success: true,
                message: "Proposal withdrawn successfully",
                data: { proposal }
            });
        } catch (err) {
            next(err);
        }
    };

    acceptProposal = async (req, res, next) => {
        try {
            const result = await proposalService.acceptProposal(
                req.params.id,
                req._user,
                req.ip,
                req.headers["user-agent"]
            );
            return res.status(200).json({
                success: true,
                message: "Proposal accepted successfully",
                data: result
            });
        } catch (err) {
            next(err);
        }
    };

    rejectProposal = async (req, res, next) => {
        try {
            const proposal = await proposalService.rejectProposal(
                req.params.id,
                req.body || {},
                req._user,
                req.ip,
                req.headers["user-agent"]
            );
            return res.status(200).json({
                success: true,
                message: "Proposal rejected successfully",
                data: { proposal }
            });
        } catch (err) {
            next(err);
        }
    };
}

module.exports = new ProposalController();

