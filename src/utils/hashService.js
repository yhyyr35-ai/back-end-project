const bcrypt = require("bcryptjs");

class HashService {
    hash = async (password) => {
        return await bcrypt.hash(password, 12);
    };

    compare = async (password, storedPassword) => {
        return await bcrypt.compare(password, storedPassword);
    };
}

module.exports = new HashService();

