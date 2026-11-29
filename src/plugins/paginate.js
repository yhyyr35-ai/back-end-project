const MAX_LIMIT = 100;
const DEFAULT_LIMIT = 10;
const DEFAULT_PAGE = 1;

module.exports = function(schema) {
    schema.statics.paginate = async function(page = DEFAULT_PAGE, limit = DEFAULT_LIMIT, query = {}, populate = "", sort = { createdAt: -1 }) {
        const parsedPage = parseInt(page, 10);
        const pageNum = Number.isInteger(parsedPage) && parsedPage > 0 ? parsedPage : DEFAULT_PAGE;

        const parsedLimit = parseInt(limit, 10);
        const rawLimit = Number.isInteger(parsedLimit) && parsedLimit > 0 ? parsedLimit : DEFAULT_LIMIT;
        const limitNum = Math.min(rawLimit, MAX_LIMIT);

        const safeQuery = (typeof query === "object" && query !== null) ? query : {};

        const total = await this.countDocuments(safeQuery);
        const pages = Math.ceil(total / limitNum) || 1;
        const skip = (pageNum - 1) * limitNum;
        const isNext = pageNum < pages;
        const isPrev = pageNum > 1;

        let queryBuilder = this.find(safeQuery)
            .sort(sort)
            .skip(skip)
            .limit(limitNum);

        if (populate) {
            queryBuilder = queryBuilder.populate(populate);
        }

        const items = await queryBuilder.lean();

        return {
            items,
            pagination: {
                total,
                pages,
                page: pageNum,
                isNext,
                isPrev,
                limit: limitNum
            }
        };
    };
};
