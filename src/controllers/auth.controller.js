const authService = require("../services/auth.service");
const userService = require("../services/user.service");

class AuthController {
    register = async (req, res, next) => {
        try {
            const { name, email, password, role, operationId, bio, skills, hourlyRate } = req.body;
            const result = await authService.register({
                name,
                email,
                password,
                role,
                operationId,
                bio,
                skills,
                hourlyRate,
                ip: req.ip,
                userAgent: req.headers["user-agent"]
            });

            return res.status(result.statusCode || 201).json({
                success: true,
                message: "User registered successfully",
                data: {
                    user: result.user,
                    accessToken: result.accessToken,
                    refreshToken: result.refreshToken
                }
            });
        } catch (err) {
            next(err);
        }
    };

    login = async (req, res, next) => {
        try {
            const { email, password } = req.body;
            const result = await authService.login({
                email,
                password,
                ip: req.ip,
                userAgent: req.headers["user-agent"]
            });

            return res.status(200).json({
                success: true,
                message: "Logged in successfully",
                data: {
                    user: result.user,
                    accessToken: result.accessToken,
                    refreshToken: result.refreshToken
                }
            });
        } catch (err) {
            next(err);
        }
    };

    refresh = async (req, res, next) => {
        try {
            const { refreshToken, operationId } = req.body;
            const result = await authService.refresh({ refreshToken, operationId });

            return res.status(200).json({
                success: true,
                message: "Token refreshed successfully",
                data: {
                    accessToken: result.accessToken,
                    refreshToken: result.refreshToken
                }
            });
        } catch (err) {
            next(err);
        }
    };

    logout = async (req, res, next) => {
        try {
            const { refreshToken } = req.body;
            const userId = req._user?.id;
            const result = await authService.logout({ refreshToken, userId });

            return res.status(200).json({
                success: true,
                message: result.message || "Logged out successfully"
            });
        } catch (err) {
            next(err);
        }
    };

    logoutAll = async (req, res, next) => {
        try {
            const userId = req._user.id;
            const result = await authService.logoutAll(userId, req.ip, req.headers["user-agent"]);

            return res.status(200).json({
                success: true,
                message: result.message || "All sessions revoked successfully"
            });
        } catch (err) {
            next(err);
        }
    };

    changePassword = async (req, res, next) => {
        try {
            const { currentPassword, newPassword } = req.body;
            const userId = req._user.id;
            const result = await authService.changePassword({
                userId,
                currentPassword,
                newPassword,
                ip: req.ip,
                userAgent: req.headers["user-agent"]
            });

            return res.status(200).json({
                success: true,
                message: "Password changed successfully",
                data: {
                    user: result.user,
                    accessToken: result.accessToken,
                    refreshToken: result.refreshToken
                }
            });
        } catch (err) {
            next(err);
        }
    };

    me = async (req, res, next) => {
        try {
            const userId = req._user.id;
            const user = await userService.getProfile(userId);

            return res.status(200).json({
                success: true,
                data: { user }
            });
        } catch (err) {
            next(err);
        }
    };
}

module.exports = new AuthController();

