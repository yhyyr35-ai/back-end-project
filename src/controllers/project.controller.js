const projectService = require("../services/project.service");

class ProjectController {
    createProject = async (req, res, next) => {
        try {
            const project = await projectService.createProject(
                req._user.id,
                req.body,
                req.ip,
                req.headers["user-agent"]
            );
            return res.status(201).json({
                success: true,
                message: "Project created successfully",
                data: { project }
            });
        } catch (err) {
            next(err);
        }
    };

    getPublicProjects = async (req, res, next) => {
        try {
            const result = await projectService.getPublicProjects(req.query);
            return res.status(200).json({
                success: true,
                data: result.items,
                pagination: result.pagination
            });
        } catch (err) {
            next(err);
        }
    };

    getMyProjects = async (req, res, next) => {
        try {
            const result = await projectService.getMyProjects(req._user.id, req.query);
            return res.status(200).json({
                success: true,
                data: result.items,
                pagination: result.pagination
            });
        } catch (err) {
            next(err);
        }
    };

    getProjectById = async (req, res, next) => {
        try {
            const project = await projectService.getProjectById(req.params.id, req._user);
            return res.status(200).json({
                success: true,
                data: { project }
            });
        } catch (err) {
            next(err);
        }
    };

    updateProject = async (req, res, next) => {
        try {
            const project = await projectService.updateProject(
                req.params.id,
                req.body,
                req._user,
                req.ip,
                req.headers["user-agent"]
            );
            return res.status(200).json({
                success: true,
                message: "Project updated successfully",
                data: { project }
            });
        } catch (err) {
            next(err);
        }
    };

    publishProject = async (req, res, next) => {
        try {
            const project = await projectService.publishProject(
                req.params.id,
                req._user,
                req.ip,
                req.headers["user-agent"]
            );
            return res.status(200).json({
                success: true,
                message: "Project published successfully",
                data: { project }
            });
        } catch (err) {
            next(err);
        }
    };

    cancelProject = async (req, res, next) => {
        try {
            const project = await projectService.cancelProject(
                req.params.id,
                req.body,
                req._user,
                req.ip,
                req.headers["user-agent"]
            );
            return res.status(200).json({
                success: true,
                message: "Project cancelled successfully",
                data: { project }
            });
        } catch (err) {
            next(err);
        }
    };

    deleteProject = async (req, res, next) => {
        try {
            const result = await projectService.deleteProject(
                req.params.id,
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

    moderateProject = async (req, res, next) => {
        try {
            const project = await projectService.adminModerateProject(
                req.params.id,
                req.body,
                req._user,
                req.ip,
                req.headers["user-agent"]
            );
            return res.status(200).json({
                success: true,
                message: "Project moderated successfully",
                data: { project }
            });
        } catch (err) {
            next(err);
        }
    };
}

module.exports = new ProjectController();

