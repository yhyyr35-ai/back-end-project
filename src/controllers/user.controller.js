const userService = require("../services/user.service");

class UserController {
    getMe = async (req, res, next) => {
        try {
            const user = await userService.getProfile(req._user.id);
            return res.status(200).json({
                success: true,
                data: { user }
            });
        } catch (err) {
            next(err);
        }
    };

    updateMe = async (req, res, next) => {
        try {
            const user = await userService.updateProfile(req._user.id, req.body);
            return res.status(200).json({
                success: true,
                message: "Profile updated successfully",
                data: { user }
            });
        } catch (err) {
            next(err);
        }
    };

    getUsers = async (req, res, next) => {
        try {
            const result = await userService.listUsers(req.query, req._user);
            return res.status(200).json({
                success: true,
                data: result
            });
        } catch (err) {
            next(err);
        }
    };

    getUserById = async (req, res, next) => {
        try {
            const user = await userService.getUserById(req.params.id, req._user);
            return res.status(200).json({
                success: true,
                data: { user }
            });
        } catch (err) {
            next(err);
        }
    };

    updateStatus = async (req, res, next) => {
        try {
            const targetUserId = req.params.id;
            const { status, operationId } = req.body;
            const result = await userService.updateStatus(
                targetUserId,
                { status, operationId },
                req._user,
                req.ip,
                req.headers["user-agent"]
            );

            return res.status(200).json({
                success: true,
                message: "User status updated successfully",
                data: {
                    user: result.user,
                    replayed: result.replayed
                }
            });
        } catch (err) {
            next(err);
        }
    };

    updateRole = async (req, res, next) => {
        try {
            const targetUserId = req.params.id;
            const { role, operationId } = req.body;
            const result = await userService.updateRole(
                targetUserId,
                { role, operationId },
                req._user,
                req.ip,
                req.headers["user-agent"]
            );

            return res.status(200).json({
                success: true,
                message: "User role updated successfully",
                data: {
                    user: result.user,
                    replayed: result.replayed
                }
            });
        } catch (err) {
            next(err);
        }
    };

    deleteUser = async (req, res, next) => {
        try {
            const targetUserId = req.params.id;
            const result = await userService.softDeleteUser(
                targetUserId,
                req._user,
                req.ip,
                req.headers["user-agent"]
            );

            return res.status(200).json({
                success: true,
                message: result.message
            });
        } catch (err) {
            next(err);
        }
    };
}

module.exports = new UserController();

