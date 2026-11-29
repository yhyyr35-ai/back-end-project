class HealthController {
    check = async (req, res) => {
        res.status(200).json({
            status: "ok",
            timestamp: new Date().toISOString(),
            service: "Freelance Platform API",
            environment: process.env.NODE_ENV || "development"
        });
    };
}

module.exports = new HealthController();

