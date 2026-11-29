const validate = (schema) => async (req, res, next) => {
    try {
        if (!schema) return next();

        const isRequestSchema = schema.shape && (schema.shape.body || schema.shape.query || schema.shape.params);

        if (isRequestSchema) {
            const parsed = await schema.parseAsync({
                body: req.body,
                query: req.query,
                params: req.params
            });
            if (parsed.body) req.body = parsed.body;
            if (parsed.query) req.query = parsed.query;
            if (parsed.params) req.params = parsed.params;
        } else {
            const parsedBody = await schema.parseAsync(req.body);
            req.body = parsedBody;
        }

        return next();
    } catch (error) {
        if (error.errors) {
            return res.status(400).json({
                success: false,
                message: "Validation failed",
                errors: error.errors.map((err) => ({
                    field: err.path.join(".").replace(/^(body|query|params)\.?/, ""),
                    message: err.message
                }))
            });
        }
        return next(error);
    }
};

module.exports = validate;

