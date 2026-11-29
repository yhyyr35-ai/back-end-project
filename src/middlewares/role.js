const role = (roles = []) => {
    return (req, res, next) => {
        const isGuestAllowed = roles.includes("Guest");
        const authenticatedUser = req._user;

        // Unauthenticated visitor
        if (!authenticatedUser) {
            if (isGuestAllowed) {
                return next();
            }
            return res.status(401).json({ success: false, message: "Unauthorized" });
        }

        // Authenticated user
        const userRole = authenticatedUser.role;

        // Check if user's role is in the allowed list
        if (roles.includes(userRole)) {
            return next();
        }

        // If route is explicitly for unauthenticated guests only
        if (isGuestAllowed && roles.length === 1) {
            return res.status(403).json({ success: false, message: "Forbidden: Route is for guests only" });
        }

        return res.status(403).json({ success: false, message: "Forbidden: Access is denied" });
    };
};

module.exports = role;
