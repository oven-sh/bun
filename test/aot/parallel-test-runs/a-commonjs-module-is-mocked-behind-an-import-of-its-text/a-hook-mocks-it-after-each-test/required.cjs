const rates = require("rate-kit");
exports.read = () => `required ${rates.rate()} ${rates.tag}`;
